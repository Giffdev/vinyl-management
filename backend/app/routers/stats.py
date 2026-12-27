from __future__ import annotations

import asyncio
import json
import logging
import os
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query, Request

from app.models import PortfolioStats
from app.services.cover_service import CoverError, CoverFetchError, effective_cover_url
from app.services.palette import extract_true_cover_colors
from app.services.valuation import compute_portfolio_stats

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/stats", tags=["stats"])

_TRUE_PALETTES_CACHE_NAME = "true_palettes_cache.json"


def _cache_path(request: Request) -> Path:
    return Path(request.app.state.settings.data_dir) / _TRUE_PALETTES_CACHE_NAME


def _load_true_palettes_cache(path: Path) -> dict[str, dict[str, Any]]:
    if not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, dict[str, Any]] = {}
    for key, val in raw.items():
        if (
            isinstance(key, str)
            and isinstance(val, dict)
            and isinstance(val.get("raw_primary"), str)
            and isinstance(val.get("raw_secondary"), str)
            and isinstance(val.get("raw_accent"), str)
        ):
            clean[key] = {
                "source_key": str(val.get("source_key") or ""),
                "raw_primary": val["raw_primary"],
                "raw_secondary": val["raw_secondary"],
                "raw_accent": val["raw_accent"],
                "is_monochrome": bool(val.get("is_monochrome", False)),
            }
    return clean


def _save_true_palettes_cache(path: Path, cache: dict[str, dict[str, Any]]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            prefix=".true_palettes_",
            suffix=".tmp",
            dir=str(path.parent),
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(cache, fh, separators=(",", ":"), sort_keys=True)
            os.replace(tmp_name, path)
        except BaseException:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
    except OSError:
        logger.debug("Could not persist true palettes cache at %s", path, exc_info=True)


def _release_source_key(
    rel: dict[str, Any],
    overrides: dict[int, dict[str, Any]],
) -> str | None:
    rid = int(rel["release_id"])
    override = overrides.get(rid)
    discogs_cover = rel.get("cover_image") or rel.get("thumb") or None
    cover_url, _src = effective_cover_url(rid, discogs_cover, override)
    return cover_url


@router.get("", response_model=PortfolioStats)
async def get_stats(
    request: Request,
    limit: int = Query(default=10, ge=1, le=50),
) -> PortfolioStats:
    store = request.app.state.store
    floor = float(store.get_settings().get("price_floor_usd", 2.0))
    stats = compute_portfolio_stats(
        releases=store.list_releases(),
        purchases_by_rid=store.list_purchases(),
        last_known_prices=store.get_last_known_prices(floor=floor),
        price_snapshots=store.list_price_snapshots(),
        portfolio_snapshots=store.list_portfolio_snapshots(),
        preorders=store.list_preorders(),
        unassigned=store.list_unassigned(),
        floor=floor,
        limit=limit,
        cover_overrides=store.list_cover_overrides(),
        pressing_overrides=store.list_pressing_overrides(),
        release_editions=store.list_release_editions(),
    )
    return PortfolioStats(**stats)


@router.get("/palettes")
async def get_stats_palettes(request: Request) -> dict[str, dict[str, dict[str, str | bool]]]:
    store = request.app.state.store
    cover_service = request.app.state.cover_service
    path = _cache_path(request)
    cache = _load_true_palettes_cache(path)
    releases = store.list_releases()
    overrides = store.list_cover_overrides()
    source_keys: dict[str, str] = {}
    dirty = False

    for rel in releases:
        rid = int(rel["release_id"])
        rid_str = str(rid)
        source_key = _release_source_key(rel, overrides)
        if not source_key:
            continue
        source_keys[rid_str] = source_key

        existing = cache.get(rid_str)
        if existing and existing.get("source_key") == source_key:
            continue

        cached_img = cover_service.get_cached_image_path(rid)
        if cached_img is None:
            continue
        img_path, _ct = cached_img
        try:
            data = img_path.read_bytes()
        except OSError:
            continue
        extracted = extract_true_cover_colors(data)
        if extracted is None:
            continue
        cache[rid_str] = {"source_key": source_key, **extracted}
        dirty = True

    if dirty:
        _save_true_palettes_cache(path, cache)

    palettes: dict[str, dict[str, str | bool]] = {
        str(rid): {
            "primary": p["primary"],
            "secondary": p["secondary"],
            "accent": p["accent"],
            "is_monochrome": bool(p["is_monochrome"]),
        }
        for rid, p in store.list_cover_palettes().items()
    }

    for rid_str, tp in cache.items():
        expected_key = source_keys.get(rid_str)
        if expected_key is None or tp.get("source_key") != expected_key:
            continue
        entry = palettes.get(rid_str)
        if entry is not None:
            entry["raw_primary"] = str(tp["raw_primary"])
            entry["raw_secondary"] = str(tp["raw_secondary"])
            entry["raw_accent"] = str(tp["raw_accent"])
        else:
            palettes[rid_str] = {
                "primary": str(tp["raw_primary"]),
                "secondary": str(tp["raw_secondary"]),
                "accent": str(tp["raw_accent"]),
                "is_monochrome": bool(tp.get("is_monochrome", False)),
                "raw_primary": str(tp["raw_primary"]),
                "raw_secondary": str(tp["raw_secondary"]),
                "raw_accent": str(tp["raw_accent"]),
            }

    return {"palettes": palettes}


@router.post("/palettes/warm")
async def warm_stats_palettes(request: Request) -> dict[str, int]:
    store = request.app.state.store
    cover_service = request.app.state.cover_service
    path = _cache_path(request)
    cache = _load_true_palettes_cache(path)
    releases = store.list_releases()
    overrides = store.list_cover_overrides()

    pending: list[tuple[int, str, str]] = []
    cached_count = 0

    for rel in releases:
        rid = int(rel["release_id"])
        source_key = _release_source_key(rel, overrides)
        if not source_key:
            continue
        rid_str = str(rid)
        existing = cache.get(rid_str)
        if existing and existing.get("source_key") == source_key:
            cached_count += 1
            continue
        pending.append((rid, rid_str, source_key))

    newly_extracted = 0
    failed = 0
    remote_tasks: list[tuple[str, str]] = []

    for rid, rid_str, source_key in pending:
        cached_img = cover_service.get_cached_image_path(rid)
        if cached_img is None:
            remote_tasks.append((rid_str, source_key))
            continue
        img_path, _ct = cached_img
        try:
            data = img_path.read_bytes()
        except OSError:
            failed += 1
            continue
        extracted = extract_true_cover_colors(data)
        if extracted is None:
            failed += 1
            continue
        cache[rid_str] = {"source_key": source_key, **extracted}
        newly_extracted += 1

    if remote_tasks:
        sem = asyncio.Semaphore(8)

        async def _fetch_one(rid_str: str, url: str) -> tuple[str, str, dict[str, Any] | None]:
            async with sem:
                try:
                    data, _ext, _ct, _w, _h = await cover_service._download_and_inspect(url)
                except (CoverError, CoverFetchError) as exc:
                    logger.info("Warm palette fetch failed for release %s: %s", rid_str, exc)
                    return rid_str, url, None
                except Exception:
                    logger.debug("Unexpected warm palette error for %s", rid_str, exc_info=True)
                    return rid_str, url, None
                return rid_str, url, extract_true_cover_colors(data)

        results = await asyncio.gather(*(_fetch_one(r, u) for r, u in remote_tasks))
        for rid_str, source_key, extracted in results:
            if extracted is None:
                failed += 1
            else:
                cache[rid_str] = {"source_key": source_key, **extracted}
                newly_extracted += 1

    if newly_extracted > 0:
        _save_true_palettes_cache(path, cache)

    total = cached_count + newly_extracted + failed
    return {
        "total": total,
        "cached": cached_count,
        "newly_extracted": newly_extracted,
        "failed": failed,
    }
