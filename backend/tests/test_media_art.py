from __future__ import annotations

import io
import random
from pathlib import Path

import httpx
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.config import Settings
from app.db import VinylStore
from app.main import create_app
from app.services.media_art import MediaArtService, find_disc
from app.services.showcase_exporter import ShowcaseExporter, build_showcase_payload


def _jpeg(im: Image.Image) -> bytes:
    out = io.BytesIO()
    im.save(out, "JPEG", quality=92)
    return out.getvalue()


def _record(label: bool, size: int = 300) -> bytes:
    """A black record filling the photo; with a red label at its centre or as a label close-up."""
    im = Image.new("RGB", (size, size), "#d8d4cc")
    draw = ImageDraw.Draw(im)
    c = size / 2

    def disc(r: float, fill: str) -> None:
        draw.ellipse((c - size * r, c - size * r, c + size * r, c + size * r), fill)

    disc(0.48, "#111111")
    if label:
        disc(0.17, "#c0392b")
    else:
        disc(0.48, "#c0392b")
        draw.ellipse((c - 6, c - 6, c + 6, c + 6), "#d8d4cc")
    return _jpeg(im)


def _cover() -> bytes:
    im = Image.new("RGB", (300, 300), "#24476b")
    draw = ImageDraw.Draw(im)
    draw.rectangle((30, 40, 270, 120), "#f0e6d2")
    draw.text((50, 200), "BACK COVER", fill="#ffffff")
    return _jpeg(im)


def _busy_page() -> bytes:
    rng = random.Random(7)
    im = Image.new("RGB", (300, 300), "white")
    draw = ImageDraw.Draw(im)
    for _ in range(500):
        x, y = rng.randrange(300), rng.randrange(300)
        draw.rectangle((x, y, x + rng.randrange(4, 20), y + 3), "black")
    return _jpeg(im)


def test_find_disc_tells_records_labels_and_other_photos_apart():
    whole = find_disc(_record(label=True))
    assert whole is not None and whole.label is not None
    assert abs(whole.face[2] - 0.48) < 0.03
    assert abs(whole.label[2] - 0.17) < 0.03

    close_up = find_disc(_record(label=False))
    assert close_up is not None and close_up.label is None

    assert find_disc(_cover()) is None
    assert find_disc(_busy_page()) is None


class _Gallery:
    is_configured = True

    def __init__(self, images: dict[int, list[dict]]) -> None:
        self.images = images
        self.calls: list[int] = []

    async def get_release(self, release_id: int) -> dict:
        self.calls.append(release_id)
        return {"images": self.images[release_id]}


def _photo(name: str, w: int = 600, h: int = 600, kind: str = "secondary") -> dict:
    url = f"https://i.discogs.com/{name}.jpg"
    return {"type": kind, "uri": url, "uri150": url, "width": w, "height": h}


def _transport(files: dict[str, bytes], hits: list[str]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        hits.append(str(request.url))
        name = str(request.url).rsplit("/", 1)[-1].removesuffix(".jpg")
        return httpx.Response(200, content=files[name])

    return httpx.MockTransport(handler)


def _store_with(tmp_path: Path, releases: dict[int, str]) -> VinylStore:
    store = VinylStore(tmp_path / "vinyl.db")
    for n, (rid, fmt) in enumerate(releases.items(), 1):
        descriptions = ["LP"] if fmt == "Vinyl" else []
        store.upsert_release(
            {
                "instance_id": n,
                "release_id": rid,
                "folder_id": 1,
                "title": f"Release {rid}",
                "artists": ["Artist"],
                "genres": [],
                "styles": [],
                "labels": [],
                "formats": [{"name": fmt, "qty": "1", "descriptions": descriptions}],
                "synced_at": "2026-11-01T00:00:00Z",
            }
        )
    return store


async def test_media_art_service_caches_labels_discs_and_shells(tmp_path: Path):
    store = _store_with(tmp_path, {1: "Vinyl", 2: "CD", 3: "Cassette", 4: "Vinyl"})
    gallery = _Gallery(
        {
            1: [
                _photo("front", kind="primary"),
                _photo("back"),
                _photo("record-a"),
                _photo("side-a"),
                _photo("side-b"),
                _photo("insert", 900, 300),
            ],
            2: [_photo("cd-front", kind="primary"), _photo("broken"), _photo("cd-disc")],
            3: [_photo("tape-front", 380, 600, "primary"), _photo("tape-shell", 600, 380)],
            4: [_photo("sticker")],
        }
    )
    files = {
        "back": _cover(),
        "record-a": _record(label=True),
        "side-a": _record(label=False),
        "side-b": _record(label=False),
        "broken": b"not an image",
        "cd-disc": _record(label=False),
        "tape-shell": _jpeg(Image.new("RGB", (600, 380), "#333333")),
        "sticker": _record(label=False),
    }
    hits: list[str] = []
    changed: list[bool] = []

    async def no_sleep(_s: float) -> None:
        return None

    async with httpx.AsyncClient(transport=_transport(files, hits)) as client:
        service = MediaArtService(
            store,
            gallery,
            media_dir=tmp_path / "covers" / "media",
            http_client=client,
            on_art_changed=lambda: changed.append(True),
            sleep_fn=no_sleep,
        )
        assert await service.backfill() == 3
        art = store.get_media_art(1)["art"]
        # Label close-ups win over a label cut out of a whole-record photo.
        assert art["labels"] == ["rel_1_face_2.jpg", "rel_1_face_3.jpg"]
        assert art["discs"] == ["rel_1_face_1.jpg", "rel_1_face_2.jpg", "rel_1_face_3.jpg"]
        assert not (tmp_path / "covers" / "media" / "rel_1_label_1.jpg").exists()
        assert store.get_media_art(2)["art"] == {
            "labels": [],
            "discs": ["rel_2_face_1.jpg"],
            "shells": [],
        }
        assert store.get_media_art(3)["art"]["shells"] == ["rel_3_shell_0.jpg"]
        # A lone round photo on a vinyl release is as likely a hype sticker as a label.
        assert store.get_media_art(4)["art"] == {"labels": [], "discs": [], "shells": []}
        assert not list((tmp_path / "covers" / "media").glob("rel_4_*"))
        assert not any("insert" in url or "front" in url for url in hits)
        assert changed == [True]
        with Image.open(tmp_path / "covers" / "media" / "rel_1_face_3.jpg") as crop:
            assert abs(crop.width - crop.height) <= 1

        # Unchanged galleries are not downloaded again.
        hits.clear()
        assert await service.refresh(store.get_release_by_id(1)) is False
        assert hits == []
        assert service.file_path(1, "rel_1_face_3.jpg") is not None
        assert service.file_path(2, "rel_1_face_3.jpg") is None
        assert service.file_path(1, "../vinyl.db") is None


def test_release_detail_and_showcase_export_media_art(tmp_path: Path):
    store = _store_with(tmp_path, {9001: "Vinyl"})
    media_dir = tmp_path / "covers" / "media"
    media_dir.mkdir(parents=True)
    (media_dir / "rel_9001_face_2.jpg").write_bytes(_record(label=False))
    store.upsert_media_art(
        9001,
        source_key="k",
        art={"labels": ["rel_9001_face_2.jpg", "rel_9001_face_9.jpg"], "discs": [], "shells": []},
    )
    settings = Settings(
        data_dir=tmp_path,
        db_path=tmp_path / "vinyl.db",
        static_dir=tmp_path / "nonexistent",
        discogs_token="",
        discogs_username="",
        discogs_env_file=None,
        legacy_vinyl_dir=None,
        enable_scheduler=False,
    )
    client = TestClient(create_app(settings=settings, store=store))
    labels = client.get("/api/collection/9001").json()["media_art"]["labels"]
    assert len(labels) == 1
    assert labels[0].startswith("/api/covers/9001/media-art/rel_9001_face_2.jpg?v=")
    image = client.get(labels[0])
    assert image.status_code == 200 and image.headers["content-type"] == "image/jpeg"
    assert client.get("/api/covers/9001/media-art/rel_9001_face_9.jpg").status_code == 404

    payload, _covers = build_showcase_payload(store, covers_dir=tmp_path / "covers")
    item = payload["items"][0]
    assert item["media_art"]["labels"][0].startswith("./covers/media/rel_9001_face_2.jpg?v=")
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<html></html>", "utf-8")
    export_dir = tmp_path / "export"
    ShowcaseExporter(
        store, covers_dir=tmp_path / "covers", dist_dir=dist_dir, export_dir=export_dir
    ).export_now()
    assert (export_dir / "covers" / "media" / "rel_9001_face_2.jpg").is_file()
    assert not list((export_dir / "covers" / "thumbs").glob("rel_9001_face*"))
