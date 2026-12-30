"""Link collection releases to the same albums on a Plex Media Server.

The owner signs in with a Plex PIN and picks a server. Matching then reads the server's
music libraries and records which Plex album each collection release corresponds to, so a
release page can open that album in Plex, and which Plex audio file each track maps to, so
the owner's tracklist can play the full song from Plex.

Read-only by design: every request to the Plex Media Server is a GET, and Plex albums are
only matched against releases already in the collection; nothing from Plex is added to it.
The one POST creates the sign-in PIN, and it goes to plex.tv, not to the server.
"""

from __future__ import annotations

import asyncio
import difflib
import logging
import re
import unicodedata
from typing import Any, Callable
from urllib.parse import quote, urlencode

import httpx

from app.db import VinylStore, utc_now_iso
from app.services.cover_service import clean_artist_name
from app.services.preview_service import (
    _playable_tracks,
    _score_album_candidate,
    _text_similarity,
    _title_forms,
    _variant_penalty,
)

logger = logging.getLogger(__name__)

PLEX_TV = "https://plex.tv"
PLEX_CLIENTS = "https://clients.plex.tv"
PLEX_AUTH_APP = "https://app.plex.tv/auth#?"
PRODUCT = "Vinyl Management"
MATCH_THRESHOLD = 0.85
TRACK_MATCH_THRESHOLD = 0.75
# Codecs every current browser can play straight from the original file, so no transcoding.
BROWSER_CODECS = frozenset({"mp3", "aac", "flac", "pcm", "opus", "vorbis"})
_ARTIST_THRESHOLD = 0.8
_SERVER_ID_RE = re.compile(r"^[A-Za-z0-9-]{1,128}$")
_RATING_KEY_RE = re.compile(r"^\d{1,12}$")
_PART_KEY_RE = re.compile(r"^/library/parts/\d{1,12}(?:/\d{1,12})?/file\.[A-Za-z0-9]{1,8}$")
STREAM_HEADERS = ("content-type", "content-length", "content-range", "accept-ranges")
STREAM_OPEN_TIMEOUT = 15.0


class PlexError(RuntimeError):
    pass


def _metadata_key(rating_key: str) -> str:
    return quote(f"/library/metadata/{rating_key}", safe="")


def plex_release_urls(server_id: str | None, rating_key: str | None) -> dict[str, str] | None:
    """Plex Web and iOS app links to one album; links never carry a token."""
    if not server_id or not rating_key:
        return None
    if not _SERVER_ID_RE.match(server_id) or not _RATING_KEY_RE.match(rating_key):
        return None
    key = _metadata_key(rating_key)
    return {
        "plex_url": f"https://app.plex.tv/desktop/#!/server/{server_id}/details?key={key}",
        # The Plex app's own album route; it opens older plex://preplay links on Home.
        "plex_app_url": f"plex://libraries/{server_id}/album/{rating_key}",
    }


def plex_stream_path(release_id: int, track_index: int) -> str:
    """Same-origin path the owner's player streams one matched track from."""
    return f"/api/plex/tracks/{int(release_id)}/{int(track_index)}/stream"


def match_tracks_to_plex(
    rel: dict[str, Any], plex_tracks: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Pair each release track with the same-titled track on its matched Plex album."""
    candidates = [(_title_forms(str(t.get("title") or "")), t) for t in plex_tracks]
    playable = _playable_tracks(rel)
    scored: list[tuple[float, bool, int, int]] = []
    for track_index, tr in playable:
        title = str(tr.get("title") or "").strip()
        forms = _title_forms(title)
        for i, (cand_forms, cand) in enumerate(candidates):
            cand_title = str(cand.get("title") or "").strip()
            score = _text_similarity(forms, cand_forms) + _variant_penalty(title, cand_title)
            if score >= TRACK_MATCH_THRESHOLD:
                scored.append((score, title.casefold() == cand_title.casefold(), track_index, i))
    # Closest pairs first, exact titles breaking ties, so an exact title isn't taken by
    # an earlier near-miss such as "Song (Part 2)".
    scored.sort(key=lambda s: (-s[0], not s[1], s[2], s[3]))
    used_tracks: set[int] = set()
    used_candidates: set[int] = set()
    matches: list[dict[str, Any]] = []
    for _, _, track_index, i in scored:
        if track_index in used_tracks or i in used_candidates:
            continue
        used_tracks.add(track_index)
        used_candidates.add(i)
        matches.append({"track_index": track_index, "part_key": candidates[i][1]["part_key"]})
    # A release that holds the album on more than one medium (an LP and a CD in a box set)
    # lists each song once per medium. Every copy plays the Plex track its title matched.
    titles = {idx: " ".join(str(tr.get("title") or "").split()).casefold() for idx, tr in playable}
    part_by_title: dict[str, str] = {}
    for match in matches:
        part_by_title.setdefault(titles[match["track_index"]], match["part_key"])
    for track_index, _ in playable:
        part_key = part_by_title.get(titles[track_index])
        if track_index not in used_tracks and part_key:
            matches.append({"track_index": track_index, "part_key": part_key})
    return sorted(matches, key=lambda m: m["track_index"])


def _norm_artist(name: str) -> str:
    return unicodedata.normalize("NFKC", clean_artist_name(name)).strip().lower()


def _artist_close(a: str, b: str) -> bool:
    if not a or not b:
        return False
    return a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= _ARTIST_THRESHOLD


def match_releases_to_albums(
    releases: list[dict[str, Any]], albums: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Pick the Plex album for each release whose title and artist both agree."""
    albums_by_artist: dict[str, list[dict[str, Any]]] = {}
    for album in albums:
        albums_by_artist.setdefault(_norm_artist(str(album.get("artist") or "")), []).append(album)

    links: list[dict[str, Any]] = []
    seen: set[int] = set()
    for rel in releases:
        # Owning two copies gives two rows for one release; it needs only one link.
        if int(rel["release_id"]) in seen:
            continue
        seen.add(int(rel["release_id"]))
        rel_artists = [_norm_artist(str(a)) for a in (rel.get("artists") or [])]
        rel_artists = [a for a in rel_artists if a]
        candidates = [
            album
            for artist, group in albums_by_artist.items()
            if any(_artist_close(ra, artist) for ra in rel_artists)
            for album in group
        ]
        best: tuple[float, dict[str, Any]] | None = None
        for album in candidates:
            score = _score_album_candidate(
                rel, {"collectionName": album.get("title"), "artistName": album.get("artist")}
            )
            if best is None or score > best[0]:
                best = (score, album)
        if best and best[0] >= MATCH_THRESHOLD:
            links.append(
                {
                    "release_id": int(rel["release_id"]),
                    "rating_key": str(best[1]["rating_key"]),
                    "plex_title": str(best[1].get("title") or ""),
                    "plex_artist": str(best[1].get("artist") or ""),
                    "score": best[0],
                }
            )
    return links


class PlexService:
    def __init__(
        self,
        store: VinylStore,
        *,
        on_links_changed: Callable[[], None] | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.store = store
        self.on_links_changed = on_links_changed
        self._transport = transport
        self._task: asyncio.Task[None] | None = None
        self._last_error: str | None = None
        self._album_count: int | None = None
        self._server: tuple[str, str] | None = None
        self._stream_open = asyncio.Lock()

    def _client(self, timeout: float = 15.0) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=timeout, transport=self._transport)

    def _headers(self, token: str | None = None) -> dict[str, str]:
        conn = self.store.get_plex_connection()
        headers = {
            "Accept": "application/json",
            "X-Plex-Product": PRODUCT,
            "X-Plex-Client-Identifier": conn["client_identifier"],
        }
        if token:
            headers["X-Plex-Token"] = token
        return headers

    @property
    def matching(self) -> bool:
        return self._task is not None and not self._task.done()

    def status(self) -> dict[str, Any]:
        conn = self.store.get_plex_connection()
        return {
            "signed_in": bool(conn.get("account_token")),
            "server_id": conn.get("server_id"),
            "server_name": conn.get("server_name"),
            "public_links": bool(conn.get("public_links")),
            "matched_at": conn.get("matched_at"),
            "linked_count": len(self.store.list_plex_links()),
            "release_count": self.store.count_releases(),
            "album_count": self._album_count,
            "matching": self.matching,
            "last_error": self._last_error,
        }

    # ── Sign-in ──────────────────────────────────────────────────────────────
    async def start_sign_in(self) -> dict[str, Any]:
        headers = self._headers()
        try:
            async with self._client() as client:
                resp = await client.post(
                    f"{PLEX_TV}/api/v2/pins", params={"strong": "true"}, headers=headers
                )
                resp.raise_for_status()
                pin = resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise PlexError(f"Could not reach plex.tv: {exc}") from exc
        query = urlencode(
            {
                "clientID": headers["X-Plex-Client-Identifier"],
                "code": pin["code"],
                "context[device][product]": PRODUCT,
            }
        )
        return {"pin_id": int(pin["id"]), "auth_url": PLEX_AUTH_APP + query}

    async def check_sign_in(self, pin_id: int) -> bool:
        try:
            async with self._client() as client:
                resp = await client.get(
                    f"{PLEX_TV}/api/v2/pins/{int(pin_id)}", headers=self._headers()
                )
                resp.raise_for_status()
                token = resp.json().get("authToken")
        except (httpx.HTTPError, ValueError) as exc:
            raise PlexError(f"Could not reach plex.tv: {exc}") from exc
        if not token:
            return False
        self.store.update_plex_connection(account_token=str(token))
        return True

    # ── Servers ──────────────────────────────────────────────────────────────
    async def _resources(self) -> list[dict[str, Any]]:
        token = self.store.get_plex_connection().get("account_token")
        if not token:
            raise PlexError("Sign in with Plex first")
        try:
            async with self._client() as client:
                resp = await client.get(
                    f"{PLEX_CLIENTS}/api/v2/resources",
                    params={"includeHttps": 1, "includeRelay": 1},
                    headers=self._headers(token),
                )
                if resp.status_code == 401:
                    raise PlexError("Plex sign-in expired; sign in again")
                resp.raise_for_status()
                data = resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise PlexError(f"Could not list Plex servers: {exc}") from exc
        return [r for r in data if "server" in str(r.get("provides") or "")]

    async def list_servers(self) -> list[dict[str, Any]]:
        servers = [
            {
                "id": str(r.get("clientIdentifier") or ""),
                "name": str(r.get("name") or "Plex server"),
                "owned": bool(r.get("owned")),
            }
            for r in await self._resources()
        ]
        servers = [s for s in servers if _SERVER_ID_RE.match(s["id"])]
        return sorted(servers, key=lambda s: (not s["owned"], s["name"].casefold()))

    async def select_server(self, server_id: str) -> None:
        servers = {s["id"]: s for s in await self.list_servers()}
        server = servers.get(server_id)
        if not server:
            raise PlexError("That Plex server isn't available to this account")
        self.store.replace_plex_links([])
        self.store.update_plex_connection(
            server_id=server["id"], server_name=server["name"], matched_at=None
        )
        self._album_count = None
        self._server = None
        self.start_match()

    async def _connect(
        self, client: httpx.AsyncClient, resource: dict[str, Any]
    ) -> tuple[str, str]:
        token = resource.get("accessToken") or self.store.get_plex_connection()["account_token"]
        token = str(token)
        conns = sorted(
            resource.get("connections") or [],
            key=lambda c: (bool(c.get("relay")), not c.get("local")),
        )
        uris: list[str] = []
        for c in conns:
            uris.append(str(c.get("uri") or ""))
            if c.get("local") and not c.get("relay") and c.get("address") and c.get("port"):
                uris.append(f"http://{c['address']}:{c['port']}")
        headers = self._headers(token)
        for uri in [u.rstrip("/") for u in uris if u]:
            try:
                resp = await client.get(f"{uri}/identity", headers=headers, timeout=5.0)
                if resp.status_code == 200:
                    return uri, token
            except httpx.HTTPError:
                continue
        raise PlexError(f"Couldn't reach {resource.get('name') or 'the Plex server'}")

    async def _open_server(self, client: httpx.AsyncClient) -> tuple[str, str]:
        """Reachable base URL and token of the chosen server, remembered for streaming."""
        server_id = self.store.get_plex_connection().get("server_id")
        resource = next(
            (r for r in await self._resources() if r.get("clientIdentifier") == server_id), None
        )
        if not resource:
            raise PlexError("The chosen Plex server is no longer available")
        self._server = await self._connect(client, resource)
        return self._server

    async def _fetch_albums(
        self, client: httpx.AsyncClient, base: str, token: str
    ) -> list[dict[str, Any]]:
        headers = self._headers(token)
        resp = await client.get(f"{base}/library/sections", headers=headers)
        resp.raise_for_status()
        sections = resp.json().get("MediaContainer", {}).get("Directory") or []
        albums: list[dict[str, Any]] = []
        for section in sections:
            if section.get("type") != "artist":
                continue
            resp = await client.get(
                f"{base}/library/sections/{quote(str(section['key']), safe='')}/all",
                params={"type": 9},
                headers=headers,
            )
            resp.raise_for_status()
            for item in resp.json().get("MediaContainer", {}).get("Metadata") or []:
                albums.append(
                    {
                        "rating_key": str(item.get("ratingKey") or ""),
                        "title": str(item.get("title") or ""),
                        "artist": str(item.get("parentTitle") or ""),
                    }
                )
        return [a for a in albums if _RATING_KEY_RE.match(a["rating_key"])]

    async def _fetch_tracks(
        self, client: httpx.AsyncClient, base: str, token: str, rating_key: str
    ) -> list[dict[str, Any]]:
        """An album's tracks whose audio file a browser can play as-is."""
        resp = await client.get(
            f"{base}/library/metadata/{quote(rating_key, safe='')}/children",
            headers=self._headers(token),
        )
        resp.raise_for_status()
        tracks: list[dict[str, Any]] = []
        for item in resp.json().get("MediaContainer", {}).get("Metadata") or []:
            media = (item.get("Media") or [{}])[0]
            part_key = str(((media.get("Part") or [{}])[0]).get("key") or "")
            codec = str(media.get("audioCodec") or "").lower()
            if codec in BROWSER_CODECS and _PART_KEY_RE.match(part_key):
                tracks.append({"title": str(item.get("title") or ""), "part_key": part_key})
        return tracks

    # ── Matching ─────────────────────────────────────────────────────────────
    async def match_now(self) -> None:
        try:
            releases = self.store.list_releases()
            by_id = {int(r["release_id"]): r for r in releases}
            async with self._client(timeout=60.0) as client:
                base, token = await self._open_server(client)
                albums = await self._fetch_albums(client, base, token)
                links = await asyncio.to_thread(match_releases_to_albums, releases, albums)
                for link in links:
                    tracks = await self._fetch_tracks(client, base, token, link["rating_key"])
                    link["tracks"] = match_tracks_to_plex(by_id[link["release_id"]], tracks)
        except (PlexError, httpx.HTTPError, ValueError) as exc:
            self._last_error = str(exc)[:300]
            logger.warning("Plex matching failed: %s", self._last_error)
            return
        self.store.replace_plex_links(links)
        self.store.update_plex_connection(matched_at=utc_now_iso())
        self._album_count = len(albums)
        self._last_error = None
        if self.store.get_plex_connection()["public_links"]:
            self._notify()

    def start_match(self) -> bool:
        if self.matching or not self.store.get_plex_connection().get("server_id"):
            return False
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return False
        self._last_error = None
        self._task = loop.create_task(self.match_now())
        return True

    def set_public_links(self, enabled: bool) -> None:
        self.store.update_plex_connection(public_links=bool(enabled))
        self._notify()

    # ── Streaming ────────────────────────────────────────────────────────────
    async def open_track_stream(
        self, release_id: int, track_index: int, range_header: str | None = None
    ) -> tuple[httpx.Response, httpx.AsyncClient]:
        """GET one matched track's audio file; the caller streams the body, then closes both."""
        part_key = self.store.list_plex_tracks(release_id).get(int(track_index))
        if not part_key or not _PART_KEY_RE.match(part_key):
            raise KeyError(track_index)
        client = httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, read=None), transport=self._transport
        )
        try:
            for attempt in range(2):
                base, token = self._server or await self._open_server(client)
                headers = {**self._headers(token), "Accept": "*/*", "Accept-Encoding": "identity"}
                if range_header and range_header.startswith("bytes="):
                    headers["Range"] = range_header
                request = client.build_request("GET", f"{base}{part_key}", headers=headers)
                try:
                    # Requests to Plex that open at the same instant can fail (a 502, or a
                    # connection dropped right after the headers), and iPad browsers open a
                    # burst of range requests for every track. So each request waits for the
                    # previous one's headers; the audio itself still streams in parallel.
                    async with self._stream_open:
                        resp = await asyncio.wait_for(
                            client.send(request, stream=True), STREAM_OPEN_TIMEOUT
                        )
                except (httpx.TransportError, asyncio.TimeoutError):
                    # The remembered address can go stale; look the server up once more.
                    if attempt:
                        raise
                    self._server = None
                    continue
                if resp.status_code in (200, 206):
                    return resp, client
                await resp.aclose()
                raise PlexError(f"Plex answered {resp.status_code} for this track")
            raise PlexError("Couldn't reach the Plex server")
        except BaseException:
            await client.aclose()
            raise

    async def disconnect(self) -> None:
        await self.stop()
        was_public = self.store.get_plex_connection()["public_links"]
        self.store.clear_plex_connection()
        self._album_count = None
        self._last_error = None
        self._server = None
        if was_public:
            self._notify()

    def _notify(self) -> None:
        if self.on_links_changed is not None:
            try:
                self.on_links_changed()
            except Exception:
                logger.exception("Plex on_links_changed callback failed")

    async def stop(self) -> None:
        if self.matching and self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None
