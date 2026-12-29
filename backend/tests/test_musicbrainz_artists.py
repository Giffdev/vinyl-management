from __future__ import annotations

import sqlite3
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from app.db import VinylStore
from app.services.musicbrainz_artists import (
    BUSY_GIVE_UP_AFTER_SECONDS,
    MusicBrainzArtistService,
    pick_artist,
    pick_official_website,
)

MB_ARTISTS = {
    "Velvet Harbor": [
        {"id": "mb-vh", "score": 100, "name": "Velvet Harbor", "sort-name": "Velvet Harbor"}
    ],
    "Tess Lowell": [
        {"id": "mb-tl", "score": 100, "name": "Tess Lowell", "sort-name": "Lowell, Tess"}
    ],
    "Artist X": [{"id": "mb-x", "score": 100, "name": "Artist X", "sort-name": "X, Artist"}],
}


def _mock_musicbrainz(
    requests: list[httpx.Request],
    *,
    busy: dict[str, int] | None = None,
    retry_after: str = "1",
    clock: Callable[[], float] | None = None,
    times: list[float] | None = None,
):
    """`busy` maps a name to how many 503s it gets first (-1: always busy).

    MusicBrainz sends "Retry-After: 1" with its 503s. Pass `clock` and `times` to record
    when each request was made.
    """
    busy = dict(busy or {})

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if clock is not None and times is not None:
            times.append(clock())
        name = request.url.params["query"].removeprefix('artist:"').removesuffix('"')
        if busy.get(name, 0) != 0:
            busy[name] -= 1
            return httpx.Response(503, headers={"Retry-After": retry_after})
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
        {"id": "weak", "score": 70, "name": "Velvet Harbor", "sort-name": "Wrong"},
        {"id": "mb-vh", "score": 95, "name": "Velvet Harbor", "sort-name": "Velvet Harbor"},
    ]
    assert pick_artist("velvet harbor", hits) == ("mb-vh", "Velvet Harbor")
    alias_hit = [
        {
            "id": "mb-sm",
            "score": 100,
            "name": "St. Marlowe",
            "sort-name": "Saint Marlowe",
            "aliases": [{"name": "Jo Penn", "sort-name": "Penn, Jo"}],
        }
    ]
    assert pick_artist("Jo Penn", alias_hit) == ("mb-sm", "Penn, Jo")
    assert pick_artist("Bjork", [{"id": "b", "score": 100, "name": "Björk", "sort-name": "Björk"}])
    # MusicBrainz writes "relay\u2010404" with a Unicode hyphen and "&" where Discogs has "And".
    relay = [{"id": "r404", "score": 100, "name": "relay\u2010404", "sort-name": "relay\u2010404"}]
    assert pick_artist("Relay-404", relay) == ("r404", "relay\u2010404")
    night_owls = [
        {
            "id": "mv",
            "score": 100,
            "name": "Mira Vale & The Night Owls",
            "sort-name": "Vale, Mira & The Night Owls",
        }
    ]
    assert pick_artist("Mira Vale And The Night Owls", night_owls)
    assert pick_artist("Elin Marsh", MB_ARTISTS["Tess Lowell"]) is None
    # An exact name on a later hit beats an alias on an earlier one.
    alias_first = [
        {
            "id": "other",
            "score": 100,
            "name": "Other Act",
            "sort-name": "Other Act",
            "aliases": [{"name": "Velvet Harbor", "sort-name": "Wrong"}],
        },
        *MB_ARTISTS["Velvet Harbor"],
    ]
    assert pick_artist("Velvet Harbor", alias_first) == ("mb-vh", "Velvet Harbor")
    # An alias without its own sort name uses the artist's; a hit without one is skipped.
    no_alias_sort = [{**alias_hit[0], "aliases": [{"name": "Jo Penn"}]}]
    assert pick_artist("Jo Penn", no_alias_sort) == ("mb-sm", "Saint Marlowe")
    unsorted_first = [{"id": "x", "score": 100, "name": "Tess Lowell"}, *MB_ARTISTS["Tess Lowell"]]
    assert pick_artist("Tess Lowell", unsorted_first) == ("mb-tl", "Lowell, Tess")


async def test_refresh_caches_hits_and_misses_with_get_requests_only(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    service = MusicBrainzArtistService(
        store, transport=_mock_musicbrainz(requests), sleep=_no_sleep
    )

    found = await service.refresh_sort_names(
        ["Velvet Harbor", "Tess Lowell", "Unknown Act", "Tess Lowell", "Various Artists", "Various"]
    )

    assert found == 2
    assert [r.method for r in requests] == ["GET"] * 3
    assert requests[0].headers["User-Agent"].startswith("VinylManagement/")
    assert store.get_artist_sort_names() == {
        "Velvet Harbor": "Velvet Harbor",
        "Tess Lowell": "Lowell, Tess",
    }
    assert store.list_musicbrainz_artist_lookups()["Unknown Act"]["mbid"] is None

    assert await service.refresh_sort_names(["Velvet Harbor", "Unknown Act"]) == 0
    assert len(requests) == 3

    old = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    with store.connect() as conn:
        conn.execute("UPDATE musicbrainz_artists SET fetched_at = ?", (old,))
    await service.refresh_sort_names(["Velvet Harbor", "Unknown Act"])
    assert len(requests) == 4
    assert requests[-1].url.params["query"] == 'artist:"Unknown Act"'


async def test_refresh_backs_off_while_musicbrainz_is_busy(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    fake_time = _FakeTime()
    service = MusicBrainzArtistService(
        store,
        transport=_mock_musicbrainz(requests, busy={"Tess Lowell": 2}, retry_after="3"),
        sleep=fake_time.sleep,
        clock=fake_time.clock,
    )
    assert await service.refresh_sort_names(["Velvet Harbor", "Tess Lowell"]) == 2
    assert len(requests) == 4
    assert fake_time.sleeps == [1.5, 3.0, 3.0]


async def test_refresh_keeps_retrying_through_a_long_busy_spell_at_the_usual_pace(
    tmp_path: Path,
):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    times: list[float] = []
    fake_time = _FakeTime()
    service = MusicBrainzArtistService(
        store,
        transport=_mock_musicbrainz(
            requests, busy={"Tess Lowell": 30}, clock=fake_time.clock, times=times
        ),
        sleep=fake_time.sleep,
        clock=fake_time.clock,
    )

    assert await service.refresh_sort_names(["Tess Lowell", "Velvet Harbor"]) == 2

    assert len(requests) == 32
    assert min(b - a for a, b in zip(times, times[1:])) >= 1.5


async def test_requests_stay_paced_from_sort_names_into_websites(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    fake_time = _FakeTime()

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/artist/mb-vh"):
            return httpx.Response(200, json={"relations": []})
        return httpx.Response(200, json={"artists": MB_ARTISTS["Velvet Harbor"]})

    service = MusicBrainzArtistService(
        store, transport=httpx.MockTransport(handler), sleep=fake_time.sleep, clock=fake_time.clock
    )
    await service.refresh_sort_names(["Velvet Harbor"])
    await service.refresh_websites(["Velvet Harbor"])

    assert [r.url.path for r in requests] == ["/ws/2/artist", "/ws/2/artist/mb-vh"]
    assert fake_time.sleeps == [1.5]


async def test_refresh_stops_when_musicbrainz_stays_busy_without_caching_it(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    requests: list[httpx.Request] = []
    fake_time = _FakeTime()
    service = MusicBrainzArtistService(
        store,
        transport=_mock_musicbrainz(requests, busy={"Tess Lowell": -1}),
        sleep=fake_time.sleep,
        clock=fake_time.clock,
    )

    assert await service.refresh_sort_names(["Velvet Harbor", "Tess Lowell", "Artist X"]) == 1

    assert {r.url.params["query"] for r in requests} == {
        'artist:"Velvet Harbor"',
        'artist:"Tess Lowell"',
    }
    busy_for = fake_time.now - 1.5
    assert BUSY_GIVE_UP_AFTER_SECONDS <= busy_for < BUSY_GIVE_UP_AFTER_SECONDS + 2
    assert set(store.list_musicbrainz_artist_lookups()) == {"Velvet Harbor"}


def _homepage(url: str, *, ended: bool = False) -> dict:
    return {"type": "official homepage", "ended": ended, "url": {"resource": url}}


def test_pick_official_website_prefers_live_https_homepages():
    velvet_harbor = [
        _homepage("https://web.archive.org/web/19970131155102/http://www.label.example/harbor/"),
        _homepage("http://www.velvetharbor.co.uk/"),
        {"type": "bandcamp", "url": {"resource": "https://velvetharbor.bandcamp.com/"}},
    ]
    assert pick_official_website(velvet_harbor) == "http://www.velvetharbor.co.uk/"
    northbound = [_homepage("http://www.northbound.net/"), _homepage("https://northbound.net/")]
    assert pick_official_website(northbound) == "https://northbound.net/"
    assert pick_official_website([_homepage("https://old.example/", ended=True)]) is None
    assert pick_official_website([_homepage("javascript:alert(1)")]) is None
    assert pick_official_website([_homepage("https://myarchive.org/")]) == "https://myarchive.org/"


async def test_refresh_websites_checks_matched_artists_monthly(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    store.upsert_musicbrainz_artist("Paper Lanterns", "mb-pl", "Paper Lanterns")
    store.upsert_musicbrainz_artist("Elin Marsh", None, None)
    sites = {"mb-pl": [_homepage("https://paperlanterns.net/")]}
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        mbid = request.url.path.rsplit("/", 1)[-1]
        return httpx.Response(200, json={"relations": sites.get(mbid, [])})

    service = MusicBrainzArtistService(
        store, transport=httpx.MockTransport(handler), sleep=_no_sleep
    )
    names = ["Paper Lanterns", "Elin Marsh"]

    assert await service.refresh_websites(names) == 1
    assert [(r.method, r.url.path, r.url.params["inc"]) for r in requests] == [
        ("GET", "/ws/2/artist/mb-pl", "url-rels")
    ]
    assert store.get_artist_websites() == {"Paper Lanterns": "https://paperlanterns.net/"}

    assert await service.refresh_websites(names) == 0
    assert len(requests) == 1

    old = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    with store.connect() as conn:
        conn.execute("UPDATE musicbrainz_artists SET website_checked_at = ?", (old,))
    sites["mb-pl"] = []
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
        conn.execute("INSERT INTO musicbrainz_artists VALUES ('Wren', 'mb-w', 'Wren', 'x')")

    store = VinylStore(db_path)
    store.set_artist_website("Wren", "https://www.wrenmusic.net/")

    assert store.get_artist_websites() == {"Wren": "https://www.wrenmusic.net/"}
    assert store.get_artist_sort_names() == {"Wren": "Wren"}
