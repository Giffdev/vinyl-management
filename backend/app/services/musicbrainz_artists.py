"""Artist facts from MusicBrainz, matched once per artist and cached.

Discogs only gives artist names, and a name alone can't tell a band from a person,
so "Last name" sorting uses each artist's curated MusicBrainz sort name ("Mitchell, Joni"
but "Daft Punk"), and release pages link to the artist's official website.
Only GET requests are made, at MusicBrainz's rate limit.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import unicodedata
from collections.abc import Awaitable, Callable, Iterable
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote, urlsplit

import httpx

from app.db import VinylStore

logger = logging.getLogger(__name__)

DEFAULT_MUSICBRAINZ_API_BASE = "https://musicbrainz.org/ws/2"
USER_AGENT = "VinylManagement/1.0 ( https://github.com/WIIASD/vinyl-management )"
MIN_SCORE = 90
REQUEST_INTERVAL_SECONDS = 1.5
# MusicBrainz answers 503 when its shared rate limit is used up, in spells that can last a
# minute or more. Keep retrying at the usual pace (and at least Retry-After) before giving up.
BUSY_GIVE_UP_AFTER_SECONDS = 120.0
RETRY_MISSES_AFTER = timedelta(days=30)
# Compilation credits, not artists: looking them up only risks matching an unrelated act.
_VARIOUS_ARTISTS = frozenset({"various", "various artists"})
# Official sites move or lapse, so re-check them rather than keep linking a stale domain.
RECHECK_WEBSITES_AFTER = timedelta(days=30)
# The first backfill checks every artist at once; capping re-checks per run (oldest first)
# spreads the monthly refresh over several syncs instead of one burst.
MAX_WEBSITE_RECHECKS_PER_RUN = 20


_DASHES = re.compile(r"[\u2010-\u2015\u2212]")
_AMPERSAND = re.compile(r"\s*&\s*")


def _fold(name: str) -> str:
    """Compare names loosely: case, accents, Unicode dashes and "&" vs "and"."""
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    folded = "".join(c for c in decomposed if not unicodedata.combining(c))
    folded = _AMPERSAND.sub(" and ", _DASHES.sub("-", folded))
    return " ".join(folded.split())


def _quote(name: str) -> str:
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


def pick_artist(name: str, artists: list[dict[str, Any]]) -> tuple[str, str] | None:
    """(mbid, sort name) of a strong search hit named `name`, else one with `name` as an alias.

    Primary names are checked across every hit first, so an alias on an earlier hit can't
    beat an exact name on a later one.
    """
    wanted = _fold(name)
    strong = [
        a for a in artists if int(a.get("score") or 0) >= MIN_SCORE and str(a.get("id") or "")
    ]
    for artist in strong:
        if _fold(str(artist.get("name") or "")) == wanted:
            sort_name = str(artist.get("sort-name") or "").strip()
            if sort_name:
                return str(artist["id"]), sort_name
    for artist in strong:
        for alias in artist.get("aliases") or []:
            if _fold(str(alias.get("name") or "")) == wanted:
                sort_name = str(alias.get("sort-name") or artist.get("sort-name") or "").strip()
                if sort_name:
                    return str(artist["id"]), sort_name
    return None


def pick_official_website(relations: list[dict[str, Any]]) -> str | None:
    """The artist's current official homepage, preferring https.

    Skips ended links and web-archive snapshots (MusicBrainz keeps both as history).
    """
    urls: list[str] = []
    for rel in relations:
        if rel.get("type") != "official homepage" or rel.get("ended"):
            continue
        url = str((rel.get("url") or {}).get("resource") or "").strip()
        host = (urlsplit(url).hostname or "").lower()
        archived = host == "archive.org" or host.endswith(".archive.org")
        if url.startswith(("https://", "http://")) and host and not archived:
            urls.append(url)
    return min(urls, key=lambda u: not u.startswith("https://"), default=None)


class MusicBrainzArtistService:
    def __init__(
        self,
        store: VinylStore,
        *,
        api_base: str = DEFAULT_MUSICBRAINZ_API_BASE,
        transport: httpx.AsyncBaseTransport | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.store = store
        self.api_base = api_base.rstrip("/")
        self._transport = transport
        self._sleep = sleep
        self._clock = clock
        self._last_request_at: float | None = None

    def _names_to_look_up(self, names: Iterable[str]) -> list[str]:
        looked_up = self.store.list_musicbrainz_artist_lookups()
        retry_before = datetime.now(timezone.utc) - RETRY_MISSES_AFTER
        todo: list[str] = []
        for name in dict.fromkeys(n.strip() for n in names if n and n.strip()):
            if _fold(name) in _VARIOUS_ARTISTS:
                continue
            row = looked_up.get(name)
            if row is None:
                todo.append(name)
            elif row["mbid"] is None and _parse_iso(str(row["fetched_at"])) < retry_before:
                todo.append(name)
        return todo

    async def refresh_sort_names(self, names: Iterable[str]) -> int:
        """Look up names with no cached answer. Returns how many sort names were found.

        Stops at the first network or API error so the rest are retried on the next sync.
        """
        todo = self._names_to_look_up(names)
        found = 0
        if not todo:
            return 0
        async with self._client() as client:
            for name in todo:
                try:
                    resp = await self._get(
                        client,
                        "artist",
                        {"query": f"artist:{_quote(name)}", "fmt": "json", "limit": 5},
                    )
                    match = pick_artist(name, resp.json().get("artists") or [])
                except (httpx.HTTPError, ValueError) as exc:
                    logger.warning("MusicBrainz sort-name lookup stopped at %r: %s", name, exc)
                    break
                mbid, sort_name = match if match else (None, None)
                self.store.upsert_musicbrainz_artist(name, mbid, sort_name)
                found += match is not None
        return found

    async def refresh_websites(self, names: Iterable[str]) -> int:
        """Fetch official websites for matched artists not checked in the last 30 days.

        Artists never checked are all fetched; stale re-checks are capped per run, oldest
        first. Returns how many artists' websites changed. Stops at the first network or
        API error.
        """
        lookups = self.store.list_musicbrainz_artist_lookups()
        recheck_before = datetime.now(timezone.utc) - RECHECK_WEBSITES_AFTER
        todo: list[tuple[str, str, str | None]] = []
        stale: list[tuple[datetime, str, str, str | None]] = []
        for name in dict.fromkeys(n.strip() for n in names if n and n.strip()):
            row = lookups.get(name)
            if not row or not row.get("mbid"):
                continue
            checked = row.get("website_checked_at")
            if checked is None:
                todo.append((name, str(row["mbid"]), row.get("website")))
            elif (checked_at := _parse_iso(str(checked))) < recheck_before:
                stale.append((checked_at, name, str(row["mbid"]), row.get("website")))
        stale.sort(key=lambda item: item[0])
        todo.extend((n, mbid, site) for _, n, mbid, site in stale[:MAX_WEBSITE_RECHECKS_PER_RUN])
        changed = 0
        if not todo:
            return 0
        async with self._client() as client:
            for name, mbid, previous in todo:
                try:
                    resp = await self._get(
                        client, f"artist/{quote(mbid, safe='')}", {"inc": "url-rels", "fmt": "json"}
                    )
                    website = pick_official_website(resp.json().get("relations") or [])
                except (httpx.HTTPError, ValueError) as exc:
                    logger.warning("MusicBrainz website lookup stopped at %r: %s", name, exc)
                    break
                self.store.set_artist_website(name, website)
                changed += website != previous
        return changed

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=15.0,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            transport=self._transport,
        )

    async def _pace(self) -> None:
        """Keep every request, across both lookups, at least REQUEST_INTERVAL_SECONDS apart."""
        if self._last_request_at is not None:
            wait = REQUEST_INTERVAL_SECONDS - (self._clock() - self._last_request_at)
            if wait > 0:
                await self._sleep(wait)
        self._last_request_at = self._clock()

    async def _get(
        self, client: httpx.AsyncClient, path: str, params: dict[str, Any]
    ) -> httpx.Response:
        url = f"{self.api_base}/{path}"
        busy_since: float | None = None
        while True:
            await self._pace()
            resp = await client.get(url, params=params)
            if resp.status_code != 503:
                break
            if busy_since is None:
                busy_since = self._clock()
            elif self._clock() - busy_since >= BUSY_GIVE_UP_AFTER_SECONDS:
                break
            await self._sleep(_retry_after(resp) or 1.0)
        resp.raise_for_status()
        return resp


def _retry_after(resp: httpx.Response) -> float | None:
    try:
        return min(float(resp.headers.get("Retry-After", "")), 60.0)
    except ValueError:
        return None


def _parse_iso(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return datetime.min.replace(tzinfo=timezone.utc)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
