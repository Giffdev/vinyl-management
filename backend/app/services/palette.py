from __future__ import annotations

import colorsys
import io
import json
import logging
import math
import os
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError

logger = logging.getLogger(__name__)

TRUE_PALETTES_CACHE_NAME = "true_palettes_cache.json"

_MONOCHROME_PRIMARY = "#232b3c"
_MONOCHROME_SECONDARY = "#151a25"
_MONOCHROME_ACCENT = "#94a3b8"


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def _hls_to_hex(h: float, lightness: float, s: float) -> str:
    r, g, b = colorsys.hls_to_rgb(h % 1.0, _clamp(lightness, 0.0, 1.0), _clamp(s, 0.0, 1.0))
    return f"#{round(r * 255):02x}{round(g * 255):02x}{round(b * 255):02x}"


def _hue_distance_deg(h1: float, h2: float) -> float:
    diff = abs((h1 % 1.0) - (h2 % 1.0))
    return min(diff, 1.0 - diff) * 360.0


def extract_cover_palette(image_bytes: bytes) -> dict[str, Any] | None:
    """Extract a dark-mode-safe ambient gradient palette from cover image bytes.

    Returns ``{"primary", "secondary", "accent", "is_monochrome"}`` or ``None`` if
    the image bytes cannot be decoded (e.g., stub/truncated/corrupt data).
    """
    if not image_bytes:
        return None
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            img.load()
            rgb = img.convert("RGB").resize((64, 64), Image.Resampling.BILINEAR)
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError):
        return None

    total_pixels = 64 * 64
    try:
        quantized = rgb.quantize(colors=8, method=Image.Quantize.MEDIANCUT)
        raw_palette = quantized.getpalette() or []
        color_counts = quantized.getcolors(maxcolors=256) or []
    except Exception:
        return None

    clusters: list[dict[str, float]] = []
    for count, pal_idx in color_counts:
        base = int(pal_idx) * 3
        if base + 2 >= len(raw_palette):
            continue
        r, g, b = raw_palette[base], raw_palette[base + 1], raw_palette[base + 2]
        h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
        hl, light, hs = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
        share = float(count) / float(total_pixels)
        # Weight vivid mid-tone colors above dark/white borders
        lum_weight = 0.25 if v < 0.10 or (v > 0.94 and s < 0.10) else math.sqrt(max(v, 0.05))
        score = share * (0.20 + s * 1.8) * lum_weight
        clusters.append(
            {
                "share": share,
                "h": h,
                "s": s,
                "v": v,
                "hl": hl,
                "l": light,
                "hs": hs,
                "score": score,
            }
        )

    if not clusters:
        return None

    significant = [c for c in clusters if c["share"] >= 0.05] or clusters
    is_monochrome = all(c["s"] < 0.12 for c in significant)

    if is_monochrome:
        return {
            "primary": _MONOCHROME_PRIMARY,
            "secondary": _MONOCHROME_SECONDARY,
            "accent": _MONOCHROME_ACCENT,
            "is_monochrome": True,
        }

    ranked = sorted(clusters, key=lambda c: (-c["score"], -c["share"]))
    primary_src = ranked[0]
    p_hue = primary_src["hl"]
    p_sat = _clamp(primary_src["hs"], 0.28, 0.72)
    p_light = _clamp(primary_src["l"], 0.20, 0.34)
    primary_hex = _hls_to_hex(p_hue, p_light, p_sat)

    secondary_src = next(
        (
            c
            for c in ranked[1:]
            if c["s"] >= 0.12 and _hue_distance_deg(c["hl"], p_hue) >= 24.0
        ),
        None,
    )
    if secondary_src is not None:
        sec_hue = secondary_src["hl"]
        sec_sat = _clamp(secondary_src["hs"], 0.24, 0.65)
        sec_light = _clamp(secondary_src["l"], 0.14, 0.24)
    else:
        sec_hue = p_hue + (28.0 / 360.0)
        sec_sat = _clamp(p_sat * 0.85, 0.24, 0.65)
        sec_light = _clamp(p_light - 0.08, 0.14, 0.24)
    secondary_hex = _hls_to_hex(sec_hue, sec_light, sec_sat)

    prominent = [c for c in clusters if c["share"] >= 0.04 and c["s"] >= 0.18] or [primary_src]
    accent_src = max(
        prominent,
        key=lambda c: c["s"] * (0.5 + 0.5 * min(c["v"], 0.95)),
    )
    accent_hex = _hls_to_hex(
        accent_src["hl"],
        _clamp(accent_src["l"], 0.58, 0.70),
        _clamp(accent_src["hs"], 0.55, 0.85),
    )

    return {
        "primary": primary_hex,
        "secondary": secondary_hex,
        "accent": accent_hex,
        "is_monochrome": False,
    }


def _visible_cluster_hex(cluster: dict[str, Any], min_l: float = 0.10, max_l: float = 0.90) -> str:
    light = float(cluster["l"])
    if min_l <= light <= max_l:
        return str(cluster["hex"])
    return _hls_to_hex(float(cluster["hl"]), _clamp(light, min_l, max_l), float(cluster["hs"]))


def extract_true_cover_colors(image_bytes: bytes) -> dict[str, Any] | None:
    """Extract unclamped true sleeve colors from cover image bytes.

    Returns ``{"raw_primary", "raw_secondary", "raw_accent", "is_monochrome"}``
    or ``None`` if the image bytes cannot be decoded.
    """
    if not image_bytes:
        return None
    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            img.load()
            rgb = img.convert("RGB").resize((64, 64), Image.Resampling.BILINEAR)
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError):
        return None

    total_pixels = 64 * 64
    try:
        quantized = rgb.quantize(colors=10, method=Image.Quantize.MEDIANCUT)
        raw_palette = quantized.getpalette() or []
        color_counts = quantized.getcolors(maxcolors=256) or []
    except Exception:
        return None

    clusters: list[dict[str, Any]] = []
    for count, pal_idx in color_counts:
        base = int(pal_idx) * 3
        if base + 2 >= len(raw_palette):
            continue
        r, g, b = raw_palette[base], raw_palette[base + 1], raw_palette[base + 2]
        h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
        hl, light, hs = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
        share = float(count) / float(total_pixels)
        lum_weight = 0.25 if v < 0.10 or (v > 0.94 and s < 0.10) else math.sqrt(max(v, 0.05))
        score = share * (0.35 + s * 1.2) * lum_weight
        clusters.append(
            {
                "r": r,
                "g": g,
                "b": b,
                "hex": f"#{r:02x}{g:02x}{b:02x}",
                "share": share,
                "h": h,
                "s": s,
                "v": v,
                "hl": hl,
                "l": light,
                "hs": hs,
                "score": score,
            }
        )

    if not clusters:
        return None

    significant = [c for c in clusters if c["share"] >= 0.05] or clusters
    is_monochrome = all(c["s"] < 0.12 for c in significant)

    if is_monochrome:
        mono_pool = [c for c in clusters if c["share"] >= 0.03] or clusters
        mono_by_l = sorted(mono_pool, key=lambda c: (-c["l"], -c["share"]))
        mono_by_share = sorted(mono_pool, key=lambda c: -c["share"])

        accent_src = mono_by_l[0]
        secondary_src = mono_by_l[-1]
        if len(mono_by_l) >= 3:
            mid_candidates = [c for c in mono_by_l[1:-1] if c["share"] >= 0.05]
            primary_src = (
                max(mid_candidates, key=lambda c: c["share"])
                if mid_candidates
                else mono_by_share[0]
            )
        else:
            primary_src = mono_by_share[0]

        def _mono_hex(c: dict[str, Any]) -> str:
            return _visible_cluster_hex(c, min_l=0.10, max_l=1.0)

        return {
            "raw_primary": _mono_hex(primary_src),
            "raw_secondary": _mono_hex(secondary_src),
            "raw_accent": _mono_hex(accent_src),
            "is_monochrome": True,
        }

    # Exclude pure black/white borders when non-border pixels exist
    visible_pool = [c for c in clusters if 0.10 <= c["l"] <= 0.90]
    pool = visible_pool if visible_pool else clusters

    ranked = sorted(pool, key=lambda c: (-c["score"], -c["share"]))
    primary_src = ranked[0]

    prominent_vivid = [c for c in pool if c["share"] >= 0.025 and c["s"] >= 0.16]
    if prominent_vivid:
        accent_src = max(
            prominent_vivid,
            key=lambda c: (c["s"] * (0.5 + 0.5 * min(c["v"], 0.95)), c["share"]),
        )
    else:
        accent_src = primary_src

    distinct_candidates = [
        c
        for c in ranked[1:]
        if _hue_distance_deg(c["hl"], primary_src["hl"]) >= 22.0
        or abs(c["l"] - primary_src["l"]) >= 0.22
    ]
    distinct_non_accent = [
        c for c in distinct_candidates if c is not accent_src and c["share"] >= 0.04
    ]
    if distinct_non_accent:
        secondary_src = distinct_non_accent[0]
    elif distinct_candidates:
        secondary_src = distinct_candidates[0]
    elif len(ranked) > 1:
        secondary_src = max(ranked[1:], key=lambda c: c["share"])
    else:
        secondary_src = primary_src

    return {
        "raw_primary": _visible_cluster_hex(primary_src),
        "raw_secondary": _visible_cluster_hex(secondary_src),
        "raw_accent": _visible_cluster_hex(accent_src),
        "is_monochrome": False,
    }


def load_true_palettes_cache(path: Path) -> dict[str, dict[str, Any]]:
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


def save_true_palettes_cache(path: Path, cache: dict[str, dict[str, Any]]) -> None:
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
