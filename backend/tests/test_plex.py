from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import VinylStore
from app.main import create_app
from app.services.importer import export_backup_json
from app.services.plex_service import (
    PlexService,
    match_releases_to_albums,
    match_tracks_to_plex,
)
from app.services.showcase_exporter import build_showcase_payload

SERVER_ID = "abc123def456"
ACCOUNT_TOKEN = "account-secret"
SERVER_TOKEN = "server-secret"
PLEX_ALBUMS = [
    {"ratingKey": "1001", "title": "Harbor Lights", "parentTitle": "The Paper Lanterns"},
    {"ratingKey": "1002", "title": "Paper Boats", "parentTitle": "The Paper Lanterns"},
    {"ratingKey": "1003", "title": "Quiet Machines", "parentTitle": "Mira Vale"},
    {"ratingKey": "1004", "title": "Greatest Hits", "parentTitle": "Northbound Static"},
]
MP3_PART = "/library/parts/501/1700000000/file.mp3"
AUDIO = b"0123456789"


def _plex_track(title: str, codec: str, part_key: str) -> dict:
    return {"title": title, "Media": [{"audioCodec": codec, "Part": [{"key": part_key}]}]}


PLEX_TRACKS = {
    "1001": [
        _plex_track("Breakwater", "mp3", MP3_PART),
        _plex_track("Undertow", "flac", "/library/parts/502/1700000000/file.flac"),
        # Apple Lossless doesn't play in every browser, so it gets no stream.
        _plex_track("Night Ferry", "alac", "/library/parts/503/1700000000/file.m4a"),
    ],
}


def _release(rid: int, title: str, artist: str, tracks: tuple[str, ...] = ()) -> dict:
    return {
        "instance_id": rid,
        "release_id": rid,
        "folder_id": 1,
        "date_added": "2026-01-01T00:00:00Z",
        "title": title,
        "artists": [artist],
        "formats": [{"name": "Vinyl", "qty": "1", "descriptions": ["LP"]}],
        "tracklist": [{"type": "heading", "title": "Side A"}]
        + [{"type": "track", "position": f"A{i}", "title": t} for i, t in enumerate(tracks, 1)],
    }


RELEASES = [
    _release(
        1,
        "Harbor Lights",
        "The Paper Lanterns",
        ("Breakwater", "Undertow", "Night Ferry", "Paper Moon"),
    ),
    _release(2, "Quiet Machines", "Mira Vale"),
    _release(3, "Low Tide", "The Paper Lanterns"),
    _release(4, "Greatest Hits", "Juniper & Ash"),
]


def test_matches_only_when_title_and_artist_agree():
    albums = [
        {"rating_key": a["ratingKey"], "title": a["title"], "artist": a["parentTitle"]}
        for a in PLEX_ALBUMS
    ]
    second_copy = {**RELEASES[0], "instance_id": 99}
    links = match_releases_to_albums([*RELEASES, second_copy], albums)
    assert [(link["release_id"], link["rating_key"]) for link in links] == [
        (1, "1001"),
        (2, "1003"),
    ]


class FakePlex:
    """plex.tv plus one owned server whose plex.direct address is unreachable."""

    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        host, path = request.url.host, request.url.path
        if host == "plex.tv" and path == "/api/v2/pins":
            return httpx.Response(201, json={"id": 42, "code": "pin-code"})
        if host == "plex.tv" and path == "/api/v2/pins/42":
            return httpx.Response(200, json={"id": 42, "authToken": ACCOUNT_TOKEN})
        if host == "clients.plex.tv" and path == "/api/v2/resources":
            assert request.headers["X-Plex-Token"] == ACCOUNT_TOKEN
            return httpx.Response(
                200,
                json=[
                    {
                        "name": "Friend's Plex",
                        "provides": "server",
                        "owned": False,
                        "clientIdentifier": "friend1",
                        "accessToken": "x",
                        "connections": [],
                    },
                    {"name": "Living Room TV", "provides": "player", "clientIdentifier": "tv1"},
                    {
                        "name": "Home Plex",
                        "provides": "server",
                        "owned": True,
                        "clientIdentifier": SERVER_ID,
                        "accessToken": SERVER_TOKEN,
                        "connections": [
                            {
                                "uri": "https://10-0-0-20.x.plex.direct:32400",
                                "local": True,
                                "relay": False,
                                "address": "10.0.0.20",
                                "port": 32400,
                            },
                        ],
                    },
                ],
            )
        if host.endswith("plex.direct"):
            raise httpx.ConnectTimeout("timed out", request=request)
        if host == "10.0.0.20":
            assert request.headers["X-Plex-Token"] == SERVER_TOKEN
            if path == "/identity":
                return httpx.Response(200, json={"MediaContainer": {}})
            if path == "/library/sections":
                return httpx.Response(
                    200,
                    json={
                        "MediaContainer": {
                            "Directory": [
                                {"key": "1", "type": "movie", "title": "Movies"},
                                {"key": "3", "type": "artist", "title": "Music"},
                            ]
                        }
                    },
                )
            if path == "/library/sections/3/all" and request.url.params["type"] == "9":
                return httpx.Response(200, json={"MediaContainer": {"Metadata": PLEX_ALBUMS}})
            if path.startswith("/library/metadata/") and path.endswith("/children"):
                tracks = PLEX_TRACKS.get(path.split("/")[3], [])
                return httpx.Response(200, json={"MediaContainer": {"Metadata": tracks}})
            if path == MP3_PART:
                headers = {
                    "Content-Type": "audio/mpeg",
                    "Accept-Ranges": "bytes",
                    "X-Plex-Protocol": "1.0",
                }
                if request.headers.get("Range") == "bytes=2-5":
                    headers["Content-Range"] = f"bytes 2-5/{len(AUDIO)}"
                    return httpx.Response(206, content=AUDIO[2:6], headers=headers)
                return httpx.Response(200, content=AUDIO, headers=headers)
        return httpx.Response(404)


def _wait_for_match(client: TestClient) -> dict:
    for _ in range(100):
        status = client.get("/api/plex").json()
        if not status["matching"]:
            return status
        time.sleep(0.05)
    raise AssertionError("Plex matching did not finish")


def _plex_app(tmp_path: Path):
    store = VinylStore(tmp_path / "vinyl.db")
    store.upsert_releases_bulk(RELEASES)
    settings = Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "vinyl.db",
        static_dir=tmp_path / "nonexistent",
        discogs_token=None,
        discogs_username="demo",
        discogs_env_file=None,
        legacy_vinyl_dir=None,
        enable_scheduler=False,
    )
    app = create_app(settings=settings, store=store)
    fake = FakePlex()
    app.state.plex_service = PlexService(store, transport=httpx.MockTransport(fake))
    return app, store, fake


def test_plex_links_are_read_only_owner_only_and_never_leak_tokens(tmp_path: Path):
    app, store, fake = _plex_app(tmp_path)
    with TestClient(app) as client:
        pin = client.post("/api/plex/pin").json()
        assert pin["pin_id"] == 42
        assert pin["auth_url"].startswith("https://app.plex.tv/auth#?")
        assert "code=pin-code" in pin["auth_url"]
        assert client.post("/api/plex/pin/42/check").json() == {"signed_in": True}

        servers = client.get("/api/plex/servers").json()["servers"]
        assert [s["name"] for s in servers] == ["Home Plex", "Friend's Plex"]
        assert client.put("/api/plex/server", json={"server_id": "nope"}).status_code == 400

        client.put("/api/plex/server", json={"server_id": SERVER_ID})
        status = _wait_for_match(client)
        assert status["server_name"] == "Home Plex"
        assert (status["linked_count"], status["release_count"], status["album_count"]) == (2, 4, 4)
        assert status["last_error"] is None

        detail = client.get("/api/collection/1").json()
        assert detail["plex_url"] == (
            f"https://app.plex.tv/desktop/#!/server/{SERVER_ID}/details"
            "?key=%2Flibrary%2Fmetadata%2F1001"
        )
        assert detail["plex_app_url"] == f"plex://libraries/{SERVER_ID}/album/1001"
        assert client.get("/api/collection/3").json()["plex_url"] is None

        # Nothing but GETs ever reach the Plex server, and Plex albums never join the collection
        plex_hosts = ("plex.tv", "clients.plex.tv")
        server_calls = [r for r in fake.requests if r.url.host not in plex_hosts]
        assert server_calls and {r.method for r in server_calls} == {"GET"}
        assert store.count_releases() == 4

        # Public showcase links are opt-in; tokens stay out of every API and export
        covers = tmp_path / "covers"
        payload, _ = build_showcase_payload(store, covers_dir=covers)
        assert all("plex_url" not in item for item in payload["items"])
        assert client.patch("/api/plex", json={"public_links": True}).json()["public_links"]
        payload, _ = build_showcase_payload(store, covers_dir=covers)
        by_id = {item["release_id"]: item for item in payload["items"]}
        assert by_id[2]["plex_url"].endswith("%2Flibrary%2Fmetadata%2F1003")
        assert "plex_url" not in by_id[4]
        dumped = json.dumps(
            [payload, export_backup_json(store), client.get("/api/plex").json(), detail]
        )
        assert ACCOUNT_TOKEN not in dumped and SERVER_TOKEN not in dumped

        status = client.delete("/api/plex").json()
        assert not status["signed_in"]
        assert (status["server_id"], status["linked_count"]) == (None, 0)
        assert client.get("/api/collection/1").json()["plex_url"] is None


def test_matches_tracks_by_title_skipping_headings_and_other_versions():
    rel = _release(
        1, "Harbor Lights", "The Paper Lanterns", ("Breakwater", "Undertow", "Paper Moon")
    )
    plex = [
        {"title": "breakwater", "part_key": "/breakwater"},
        {"title": "Undertow (Live)", "part_key": "/live"},
        {"title": "Undertow", "part_key": "/studio"},
    ]
    assert match_tracks_to_plex(rel, plex) == [
        {"track_index": 1, "part_key": "/breakwater"},
        {"track_index": 2, "part_key": "/studio"},
    ]

    # An exact title wins over an earlier track that is only a close variant of it.
    parts = _release(2, "Long Night", "The Paper Lanterns", ("Long Night (Part 2)", "Long Night"))
    assert match_tracks_to_plex(parts, [{"title": "Long Night", "part_key": "/whole"}]) == [
        {"track_index": 2, "part_key": "/whole"},
    ]


def test_every_medium_in_a_box_set_plays_the_plex_track_its_title_matched():
    box = _release(1, "Harbor Lights", "The Paper Lanterns")
    box["tracklist"] = [
        {"type": "track", "position": pos, "title": title}
        for pos, title in (
            ("CD-1", "Breakwater"),
            ("CD-2", "Undertow"),
            ("LP-A1", "Breakwater"),
            ("LP-A2", "Undertow"),
            ("LP-B1", "Undertow (Live)"),
            ("DVD-1", "Harbor Lights - A Film"),
        )
    ]
    plex = [
        {"title": "Breakwater", "part_key": "/breakwater"},
        {"title": "Undertow", "part_key": "/undertow"},
    ]
    assert match_tracks_to_plex(box, plex) == [
        {"track_index": 0, "part_key": "/breakwater"},
        {"track_index": 1, "part_key": "/undertow"},
        {"track_index": 2, "part_key": "/breakwater"},
        {"track_index": 3, "part_key": "/undertow"},
    ]


def test_owner_streams_full_tracks_from_plex_through_the_server(tmp_path: Path):
    app, store, fake = _plex_app(tmp_path)
    with TestClient(app) as client:
        client.post("/api/plex/pin")
        client.post("/api/plex/pin/42/check")
        client.put("/api/plex/server", json={"server_id": SERVER_ID})
        _wait_for_match(client)

        tracklist = client.get("/api/collection/1").json()["tracklist"]
        assert [t["plex_stream_url"] for t in tracklist] == [
            None,
            "/api/plex/tracks/1/1/stream",
            "/api/plex/tracks/1/2/stream",
            None,
            None,
        ]

        full = client.get("/api/plex/tracks/1/1/stream")
        assert (full.status_code, full.content) == (200, AUDIO)
        assert full.headers["content-type"] == "audio/mpeg"
        assert "x-plex-protocol" not in full.headers
        part = client.get("/api/plex/tracks/1/1/stream", headers={"Range": "bytes=2-5"})
        assert (part.status_code, part.content) == (206, b"2345")
        assert part.headers["content-range"] == "bytes 2-5/10"
        assert client.get("/api/plex/tracks/1/3/stream").status_code == 404
        assert client.get("/api/plex/tracks/3/1/stream").status_code == 404

        # Plain GETs carry the server token; it never reaches the browser or the export
        streams = [r for r in fake.requests if r.url.path == MP3_PART]
        assert [r.method for r in streams] == ["GET", "GET"]
        assert streams[1].headers["Range"] == "bytes=2-5"
        assert SERVER_TOKEN not in json.dumps(dict(full.headers))
        payload, _ = build_showcase_payload(store, covers_dir=tmp_path / "covers")
        assert "plex_stream_url" not in json.dumps(payload)
        assert "/library/parts/" not in json.dumps(payload)

        client.delete("/api/plex")
        assert client.get("/api/plex/tracks/1/1/stream").status_code == 404


def test_simultaneous_track_requests_open_one_at_a_time(tmp_path: Path, monkeypatch):
    # iPad browsers open several range requests at once for every track, and Plex fails
    # some requests that open at the same instant.
    app, store, fake = _plex_app(tmp_path)
    opening = 0
    stall_next = False

    async def plex(request: httpx.Request) -> httpx.Response:
        nonlocal opening, stall_next
        if request.url.path != MP3_PART:
            return fake(request)
        if stall_next:
            stall_next = False
            await asyncio.sleep(30)
        opening += 1
        try:
            await asyncio.sleep(0.01)
            if opening > 1:
                return httpx.Response(503)
            headers = {"Content-Type": "audio/mpeg", "Content-Range": "bytes 0-1/10"}
            return httpx.Response(206, content=AUDIO[:2], headers=headers)
        finally:
            opening -= 1

    async def burst(count: int) -> list[bytes]:
        async def one() -> bytes:
            upstream, http = await plex_service.open_track_stream(1, 1, "bytes=0-1")
            try:
                return await upstream.aread()
            finally:
                await upstream.aclose()
                await http.aclose()

        return await asyncio.wait_for(asyncio.gather(*(one() for _ in range(count))), 5)

    async def bursts() -> tuple[list[bytes], list[bytes]]:
        nonlocal stall_next
        together = await burst(6)
        # A request Plex never answers gives up its turn instead of blocking every other one.
        stall_next = True
        return together, await burst(3)

    monkeypatch.setattr("app.services.plex_service.STREAM_OPEN_TIMEOUT", 0.2)
    with TestClient(app) as client:
        client.post("/api/plex/pin")
        client.post("/api/plex/pin/42/check")
        client.put("/api/plex/server", json={"server_id": SERVER_ID})
        _wait_for_match(client)
        plex_service = app.state.plex_service
        plex_service._transport = httpx.MockTransport(plex)

        together, after_stall = asyncio.run(bursts())
        assert together == [AUDIO[:2]] * 6
        assert after_stall == [AUDIO[:2]] * 3
