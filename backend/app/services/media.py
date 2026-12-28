"""Which physical medium a Discogs release is. Mirrors frontend/src/lib/media.ts."""

from __future__ import annotations

from typing import Any

# Discogs format name -> (medium, what one item is called).
OTHER_MEDIA_BY_FORMAT_NAME: dict[str, tuple[str, str]] = {
    "cd": ("CD", "CD"),
    "cdr": ("CD", "CD"),
    "cdv": ("CD", "CD"),
    "hybrid": ("CD", "CD"),
    "sacd": ("SACD", "SACD"),
    "dvd": ("DVD", "DVD"),
    "dvdr": ("DVD", "DVD"),
    "hd dvd": ("DVD", "DVD"),
    "blu-ray": ("Blu-ray", "Blu-ray"),
    "blu-ray-r": ("Blu-ray", "Blu-ray"),
    "minidisc": ("MiniDisc", "MiniDisc"),
    "cassette": ("Cassette", "Cassette"),
    "microcassette": ("Cassette", "Cassette"),
    "vhs": ("VHS", "VHS"),
    "file": ("Digital", "File"),
}
_VINYL_FORMAT_NAMES = frozenset({"lathe cut", "flexi-disc"})


def is_vinyl_format(fmt: dict[str, Any]) -> bool:
    name = str(fmt.get("name") or "").strip().lower()
    descs = [str(d).lower() for d in (fmt.get("descriptions") or [])]
    return (
        "vinyl" in name
        or name in _VINYL_FORMAT_NAMES
        or "lp" in descs
        or '12"' in descs
        or '7"' in descs
        or '10"' in descs
    )


def other_medium(fmt: dict[str, Any]) -> tuple[str, str] | None:
    return OTHER_MEDIA_BY_FORMAT_NAME.get(str(fmt.get("name") or "").strip().lower())


def release_other_medium(formats: list[dict[str, Any]]) -> tuple[str, str] | None:
    """The medium of a release with no vinyl (e.g. ("CD", "CD")), or None."""
    valid = [fmt for fmt in formats if isinstance(fmt, dict)]
    if any(is_vinyl_format(fmt) for fmt in valid):
        return None
    return next((m for m in map(other_medium, valid) if m), None)


def is_non_vinyl_release(formats: list[dict[str, Any]] | None) -> bool:
    """True for releases like a CD-only album: no vinyl and a recognized other medium."""
    return release_other_medium(formats or []) is not None


def shelf_releases(
    releases: list[dict[str, Any]], *, show_non_vinyl: bool
) -> list[dict[str, Any]]:
    """The shelf, stats and showcase stay vinyl-only unless non-vinyl releases are opted in."""
    if show_non_vinyl:
        return releases
    return [rel for rel in releases if not is_non_vinyl_release(rel.get("formats"))]
