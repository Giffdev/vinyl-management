"""Spots a retail barcode in a photo, the usual sign that it shows the back of a release."""

from __future__ import annotations

import io

from PIL import Image, ImageChops, ImageFilter, ImageStat

SCAN_PX = 600
_SOBEL_X = (-1, 0, 1, -2, 0, 2, -1, 0, 1)
_SOBEL_Y = (-1, -2, -1, 0, 0, 0, 1, 2, 1)
# Bars have almost no edges along them, so those count heavily against a spot; that keeps the
# digits, lettering and logos around a barcode from merging into it.
_ALONG_WEIGHT = 3
_EDGE_THRESHOLD = 30
_CELL = 4
# Within a band of bars the edges across them far outweigh those along them, unlike lettering.
_MIN_EDGE_RATIO = 14
# Neighbouring bands through real bars line up with each other.
_MIN_BAND_MATCH = 0.9
_MAX_SHIFT = 2
_MIN_TRANSITIONS = 20
# Bars come in several widths; the strokes of a typeface are far more even.
_MIN_WIDTH_SPREAD = 0.45
# On a whole sleeve, tray card or J-card the barcode is a small block; one filling this much of
# the photo means a close-up of the barcode alone.
_MAX_BOX_WIDTH = 0.4
_MAX_BOX_HEIGHT = 0.3


def find_barcode(data: bytes) -> bool:
    """Whether the photo shows a barcode sized like one on a whole sleeve, upright or sideways."""
    with Image.open(io.BytesIO(data)) as raw:
        raw.draft("L", (SCAN_PX, SCAN_PX))
        gray = raw.convert("L")
    gray.thumbnail((SCAN_PX, SCAN_PX), Image.Resampling.LANCZOS)
    return _has_upright_bars(gray) or _has_upright_bars(gray.transpose(Image.Transpose.ROTATE_90))


def _abs_gradient(im: Image.Image, kernel: tuple[int, ...]) -> Image.Image:
    rising = im.filter(ImageFilter.Kernel((3, 3), kernel, scale=1))
    falling = im.filter(ImageFilter.Kernel((3, 3), tuple(-k for k in kernel), scale=1))
    return ImageChops.lighter(rising, falling)


def _has_upright_bars(gray: Image.Image) -> bool:
    w, h = gray.size
    across = _abs_gradient(gray, _SOBEL_X)
    along = _abs_gradient(gray, _SOBEL_Y)
    weighted = along.point([min(255, v * _ALONG_WEIGHT) for v in range(256)])
    bars = ImageChops.subtract(across, weighted)
    spots = bars.filter(ImageFilter.BoxBlur(max(2, w // 150)))
    mask = spots.point([255 if v >= _EDGE_THRESHOLD else 0 for v in range(256)])
    mask = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
    for x0, y0, x1, y1, cells in _regions(mask.reduce(_CELL)):
        box_w, box_h = (x1 - x0) * _CELL, (y1 - y0) * _CELL
        if not (
            0.04 * w <= box_w <= _MAX_BOX_WIDTH * w and 0.03 * h <= box_h <= _MAX_BOX_HEIGHT * h
        ):
            continue
        if cells < 0.5 * (x1 - x0) * (y1 - y0) or not 0.5 <= box_w / box_h <= 6:
            continue
        left, top = x0 * _CELL, y0 * _CELL
        right, bottom = min(w, left + box_w), min(h, top + box_h)
        third = box_h // 3
        bands = [
            (left, top, right, top + third),
            (left, top + third, right, top + 2 * third),
            (left, top + 2 * third, right, bottom),
        ]
        if _looks_like_bars(gray, across, along, bands):
            return True
        # The blur spreads a spot a few pixels past its outer bars. Around a small barcode that
        # margin of background can outweigh the bars, so look again from the first bar to the last.
        first, last = _bar_span(bars, bands[1])
        if last - first >= 0.04 * w and _looks_like_bars(
            gray, across, along, [(first, t, last, b) for _, t, _, b in bands]
        ):
            return True
    return False


def _looks_like_bars(
    gray: Image.Image,
    across: Image.Image,
    along: Image.Image,
    bands: list[tuple[int, int, int, int]],
) -> bool:
    edge_ratio = max(_mean(across, band) / max(_mean(along, band), 1.0) for band in bands)
    if edge_ratio < _MIN_EDGE_RATIO:
        return False
    top, middle, bottom = (_profile(gray, band) for band in bands)
    match = max(_shifted_correlation(top, middle), _shifted_correlation(middle, bottom))
    return (
        match >= _MIN_BAND_MATCH
        and _transitions(middle) >= _MIN_TRANSITIONS
        and _width_spread(middle) >= _MIN_WIDTH_SPREAD
    )


def _mean(im: Image.Image, box: tuple[int, int, int, int]) -> float:
    return ImageStat.Stat(im.crop(box)).mean[0]


def _profile(gray: Image.Image, box: tuple[int, int, int, int]) -> list[float]:
    """The band's brightness from left to right, averaged over its height."""
    width = box[2] - box[0]
    return list(gray.crop(box).resize((width, 1), Image.Resampling.BOX).tobytes())


def _bar_span(bars: Image.Image, band: tuple[int, int, int, int]) -> tuple[int, int]:
    """The columns from the band's first strong upright edge to its last."""
    strong = [x for x, v in enumerate(_profile(bars, band)) if v >= _EDGE_THRESHOLD]
    if not strong:
        return band[0], band[0]
    return band[0] + strong[0], band[0] + strong[-1] + 1


def _regions(mask: Image.Image) -> list[tuple[int, int, int, int, int]]:
    """Bounding boxes and cell counts of the mask's connected regions."""
    w, h = mask.size
    px = mask.load()
    seen = bytearray(w * h)
    regions = []
    for y in range(h):
        for x in range(w):
            if seen[y * w + x] or px[x, y] < 128:
                continue
            seen[y * w + x] = 1
            stack = [(x, y)]
            cells, x0, y0, x1, y1 = 0, x, y, x, y
            while stack:
                cx, cy = stack.pop()
                cells += 1
                x0, y0, x1, y1 = min(x0, cx), min(y0, cy), max(x1, cx), max(y1, cy)
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and not seen[ny * w + nx] and px[nx, ny] >= 128:
                        seen[ny * w + nx] = 1
                        stack.append((nx, ny))
            regions.append((x0, y0, x1 + 1, y1 + 1, cells))
    return regions


def _correlation(a: list[int], b: list[int]) -> float:
    mean_a, mean_b = sum(a) / len(a), sum(b) / len(b)
    var_a = sum((v - mean_a) ** 2 for v in a)
    var_b = sum((v - mean_b) ** 2 for v in b)
    if var_a <= 0 or var_b <= 0:
        return 0.0
    return sum((x - mean_a) * (y - mean_b) for x, y in zip(a, b)) / (var_a * var_b) ** 0.5


def _shifted_correlation(a: list[int], b: list[int]) -> float:
    """Best correlation with the bands nudged a pixel or two, since photos are rarely square-on."""
    best = -1.0
    for shift in range(-_MAX_SHIFT, _MAX_SHIFT + 1):
        head, tail = (a[shift:], b[: len(b) - shift]) if shift >= 0 else (a[:shift], b[-shift:])
        if len(head) > 8:
            best = max(best, _correlation(head, tail))
    return best


def _transitions(row: list[int]) -> int:
    mean = sum(row) / len(row)
    dark = [v < mean for v in row]
    return sum(1 for a, b in zip(dark, dark[1:]) if a != b)


def _width_spread(row: list[int]) -> float:
    """How much the dark runs along the row vary in width, relative to their average."""
    mean = sum(row) / len(row)
    runs, run = [], 0
    for v in row:
        if v < mean:
            run += 1
        elif run:
            runs.append(run)
            run = 0
    if run:
        runs.append(run)
    if not runs:
        return 0.0
    avg = sum(runs) / len(runs)
    return (sum((r - avg) ** 2 for r in runs) / len(runs)) ** 0.5 / avg
