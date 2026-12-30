import asyncio
import io
import shutil
from pathlib import Path

import pytest
from PIL import Image, ImageDraw, ImageFont

from app.db import VinylStore
from app.services import media_art, side_text
from app.services.media_art import (
    DETECTOR_VERSION,
    LLM_VERSION,
    MediaArtService,
    _from_older_detector,
)
from app.services.side_text import order_by_side, read_side, side_indexes


def test_side_indexes_reads_letters_numbers_and_disc_prefixes():
    assert side_indexes("Fleet Foxes\nSIDE B\n33 RPM", 4) == {1}
    assert side_indexes("SIDEA", 2) == {0}
    assert side_indexes("A-SIDE", 2) == {0}
    assert side_indexes("side two", 2) == {1}
    assert side_indexes("DISC TWO SIDE ONE  33 1/3 RPM", 6) == {2}
    assert side_indexes("Disc Three Side Two", 6) == {5}
    # Tesseract reads B as 8; only a four-record set has an eighth side.
    assert side_indexes("Side 8", 4) == {1}
    assert side_indexes("Side 8", 8) == {7}
    # A tracklist naming both sides doesn't say which side the label is.
    assert side_indexes("side one\n1. Song\nside two\n2. Song", 2) == {0, 1}
    assert side_indexes("LVR01344 33 RPM STEREO", 2) == set()


def test_side_markers_stay_on_one_line_even_when_the_disc_is_on_another():
    assert side_indexes("Disc Two\nSide (B)", 4) == {3}
    assert side_indexes("F\nSIDE 4", 6) == {3}
    assert side_indexes("Side\nB)", 4) == set()


def test_order_by_side_places_read_labels_and_fills_the_rest_in_gallery_order():
    # Fleet Foxes: the "SIDE B" label came first in the gallery.
    assert order_by_side(["b", "x"], [1, None], 4) == ["x", "b", "", ""]
    # A second photo of side A no longer fills side B.
    assert order_by_side(["a", "a2", "b"], [None, None, 1], 2) == ["a", "b"]
    assert order_by_side(["a", "a2"], [0, 0], 2) == ["a", ""]
    # A missing side E photo no longer pushes side F's label into E.
    assert order_by_side(list("abcdf"), [0, None, None, 3, 5], 6) == [
        "a",
        "b",
        "c",
        "d",
        "",
        "f",
    ]
    assert order_by_side(["a", "b", "c"], [None, None, None], 2) == ["a", "b", "c"]
    assert order_by_side(["a", "b"], [1, 0], 0) == ["a", "b"]


def _label(text: str, angle: int) -> bytes:
    im = Image.new("RGB", (640, 640), "#20201e")
    draw = ImageDraw.Draw(im)
    draw.ellipse((20, 20, 620, 620), "#efe9dc")
    draw.ellipse((300, 300, 340, 340), "#20201e")
    font = ImageFont.load_default(size=44)
    draw.text((320, 200), "The Band", fill="#202020", font=font, anchor="mm")
    draw.text((320, 430), text, fill="#202020", font=font, anchor="mm")
    buf = io.BytesIO()
    im.rotate(angle, fillcolor="#20201e").save(buf, format="JPEG", quality=90)
    return buf.getvalue()


@pytest.mark.skipif(shutil.which("tesseract") is None, reason="tesseract isn't installed")
def test_read_side_finds_side_text_on_upright_and_sideways_labels():
    assert read_side(_label("SIDE B", 0), 2) == 1
    assert read_side(_label("SIDE A", 90), 2) == 0
    assert read_side(_label("SIDE D", 0), 2) is None
    assert read_side(_label("33 RPM", 0), 2) is None


def test_read_side_without_tesseract_reads_nothing(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(side_text, "_tesseract", lambda: None)
    assert read_side(_label("SIDE B", 0), 2) is None


def test_detected_labels_follow_their_side_text(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    media = tmp_path / "media"
    media.mkdir()
    for name in ("rel_1_face_0_aaaaaaaa.jpg", "rel_1_face_1_aaaaaaaa.jpg"):
        (media / name).write_bytes(name.encode())
    reads = {b"rel_1_face_0_aaaaaaaa.jpg": 1, b"rel_1_face_1_aaaaaaaa.jpg": None}
    monkeypatch.setattr(media_art, "read_side", lambda data, sides: reads[data])
    service = MediaArtService(
        VinylStore(tmp_path / "vinyl.db"),
        None,
        media_dir=media,  # type: ignore[arg-type]
    )
    labels = ["rel_1_face_0_aaaaaaaa.jpg", "rel_1_face_1_aaaaaaaa.jpg"]
    assert asyncio.run(service._order_labels_by_side(labels, 2)) == [
        "rel_1_face_1_aaaaaaaa.jpg",
        "rel_1_face_0_aaaaaaaa.jpg",
    ]


def test_detector_bump_rescans_local_results_but_keeps_ai_and_hand_edited_ones():
    h = "ab" * 32
    assert _from_older_detector(f"5:{h}")
    assert not _from_older_detector(f"{DETECTOR_VERSION}:{h}")
    assert not _from_older_detector(f"{LLM_VERSION}:llm:google/gemini-3.5-flash-lite:{h}")
    assert not _from_older_detector(f"4:{h}:manual:0123abcd")
    assert not _from_older_detector("")
