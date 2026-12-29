from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

from app.db import VinylStore, parse_notes_fields, utc_now_iso
from app.models import JobType
from app.services.discogs_client import DiscogsClient, DiscogsError
from app.services.musicbrainz_artists import MusicBrainzArtistService
from app.services.valuation import compute_release_valuation, extract_clean_artists
from app.services.wantlist_monitor import normalize_discogs_wantlist_items

logger = logging.getLogger(__name__)


def _get_tz(tz_name: str):
    try:
        return ZoneInfo(tz_name)
    except Exception:
        return timezone.utc


class SyncService:
    def __init__(
        self,
        store: VinylStore,
        discogs_client: DiscogsClient,
        *,
        username: str | None = None,
        timezone_name: str = "UTC",
        enable_scheduler: bool = True,
        on_collection_changed: Callable[[], None] | None = None,
        musicbrainz_artists: MusicBrainzArtistService | None = None,
    ) -> None:
        self.store = store
        self.client = discogs_client
        self.username = username
        self.timezone_name = timezone_name
        self.enable_scheduler = enable_scheduler
        self.on_collection_changed = on_collection_changed
        self.musicbrainz_artists = musicbrainz_artists
        self.wantlist_monitor: Any = None
        self._lock = asyncio.Lock()
        self._active_task: asyncio.Task[Any] | None = None
        self._artist_lookup_task: asyncio.Task[None] | None = None
        self._scheduler_task: asyncio.Task[None] | None = None
        self._last_scheduled_date: str | None = None
        self.progress: dict[str, Any] = {
            "running": False,
            "job_type": None,
            "phase": None,
            "current": 0,
            "total": 0,
            "started_at": None,
            "message": "",
        }

    def _today_str(self) -> str:
        return datetime.now(_get_tz(self.timezone_name)).date().isoformat()

    @property
    def is_running(self) -> bool:
        return self._lock.locked() or bool(self.progress.get("running"))

    @property
    def scheduler_active(self) -> bool:
        settings = self.store.get_settings()
        return (
            self.enable_scheduler
            and bool(settings.get("scheduler_enabled", True))
            and self.client.is_configured
            and self._scheduler_task is not None
            and not self._scheduler_task.done()
        )

    def _set_progress(
        self,
        *,
        running: bool,
        job_type: str | None = None,
        phase: str | None = None,
        current: int = 0,
        total: int = 0,
        started_at: str | None = None,
        message: str = "",
    ) -> None:
        self.progress = {
            "running": running,
            "job_type": job_type,
            "phase": phase,
            "current": current,
            "total": total,
            "started_at": started_at,
            "message": message,
        }

    def trigger_background(self, job_type: JobType = "full") -> bool:
        """Start a sync job in the background. Returns False if one is already running."""
        if self.is_running:
            return False
        self._active_task = asyncio.create_task(self.run_sync(job_type))
        return True

    def _record_portfolio_snapshot(
        self,
        snapshot_date: str,
        *,
        discogs_value: dict[str, float | None] | None = None,
    ) -> None:
        settings = self.store.get_settings()
        floor = float(settings.get("price_floor_usd", 2.0))
        releases = self.store.list_releases()
        purchases = self.store.list_purchases()
        last_known = self.store.get_last_known_prices(floor=floor)

        total_cost = sum(
            float(purchases[int(r["release_id"])]["price_usd"])
            for r in releases
            if int(r["release_id"]) in purchases
            and purchases[int(r["release_id"])].get("price_usd")
        )
        realtime = sum(
            float(r["lowest_price"]) for r in releases if r.get("lowest_price") is not None
        )
        fallback = sum(
            compute_release_valuation(
                r.get("lowest_price"),
                last_known.get(int(r["release_id"])),
                (
                    float(purchases[int(r["release_id"])]["price_usd"])
                    if int(r["release_id"]) in purchases
                    else None
                ),
                floor=floor,
            ).fallback_value
            for r in releases
        )
        self.store.upsert_portfolio_snapshot(
            snapshot_date,
            total_items=len(releases),
            total_cost_usd=total_cost,
            fallback_value_usd=fallback,
            realtime_listings_usd=realtime,
            discogs_min_usd=discogs_value.get("minimum") if discogs_value else None,
            discogs_median_usd=discogs_value.get("median") if discogs_value else None,
            discogs_max_usd=discogs_value.get("maximum") if discogs_value else None,
        )

    async def resolve_username(self) -> str:
        """Resolve Discogs username from config, cached DB setting, or /oauth/identity."""
        if self.username:
            return self.username
        cached = self.store.get_raw_setting("discovered_discogs_username")
        if cached and isinstance(cached, str):
            self.username = cached
            return cached
        identity = await self.client.get_identity()
        discovered = str(identity.get("username") or "").strip()
        if not discovered:
            raise DiscogsError("Could not determine Discogs username from /oauth/identity")
        self.username = discovered
        self.store.set_raw_setting("discovered_discogs_username", discovered)
        return discovered

    def _notify_collection_changed(self) -> None:
        if self.on_collection_changed is not None:
            try:
                self.on_collection_changed()
            except Exception:
                logger.exception("on_collection_changed callback failed")

    async def _run_light_phase(self) -> tuple[int, int, int, int, dict[str, float | None] | None]:
        """Returns (items_synced, deep_fetched, wantlist_synced, new_releases, discogs_value)."""
        now = utc_now_iso()
        username = await self.resolve_username()
        self.progress["phase"] = "collection"
        self.progress["message"] = "Fetching folders, fields, and collection overview..."

        folders = await self.client.get_collection_folders(username)
        if folders:
            self.store.replace_folders(folders)

        fields = await self.client.get_collection_fields(username)
        if fields:
            self.store.replace_fields(fields)

        overview = await self.client.get_collection_releases(username)
        existing_by_instance = self.store.get_releases_by_instance()

        self.progress["total"] = len(overview)
        records_to_save: list[dict[str, Any]] = []
        deep_fetched = 0
        new_releases = 0

        for item in overview:
            basic = item["basic_information"]
            instance_id = int(item["instance_id"])
            release_id = int(basic["id"])
            notes = item.get("notes") or []
            media_c, sleeve_c, notes_t = parse_notes_fields(notes)
            existing = existing_by_instance.get(instance_id, {})
            if not existing:
                new_releases += 1
            records_to_save.append(
                {
                    **existing,
                    "instance_id": instance_id,
                    "release_id": release_id,
                    "folder_id": int(item.get("folder_id") or 1),
                    "date_added": item.get("date_added"),
                    "rating": int(item.get("rating") or 0),
                    "title": basic["title"],
                    "artists": [a["name"] for a in basic.get("artists", [])],
                    "year": basic.get("year") or existing.get("year"),
                    "genres": basic.get("genres", []),
                    "styles": basic.get("styles", []),
                    "labels": [
                        {"name": lbl["name"], "catno": lbl.get("catno")}
                        for lbl in basic.get("labels", [])
                    ],
                    "formats": basic.get("formats", []),
                    "cover_image": basic.get("cover_image") or existing.get("cover_image"),
                    "thumb": basic.get("thumb") or existing.get("thumb"),
                    "master_id": basic.get("master_id") or existing.get("master_id"),
                    "notes": notes,
                    "media_condition": media_c,
                    "sleeve_condition": sleeve_c,
                    "notes_text": notes_t,
                    "synced_at": now,
                }
            )

        # Only seed an empty shelf. Leave details_fetched_at unset so interrupted
        # first imports resume enrichment on the next sync.
        if records_to_save and not existing_by_instance:
            self.store.upsert_releases_bulk(records_to_save)
            self._notify_collection_changed()

        for idx, rec in enumerate(records_to_save, 1):
            self.progress["current"] = idx
            if not (rec.get("details_fetched_at") or rec.get("tracklist")):
                self.progress["message"] = f"Fetching release details: {rec['title'][:40]}"
                try:
                    details = await self.client.get_release(rec["release_id"])
                except DiscogsError:
                    existing = existing_by_instance.get(rec["instance_id"])
                    if existing is not None:
                        records_to_save[idx - 1] = existing
                        continue
                    raise
                rec.update(
                    {
                        "tracklist": [
                            {
                                "position": t.get("position", ""),
                                "title": t.get("title", ""),
                                "duration": t.get("duration", ""),
                                "type": t.get("type_", "track"),
                            }
                            for t in details.get("tracklist", [])
                        ],
                        "identifiers": [
                            {"type": i.get("type", ""), "value": i.get("value", "")}
                            for i in details.get("identifiers", [])
                        ],
                        "community": {
                            "have": details.get("community", {}).get("have"),
                            "want": details.get("community", {}).get("want"),
                            "rating": details.get("community", {}).get("rating", {}).get("average"),
                        },
                        "videos": [
                            {"title": v.get("title", ""), "url": v.get("uri", "")}
                            for v in details.get("videos", [])
                        ],
                        "lowest_price": details.get("lowest_price"),
                        "num_for_sale": details.get("num_for_sale"),
                        "price_updated_at": now,
                        "details_fetched_at": now,
                    }
                )
                deep_fetched += 1

        # Save releases atomically; purchases table is NEVER touched
        self.store.upsert_releases_bulk(records_to_save, delete_missing=True)
        self._notify_collection_changed()

        # Wantlist
        self.progress["phase"] = "wantlist"
        self.progress["message"] = "Syncing wantlist..."
        raw_wants = await self.client.get_wantlist(username)
        want_items = normalize_discogs_wantlist_items(raw_wants, now)
        self.store.replace_wantlist(want_items)
        if self.wantlist_monitor is not None:
            self.wantlist_monitor.mark_membership_synced()

        # Official Discogs collection value (1 API call)
        self.progress["phase"] = "value"
        self.progress["message"] = "Fetching Discogs collection value..."
        discogs_value: dict[str, float | None] | None = None
        try:
            discogs_value = await self.client.get_collection_value(username)
        except DiscogsError as exc:
            logger.warning("Could not fetch Discogs collection value: %s", exc)

        return len(records_to_save), deep_fetched, len(want_items), new_releases, discogs_value

    async def _run_prices_phase(self, *, batch_limit: int | None = None) -> tuple[int, list[str]]:
        releases = self.store.get_releases_for_price_refresh(limit=batch_limit)
        today = self._today_str()
        now = utc_now_iso()
        self.progress["phase"] = "prices"
        self.progress["current"] = 0
        self.progress["total"] = len(releases)
        self.progress["message"] = f"Refreshing market prices (0/{len(releases)})..."

        refreshed = 0
        errors: list[str] = []
        snapshot_rows: list[tuple[str, int, str, float | None, int | None, str]] = []

        for idx, rel in enumerate(releases, 1):
            rid = int(rel["release_id"])
            title = rel["title"]
            self.progress["current"] = idx
            self.progress["message"] = f"Pricing {idx}/{len(releases)}: {title[:36]}"
            try:
                stats = await self.client.get_marketplace_stats(rid, currency="USD")
                lp = stats.get("lowest_price")
                nfs = stats.get("num_for_sale")
                self.store.update_release_price(rid, lp, nfs, now)
                snapshot_rows.append((today, rid, title, lp, nfs, "discogs_stats"))
                refreshed += 1
            except DiscogsError as exc:
                errors.append(f"{rid}: {exc}")
                logger.warning("Price refresh failed for release %s: %s", rid, exc)

        if snapshot_rows:
            self.store.upsert_price_snapshots(snapshot_rows)
        return refreshed, errors

    async def _look_up_artists(self) -> None:
        """Fetch MusicBrainz sort names and websites; a lookup failure is only logged."""
        if self.musicbrainz_artists is None:
            return
        names: list[str] = []
        for rel in self.store.list_releases():
            names.extend(extract_clean_artists(rel.get("artists") or []))
        try:
            changed = await self.musicbrainz_artists.refresh_sort_names(names)
            changed += await self.musicbrainz_artists.refresh_websites(names)
        except Exception:
            logger.exception("MusicBrainz artist lookup failed")
            return
        if changed:
            self._notify_collection_changed()

    def _start_artist_lookup(self) -> None:
        """Run the MusicBrainz lookup in the background, outside the sync lock.

        The first backfill takes minutes at MusicBrainz's rate limit, and a Quick Sync
        shouldn't wait for it. Only one lookup runs at a time.
        """
        if self.musicbrainz_artists is None:
            return
        if self._artist_lookup_task is not None and not self._artist_lookup_task.done():
            return
        self._artist_lookup_task = asyncio.create_task(self._look_up_artists())

    async def run_sync(
        self,
        job_type: JobType = "full",
        *,
        price_batch_limit: int | None = None,
    ) -> dict[str, Any]:
        async with self._lock:
            started_at = utc_now_iso()
            run_id = self.store.create_sync_run(job_type)
            self._set_progress(
                running=True,
                job_type=job_type,
                phase="starting",
                current=0,
                total=0,
                started_at=started_at,
                message=f"Starting {job_type} sync...",
            )

            items_synced = 0
            deep_fetched = 0
            prices_refreshed = 0
            wantlist_synced = 0
            new_releases = 0
            discogs_value: dict[str, float | None] | None = None
            price_errors: list[str] = []

            try:
                if not self.client.is_configured:
                    raise DiscogsError("Discogs token is not configured")

                if job_type in ("light", "full"):
                    (
                        items_synced,
                        deep_fetched,
                        wantlist_synced,
                        new_releases,
                        discogs_value,
                    ) = await self._run_light_phase()

                if job_type in ("prices", "full"):
                    prices_refreshed, price_errors = await self._run_prices_phase(
                        batch_limit=price_batch_limit
                    )

                if job_type == "full" and self.wantlist_monitor is not None:
                    try:
                        await self.wantlist_monitor.refresh_paused_items()
                    except Exception as exc:
                        logger.warning("Paused wantlist refresh failed: %s", exc)

                self._record_portfolio_snapshot(self._today_str(), discogs_value=discogs_value)
                error_msg = None
                if price_errors:
                    error_msg = f"{len(price_errors)} price lookup(s) failed: " + "; ".join(
                        price_errors[:3]
                    )
                run = self.store.finish_sync_run(
                    run_id,
                    status="success",
                    items_synced=items_synced,
                    deep_fetched=deep_fetched,
                    prices_refreshed=prices_refreshed,
                    wantlist_synced=wantlist_synced,
                    new_releases=new_releases,
                    error_message=error_msg,
                )
                self._set_progress(running=False, message="Sync complete")
                if job_type in ("light", "full"):
                    self._start_artist_lookup()
                return run
            except Exception as exc:
                logger.exception("Sync job %s failed", job_type)
                run = self.store.finish_sync_run(
                    run_id,
                    status="failed",
                    items_synced=items_synced,
                    deep_fetched=deep_fetched,
                    prices_refreshed=prices_refreshed,
                    wantlist_synced=wantlist_synced,
                    new_releases=new_releases,
                    error_message=str(exc)[:500],
                )
                self._set_progress(running=False, message=f"Sync failed: {exc}")
                return run

    async def _scheduler_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(60)
                settings = self.store.get_settings()
                if not settings.get("scheduler_enabled", True) or not self.client.is_configured:
                    continue
                now = datetime.now(_get_tz(self.timezone_name))
                today = now.date().isoformat()
                if self._last_scheduled_date == today:
                    continue
                target_hour = int(settings.get("daily_sync_hour", 3))
                target_min = int(settings.get("daily_sync_minute", 0))
                if (now.hour, now.minute) < (target_hour, target_min):
                    continue
                self._last_scheduled_date = today
                mode = settings.get("price_refresh_mode", "daily")
                if mode == "daily":
                    await self.run_sync("full")
                elif mode == "weekly":
                    weekday = int(settings.get("price_refresh_weekday", 6))
                    job: JobType = "full" if now.weekday() == weekday else "light"
                    await self.run_sync(job)
                elif mode == "rolling":
                    batch_size = int(settings.get("rolling_batch_size", 20))
                    await self.run_sync("full", price_batch_limit=batch_size)
                else:
                    await self.run_sync("light")
            except asyncio.CancelledError:
                break
            except Exception:
                logger.exception("Scheduler loop error")

    def start_scheduler(self) -> None:
        if not self.enable_scheduler or not self.client.is_configured:
            return
        if self._scheduler_task is None or self._scheduler_task.done():
            self._scheduler_task = asyncio.create_task(self._scheduler_loop())

    async def stop_scheduler(self) -> None:
        if self._scheduler_task is not None and not self._scheduler_task.done():
            self._scheduler_task.cancel()
            try:
                await self._scheduler_task
            except asyncio.CancelledError:
                pass
        if self._active_task is not None and not self._active_task.done():
            self._active_task.cancel()
            try:
                await self._active_task
            except asyncio.CancelledError:
                pass
        if self._artist_lookup_task is not None and not self._artist_lookup_task.done():
            self._artist_lookup_task.cancel()
            try:
                await self._artist_lookup_task
            except asyncio.CancelledError:
                pass
