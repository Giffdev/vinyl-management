from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from app.db import VinylStore
from app.services.musicbrainz_artists import (
    MusicBrainzArtistService,
    pick_artist,
    pick_official_website,
)

MB_ARTISTS = {
    "Massive Attack": [
        {"id": "mb-ma", "score": 100, "name": "Massive Attack", "sort-name": "Massive Attack"}
    ],
    "Bob Dylan": [{"id": "mb-bd", "score": 100, "name": "Bob Dylan", "sort-name": "Dylan, Bob"}],
    "Artist X": [{"id": "mb-x", "score": 100, "name": "Artist X", "sort-name": "X, Artist"}],
}


def _mock_musicbrainz(requests: list[httpx.Request], *, busy: dict[str, int] | None = None):
    """`busy` maps a name to how many 503s it gets first (-1: always busy)."""
    busy = dict(busy or {})

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        name = request.url.params["query"].removeprefix('artist:"').removesuffix('"')
        if busy.get(name, 0) != 0:
            busy[name] -= 1
            return httpx.Response(503, headers={"Retry-After": "3"})
        return httpx.Response(200, json={"artists": MB_ARTISTS.get(name, [])})

    return httpx.MockTransport(handler)


async def _no_sleep(_seconds: float) -> None:
    return None


class _FakeTime:
    """A clock that only moves when the service sleeps."""

    def __init__(self) -> None:
        self.now = 0.0
        self.sleeps: list[float] = []

    def clock(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


def test_pick_artist_matches_name_or_alias_and_skips_weak_hits():
    hits = [
        {"id": "weak", "score": 70, "name": "Massive Attack", "sort-name": "Wrong"},
        {"id": "mb-ma", "score": 95, "name": "Massive Attack", "sort-name": "Massive Attack"},
    ]
    assert pick_artist("massive attack", hits) == ("mb-ma", "Massive Attack")
    alias_hit = [
        {
            "id": "mb-sv",
            "score": 100,
            "name": "St. Vincent",
            "sort-name": "Saint Vincent",
            "aliases": [{"name": "Annie Clark", "sort-name": "Clark, Annie"}],
        }
    ]
    assert pick_artist("Annie Clark", alias_hit) == ("mb-sv", "Clark, Annie")
    assert pick_artist("Bjork", [{"id": "b", "score": 100, "name": "Björk", "sort-name": "Björk"}])
    # MusicBrainz writes "blink\u2010182" with a Unicode hyphen and "&" where Discogs has "And".
    blink = [{"id": "b182", "score": 100, "name": "blink\u2010182", "sort-name": "blink\u2010182"}]
    assert pick_artist("Blink-182", blink) == ("b182", "blink\u2010182")
    rateliff = [
        {
            "id": "nr",
            "score": 100,
            "name": "Nathaniel Rateliff & The Night Sweats",
            "sort-name": "Rateliff, Nathaniel & The Night Sweats",
        }
    ]
    assert pick_artist("Nathaniel Rateliff And The Night Sweats", rateliff)
    assert pick_artist("Erika Lundahl", MB_ARTISTS["Bob Dylan"]) is None
    # An exact name on a later hit beats an alias on an earlier one.
    alias_first = [
        {
            "id": "other",
            "score": 100,
            "name": "Other Act",
            "sort-name": "Other Act",
            "aliases": [{"name": "Massive Attack", "sort-name": "Wrong"}],
        },
        *MB_ARTISTS["Massive Attack"],
    ]
    assert pick_artist("Massive Attack", alias_first) == ("mb-ma", "Massive Attack")
    # An alias without its own sort name uses the artist's; a hit without one is skipped.
    no_alias_sort = [{**alias_hit[0], "aliases": [{"name": "Annie Clark"}]}]
    assert pick_artist("Annie Clark", no_alias_sort) == ("mb-sv", "Saint Vincent")
    unsorted_first = [{"id": "x", "score": 100, "name": "Bob Dylan"}, *MB_ARTISTS["Bob Dylan"]]
    assert pick_artist("Bob Dylan", unsorted_first) == ("mb-bd", "Dylan, Bob")


async def test_refresh_caches_hits_and_misses_with_get_requests_only(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    service = MusicBrainzArtistService(
        store, transport=_mock_musicbrainz(requests), sleep=_no_sleep
    )

    found = await service.refresh_sort_names(
        ["Massive Attack", "Bob Dylan", "Unknown Act", "Bob Dylan", "Various Artists", "Various"]
    )

    assert found == 2
    assert [r.method for r in requests] == ["GET"] * 3
    assert requests[0].headers["User-Agent"].startswith("VinylManagement/")
    assert store.get_artist_sort_names() == {
        "Massive Attack": "Massive Attack",
        "Bob Dylan": "Dylan, Bob",
    }
    assert store.list_musicbrainz_artist_lookups()["Unknown Act"]["mbid"] is None

    assert await service.refresh_sort_names(["Massive Attack", "Unknown Act"]) == 0
    assert len(requests) == 3

    old = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    with store.connect() as conn:
        conn.execute("UPDATE musicbrainz_artists SET fetched_at = ?", (old,))
    await service.refresh_sort_names(["Massive Attack", "Unknown Act"])
    assert len(requests) == 4
    assert requests[-1].url.params["query"] == 'artist:"Unknown Act"'


async def test_refresh_backs_off_while_musicbrainz_is_busy(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    fake_time = _FakeTime()
    service = MusicBrainzArtistService(
        store,
        transport=_mock_musicbrainz(requests, busy={"Bob Dylan": 2}),
        sleep=fake_time.sleep,
        clock=fake_time.clock,
    )
    assert await service.refresh_sort_names(["Massive Attack", "Bob Dylan"]) == 2
    assert len(requests) == 4
    assert fake_time.sleeps == [1.5, 3.0, 3.0]


async def test_requests_stay_paced_from_sort_names_into_websites(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    fake_time = _FakeTime()

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/artist/mb-ma"):
            return httpx.Response(200, json={"relations": []})
        return httpx.Response(200, json={"artists": MB_ARTISTS["Massive Attack"]})

    service = MusicBrainzArtistService(
        store, transport=httpx.MockTransport(handler), sleep=fake_time.sleep, clock=fake_time.clock
    )
    await service.refresh_sort_names(["Massive Attack"])
    await service.refresh_websites(["Massive Attack"])

    assert [r.url.path for r in requests] == ["/ws/2/artist", "/ws/2/artist/mb-ma"]
    assert fake_time.sleeps == [1.5]


async def test_refresh_stops_when_musicbrainz_stays_busy_without_caching_it(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    service = MusicBrainzArtistService(
        store, transport=_mock_musicbrainz(requests, busy={"Bob Dylan": -1}), sleep=_no_sleep
    )

    assert await service.refresh_sort_names(["Massive Attack", "Bob Dylan", "Artist X"]) == 1

    assert {r.url.params["query"] for r in requests} == {
        'artist:"Massive Attack"',
        'artist:"Bob Dylan"',
    }
    assert set(store.list_musicbrainz_artist_lookups()) == {"Massive Attack"}


def _homepage(url: str, *, ended: bool = False) -> dict:
    return {"type": "official homepage", "ended": ended, "url": {"resource": url}}


def test_pick_official_website_prefers_live_https_homepages():
    massive_attack = [
        _homepage("https://web.archive.org/web/19970131155102/http://www.vmg.co.uk/massive/"),
        _homepage("http://www.massiveattack.co.uk/"),
        {"type": "bandcamp", "url": {"resource": "https://massiveattack.bandcamp.com/"}},
    ]
    assert pick_official_website(massive_attack) == "http://www.massiveattack.co.uk/"
    radiohead = [_homepage("http://www.radiohead.com/"), _homepage("https://radiohead.com/")]
    assert pick_official_website(radiohead) == "https://radiohead.com/"
    assert pick_official_website([_homepage("https://old.example/", ended=True)]) is None
    assert pick_official_website([_homepage("javascript:alert(1)")]) is None
    assert pick_official_website([_homepage("https://myarchive.org/")]) == "https://myarchive.org/"


async def test_refresh_websites_checks_matched_artists_monthly(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    store.upsert_musicbrainz_artist("Big Thief", "mb-bt", "Big Thief")
    store.upsert_musicbrainz_artist("Erika Lundahl", None, None)
    sites = {"mb-bt": [_homepage("https://bigthief.net/")]}
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        mbid = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, json={"relations": sites.get(mbid, [])})

    service = MusicBrainzArtistService(
        store, transport=httpx.MockTransport(handler), sleep=_no_sleep
    )
    names = ["Big Thief", "Erika Lundahl"]

    assert await service.refresh_websites(names) == 1
    assert [(r.method, r.url.path, r.url.params["inc"]) for r in requests] == [
        ("GET", "/ws/2/artist/mb-bt", "url-rels")
    ]
    assert store.get_artist_websites() == {"Big Thief": "https://bigthief.net/"}

    assert await service.refresh_websites(names) == 0
    assert len(requests) == 1

    old = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    with store.connect() as conn:
        conn.execute("UPDATE musicbrainz_artists SET website_checked_at = ?", (old,))
    sites["mb-bt"] = []
    assert await service.refresh_websites(names) == 1
    assert store.get_artist_websites() == {}


async def test_refresh_websites_spreads_monthly_rechecks_over_several_runs(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    names = [f"Artist {i:02d}" for i in range(25)]
    for i, name in enumerate(names):
        store.upsert_musicbrainz_artist(name, f"mb-{i:02d}", name)
    store.upsert_musicbrainz_artist("New Act", "mb-new", "New Act")
    now = datetime.now(timezone.utc)
    with store.connect() as conn:
        for i, name in enumerate(names):
            checked = (now - timedelta(days=60 - i)).isoformat()
            conn.execute(
                "UPDATE musicbrainz_artists SET website_checked_at = ? WHERE name = ?",
                (checked, name),
            )
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={"relations": []})

    service = MusicBrainzArtistService(
        store, transport=httpx.MockTransport(handler), sleep=_no_sleep
    )

    await service.refresh_websites([*names, "New Act"])
    fetched = [r.url.path.rsplit("/", 1)[-1] for r in requests]
    assert fetched == ["mb-new", *[f"mb-{i:02d}" for i in range(20)]]

    requests.clear()
    await service.refresh_websites([*names, "New Act"])
    assert [r.url.path.rsplit("/", 1)[-1] for r in requests] == [
        f"mb-{i:02d}" for i in range(20, 25)
    ]


def test_store_adds_website_columns_to_an_existing_musicbrainz_table(tmp_path: Path):
    db_path = tmp_path / "vinyl.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE musicbrainz_artists (name TEXT PRIMARY KEY, mbid TEXT, "
            "sort_name TEXT, fetched_at TEXT NOT NULL)"
        )
        conn.execute("INSERT INTO musicbrainz_artists VALUES ('Beck', 'mb-b', 'Beck', 'x')")

    store = VinylStore(db_path)
    store.set_artist_website("Beck", "https://www.beck.com/")

    assert store.get_artist_websites() == {"Beck": "https://www.beck.com/"}
    assert store.get_artist_sort_names() == {"Beck": "Beck"}
