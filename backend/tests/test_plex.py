from __future__ import annotations

import json
import time
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import VinylStore
from app.main import create_app
from app.services.importer import export_backup_json
from app.services.plex_service import PlexService, match_releases_to_albums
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


def _release(rid: int, title: str, artist: str) -> dict:
    return {
        "instance_id": rid,
        "release_id": rid,
        "folder_id": 1,
        "date_added": "2026-01-01T00:00:00Z",
        "title": title,
        "artists": [artist],
        "formats": [{"name": "Vinyl", "qty": "1", "descriptions": ["LP"]}],
    }


RELEASES = [
    _release(1, "Harbor Lights", "The Paper Lanterns"),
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
        return httpx.Response(404)


def _wait_for_match(client: TestClient) -> dict:
    for _ in range(100):
        status = client.get("/api/plex").json()
        if not status["matching"]:
            return status
        time.sleep(0.05)
    raise AssertionError("Plex matching did not finish")


def test_plex_links_are_read_only_owner_only_and_never_leak_tokens(tmp_path: Path):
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
        assert detail["plex_app_url"] == (
            f"plex://preplay/?metadataKey=%2Flibrary%2Fmetadata%2F1001&server={SERVER_ID}"
        )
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
