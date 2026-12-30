"""Reads the side printed on a record label ("SIDE B", "Disc Two Side One") with Tesseract.

Discogs galleries don't always list label photos in side order, so the label crops are put in
the side their text names. Labels without readable side text keep their gallery order. When the
tesseract binary isn't installed every label reads as unknown and nothing is reordered.
"""

import io
import logging
import os
import re
import shutil
import subprocess
from functools import cache

from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

OCR_TIMEOUT = 30
# Most label photos are upright; the other angles catch labels shot sideways or upside down.
_ANGLES = (0, 90, 270, 180)
_WORDS = {"ONE": 1, "TWO": 2, "THREE": 3, "FOUR": 4, "FIVE": 5, "SIX": 6}
_TOKEN = r"([A-H]|[1-8]|ONE|TWO|THREE|FOUR|FIVE|SIX)"
_SIDE_PATTERNS = (
    re.compile(r"\bSIDE[ \t]*[:.\-]?[ \t]*" + _TOKEN + r"\b"),
    re.compile(r"\bSIDE[ \t]*\([ \t]*" + _TOKEN + r"[ \t]*\)"),
    re.compile(r"\b([A-H]|ONE|TWO)[ \t]*-?[ \t]*SIDE\b"),
)
_DISC_PATTERN = re.compile(
    r"\b(?:DISC|DISK|LP|RECORD)\s*[:.#\-]?\s*(ONE|TWO|THREE|FOUR|FIVE|SIX|[1-6])\b"
)


@cache
def _tesseract() -> str | None:
    return shutil.which("tesseract")


def _number(token: str) -> int:
    return _WORDS.get(token) or int(token)


def side_indexes(text: str, sides: int) -> set[int]:
    """Zero-based sides (A=0, B=1, ...) named in OCR text from one label."""
    upper = text.upper()
    discs = {m.group(1) for m in _DISC_PATTERN.finditer(upper)}
    # Drop "DISC TWO" so its number isn't read as a "TWO SIDE" marker.
    upper = _DISC_PATTERN.sub(" ", upper)
    found: set[int] = set()
    for pattern in _SIDE_PATTERNS:
        for match in pattern.finditer(upper):
            token = match.group(1)
            if len(token) == 1 and token.isalpha():
                index = ord(token) - ord("A")
            else:
                n = _number(token)
                # Tesseract often reads a B as 8; only box sets have an eighth side.
                index = 1 if n == 8 and sides < 8 else n - 1
            # "Disc Two Side A" restarts the side count on each disc.
            if len(discs) == 1 and index < 2:
                index += 2 * (_number(next(iter(discs))) - 1)
            found.add(index)
    return found


def _ocr(image: Image.Image) -> str:
    tesseract = _tesseract()
    if tesseract is None:
        return ""
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    result = subprocess.run(
        [tesseract, "stdin", "stdout", "--psm", "11", "-l", "eng"],
        input=buf.getvalue(),
        capture_output=True,
        timeout=OCR_TIMEOUT,
        check=False,
        env={**os.environ, "OMP_THREAD_LIMIT": "1"},
    )
    return result.stdout.decode("utf-8", "replace")


def read_side(data: bytes, sides: int) -> int | None:
    """The side a label photo names, or None when it names none, several, or one past `sides`."""
    if _tesseract() is None or sides <= 0:
        return None
    with Image.open(io.BytesIO(data)) as im:
        gray = ImageOps.autocontrast(im.convert("L"))
    for angle in _ANGLES:
        try:
            text = _ocr(gray.rotate(angle, expand=True, fillcolor=255))
        except (OSError, subprocess.SubprocessError) as exc:
            logger.info("Side text OCR failed: %s", exc)
            return None
        found = side_indexes(text, sides)
        if found:
            # A label listing several sides (a tracklist or an insert) doesn't name its own.
            index = found.pop() if len(found) == 1 else None
            return index if index is not None and index < sides else None
    return None


def order_by_side(names: list[str], reads: list[int | None], sides: int) -> list[str]:
    """Puts labels in the slot their text names and fills the rest in gallery order.

    A second label reading the same side is a duplicate photo of it and is dropped, leaving
    that side blank rather than showing the wrong label. Returns `names` unchanged when no
    label could be read.
    """
    if sides <= 0 or all(r is None for r in reads):
        return names
    slots = [""] * sides
    for name, read in zip(names, reads):
        if read is not None and not slots[read]:
            slots[read] = name
    unread = iter(name for name, read in zip(names, reads) if read is None)
    for i, name in enumerate(slots):
        if not name:
            slots[i] = next(unread, "")
    return slots
