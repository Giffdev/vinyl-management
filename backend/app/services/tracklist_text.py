"""Finds a release's tracklist in the text on a photo of its sleeve, read with Tesseract.

The back of a record sleeve or a CD's tray card nearly always lists the tracks, so a photo that
prints most of the titles close together can be taken for the back when no barcode shows. Lyric
sheets print every title too, but with a verse or more between each, and are left alone. When
the tesseract binary isn't installed no photo reads as a tracklist.
"""

import difflib
import io
import logging
import re
import subprocess
import unicodedata
from typing import Any

from PIL import Image, ImageOps

from app.services.side_text import _ocr, _tesseract

logger = logging.getLogger(__name__)

# Shorter titles ("Intro", "Home") turn up in any text.
MIN_TITLE_CHARS = 4
# Titles this long are matched loosely, as OCR misreads a letter or two.
FUZZY_TITLE_CHARS = 8
FUZZY_RATIO = 0.85
MIN_TITLES = 3
MIN_TITLE_SHARE = 0.5
# Tracklists put a duration or a credit between titles; lyric sheets put a verse.
MAX_WORDS_BETWEEN = 60
# Discogs photos are at most 600 px; small print reads far better at twice that.
OCR_PX = 1200


def _words(text: str) -> list[str]:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", ascii_text.lower().replace("&", " and ")).split()


def tracklist_titles(details: dict[str, Any]) -> list[str]:
    """The release's distinct track titles as lowercase words, without bracketed notes.

    Headings and index tracks (no position) are skipped, as is a title track, whose name is
    printed all over the sleeve.
    """
    album = " ".join(_words(str(details.get("title") or "")))
    titles: list[str] = []
    for track in details.get("tracklist") or []:
        if not isinstance(track, dict) or not str(track.get("position") or "").strip():
            continue
        name = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", str(track.get("title") or ""))
        title = " ".join(_words(name))
        if len(title) >= MIN_TITLE_CHARS and title != album and title not in titles:
            titles.append(title)
    return titles


def _matches(title: str, words: list[str]) -> tuple[int, int] | None:
    size = len(title.split())
    for i in range(len(words) - size + 1):
        candidate = " ".join(words[i : i + size])
        if candidate == title or (
            len(title) >= FUZZY_TITLE_CHARS
            and difflib.SequenceMatcher(None, title, candidate).ratio() >= FUZZY_RATIO
        ):
            return i, i + size
    return None


def lists_tracks(text: str, titles: list[str]) -> bool:
    """Whether the text prints most of the titles, close together as a tracklist does."""
    words = _words(text)
    spans = sorted(span for title in titles if (span := _matches(title, words)))
    if len(spans) < MIN_TITLES or len(spans) < MIN_TITLE_SHARE * len(titles):
        return False
    between = spans[-1][1] - spans[0][0] - sum(end - start for start, end in spans)
    return between / (len(spans) - 1) <= MAX_WORDS_BETWEEN


def shows_tracklist(data: bytes, titles: list[str]) -> bool:
    """Whether a photo prints the tracklist; False without titles or without Tesseract."""
    if not titles or _tesseract() is None:
        return False
    with Image.open(io.BytesIO(data)) as im:
        gray = ImageOps.autocontrast(im.convert("L"))
    scale = OCR_PX / max(gray.size)
    gray = gray.resize(
        (round(gray.width * scale), round(gray.height * scale)), Image.Resampling.LANCZOS
    )
    try:
        text = _ocr(gray)
    except (OSError, subprocess.SubprocessError) as exc:
        logger.info("Tracklist OCR failed: %s", exc)
        return False
    return lists_tracks(text, titles)
