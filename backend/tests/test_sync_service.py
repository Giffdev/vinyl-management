from __future__ import annotations

import asyncio
from pathlib import Path

import httpx

from app.db import VinylStore
from app.services.discogs_client import DiscogsError
from app.services.musicbrainz_artists import MusicBrainzArtistService
from app.services.showcase_exporter import build_showcase_payload
from app.services.sync_service import SyncService


class FakeDiscogsClient:
    def __init__(
        self,
        *,
        overview: list[dict],
        details: dict[int, dict],
        stats: dict[int, dict],
        fail: bool = False,
    ):
        self.is_configured = True
        self._overview = overview
        self._details = details
        self._stats = stats
        self._fail = fail
        self.detail_calls: list[int] = []
        self.stats_calls: list[int] = []

    async def get_identity(self):
        return {"username": "demo_user"}

    async def get_collection_folders(self, username: str):
        if self._fail:
            raise DiscogsError("DNS lookup failed")
        return [
            {"id": 0, "name": "All", "count": len(self._overview)},
            {"id": 1, "name": "Uncategorized", "count": len(self._overview)},
        ]

    async def get_collection_fields(self, username: str):
        return [
            {
                "id": 1,
                "name": "Media Condition",
                "type": "dropdown",
                "position": 1,
                "options": ["Mint (M)"],
            },
            {
                "id": 2,
                "name": "Sleeve Condition",
                "type": "dropdown",
                "position": 2,
                "options": ["Mint (M)"],
            },
            {"id": 3, "name": "Notes", "type": "textarea", "position": 3},
        ]

    async def get_collection_releases(self, username: str):
        return self._overview

    async def get_release(self, release_id: int):
        self.detail_calls.append(release_id)
        if release_id not in self._details:
            raise DiscogsError("Release unavailable")
        return self._details[release_id]

    async def get_wantlist(self, username: str):
        return []

    async def get_collection_value(self, username: str):
        return {"minimum": 100.0, "median": 150.0, "maximum": 200.0}

    async def get_marketplace_stats(self, release_id: int, currency: str = "USD"):
        self.stats_calls.append(release_id)
        return self._stats[release_id]


def _make_item(
    instance_id: int, release_id: int, title: str, notes: list[dict] | None = None, rating: int = 0
) -> dict:
    return {
        "instance_id": instance_id,
        "folder_id": 1,
        "date_added": "2026-12-01T00:00:00Z",
        "rating": rating,
        "notes": notes or [],
        "basic_information": {
            "id": release_id,
            "title": title,
            "artists": [{"name": "Artist X"}],
            "year": 2025,
            "genres": ["Stage & Screen"],
            "styles": ["Soundtrack"],
            "labels": [{"name": "Label A", "catno": "CAT-1"}],
            "formats": [{"name": "Vinyl", "qty": "2", "descriptions": ["LP"]}],
            "cover_image": "",
            "thumb": "",
            "master_id": None,
        },
    }


async def test_incremental_sync_preserves_purchases_and_refreshes_prices(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    # Seed existing release 101 + purchase for 101 and 999 (soon removed from Discogs)
    store.upsert_release(
        {
            "instance_id": 1,
            "release_id": 101,
            "folder_id": 1,
            "date_added": "2026-01-01T00:00:00Z",
            "rating": 0,
            "title": "Existing Album",
            "artists": ["Artist X"],
            "year": 2025,
            "genres": ["Stage & Screen"],
            "styles": ["Soundtrack"],
            "labels": [],
            "formats": [],
            "tracklist": [
                {"position": "A1", "title": "Intro", "duration": "2:00", "type": "track"}
            ],
            "identifiers": [],
            "community": {},
            "videos": [],
            "notes": [],
            "lowest_price": 40.0,
            "num_for_sale": 3,
            "details_fetched_at": "2026-01-01T00:00:00Z",
            "synced_at": "2026-01-01T00:00:00Z",
        }
    )
    store.upsert_purchase(101, price_usd=50.0, retailer="Laced", notes="Original purchase")
    store.upsert_purchase(999, price_usd=75.0, retailer="Mondo", notes="Removed release purchase")

    fake = FakeDiscogsClient(
        overview=[
            _make_item(1, 101, "Existing Album", rating=4),
            _make_item(
                2, 202, "New Album", notes=[{"field_id": 3, "value": "Laced. Total 88.50$"}]
            ),
        ],
        details={
            202: {
                "tracklist": [
                    {"position": "A1", "title": "Theme", "duration": "3:10", "type_": "track"}
                ],
                "identifiers": [],
                "community": {"have": 10, "want": 20, "rating": {"average": 4.8}},
                "lowest_price": 90.0,
                "num_for_sale": 5,
                "videos": [],
            }
        },
        stats={
            101: {"lowest_price": 62.5, "num_for_sale": 8},
            202: {"lowest_price": 95.0, "num_for_sale": 4},
        },
    )
    svc = SyncService(store, fake, username="demo_user", enable_scheduler=False)
    run = await svc.run_sync("full")

    assert run["status"] == "success"
    assert run["items_synced"] == 2
    assert run["deep_fetched"] == 1
    assert run["new_releases"] == 1
    assert run["prices_refreshed"] == 2
    assert fake.detail_calls == [202]  # release 101 skipped deep fetch!
    assert sorted(fake.stats_calls) == [101, 202]

    # Purchase ledger must remain untouched!
    assert store.get_purchase(101)["price_usd"] == 50.0
    assert store.get_purchase(999)["price_usd"] == 75.0

    # Release 101 rating and price updated; release 202 notes extracted
    r101 = store.get_release_by_id(101)
    assert r101["rating"] == 4
    assert r101["lowest_price"] == 62.5
    assert r101["num_for_sale"] == 8

    r202 = store.get_release_by_id(202)
    assert r202["notes_text"] == "Laced. Total 88.50$"
    assert r202["lowest_price"] == 95.0

    # Snapshots written
    assert store.count_price_snapshots() == 2
    ps = store.list_portfolio_snapshots()
    assert len(ps) == 1
    assert ps[0]["discogs_median_usd"] == 150.0
    assert ps[0]["realtime_listings_usd"] == 157.5


async def test_first_sync_exports_overview_then_details_before_pricing(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    fake = FakeDiscogsClient(
        overview=[_make_item(1, 101, "First"), _make_item(2, 202, "Second")],
        details={101: {"tracklist": [{"title": "Intro", "position": "A1"}]}, 202: {}},
        stats={101: {}, 202: {}},
    )
    exports = []

    def capture():
        payload, _ = build_showcase_payload(store, covers_dir=tmp_path)
        exports.append((payload, list(fake.detail_calls), list(fake.stats_calls)))

    svc = SyncService(store, fake, on_collection_changed=capture)
    run = await svc.run_sync("full")
    assert run["status"] == "success"
    assert run["new_releases"] == run["deep_fetched"] == 2
    (overview, before_details, _), (complete, after_details, before_prices) = exports
    assert before_details == []
    assert overview["pending_details"]
    assert {item["title"] for item in overview["items"]} == {"First", "Second"}
    assert after_details == [101, 202]
    assert not complete["pending_details"]
    assert complete["items"][0]["track_titles"] == ["Intro"]
    assert before_prices == []
    assert sorted(fake.stats_calls) == [101, 202]


async def test_interrupted_first_sync_keeps_overview_and_retries_details(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    fake = FakeDiscogsClient(overview=[_make_item(1, 101, "First")], details={}, stats={})
    svc = SyncService(store, fake)
    failed = await svc.run_sync("light")
    assert failed["status"] == "failed"
    assert store.get_release_by_id(101)["details_fetched_at"] is None
    fake._details[101] = {}
    retry = await svc.run_sync("light")
    assert retry["deep_fetched"] == 1
    assert store.get_release_by_id(101)["details_fetched_at"]


async def test_username_auto_discovery(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    fake = FakeDiscogsClient(overview=[], details={}, stats={})
    svc = SyncService(store, fake, username=None, enable_scheduler=False)
    run = await svc.run_sync("light")
    assert run["status"] == "success"
    assert svc.username == "demo_user"
    assert store.get_raw_setting("discovered_discogs_username") == "demo_user"


async def test_quick_sync_finishes_before_the_background_artist_lookup(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    fake = FakeDiscogsClient(overview=[_make_item(1, 101, "First")], details={101: {}}, stats={})
    requests: list[httpx.Request] = []
    exported: list[dict] = []
    musicbrainz_answers = asyncio.Event()

    async def musicbrainz(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        await musicbrainz_answers.wait()
        if request.url.path.endswith("/artist/mb-x"):
            homepage = {"type": "official homepage", "url": {"resource": "https://artistx.com/"}}
            return httpx.Response(200, json={"relations": [homepage]})
        hit = {"id": "mb-x", "score": 100, "name": "Artist X", "sort-name": "X, Artist"}
        return httpx.Response(200, json={"artists": [hit]})

    async def no_sleep(_seconds: float) -> None:
        return None

    def capture() -> None:
        exported.append(build_showcase_payload(store, covers_dir=tmp_path)[0])

    svc = SyncService(
        store,
        fake,
        on_collection_changed=capture,
        musicbrainz_artists=MusicBrainzArtistService(
            store, transport=httpx.MockTransport(musicbrainz), sleep=no_sleep
        ),
    )
    run = await svc.run_sync("light")

    assert run["status"] == "success"
    assert not svc.is_running
    musicbrainz_answers.set()
    assert svc._artist_lookup_task is not None
    await svc._artist_lookup_task
    assert [r.url.path for r in requests] == ["/ws/2/artist", "/ws/2/artist/mb-x"]
    assert exported[-1]["artist_sort_names"] == {"Artist X": "X, Artist"}
    assert exported[-1]["artist_websites"] == {"Artist X": "https://artistx.com/"}


async def test_failed_sync_logs_error_run(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    fake = FakeDiscogsClient(overview=[], details={}, stats={}, fail=True)
    svc = SyncService(store, fake, username="demo_user", enable_scheduler=False)
    run = await svc.run_sync("light")
    assert run["status"] == "failed"
    assert "DNS lookup failed" in (run["error_message"] or "")
    assert store.get_last_sync_run()["status"] == "failed"
