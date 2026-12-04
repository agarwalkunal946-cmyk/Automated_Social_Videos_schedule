"""Burned-in captions that work with any FFmpeg build.

Many FFmpeg builds (including Homebrew's) ship without libass, so the `subtitles`
filter is missing. Instead, each caption is drawn to a transparent PNG with Pillow
and placed with FFmpeg's standard `overlay` filter at the right moment.
"""
from __future__ import annotations

import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

LATIN_FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
DEVANAGARI_FONTS = [
    "/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc",
    "/System/Library/Fonts/Kohinoor.ttc",
    "C:/Windows/Fonts/NirmalaB.ttf",
    "C:/Windows/Fonts/Nirmala.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
]
COLORS = {"white": (255, 255, 255, 255), "yellow": (255, 226, 0, 255), "black": (0, 0, 0, 255)}
SIZE_SCALE = {"small": 0.042, "medium": 0.055, "large": 0.07}
MAX_WORDS = 7


@lru_cache(maxsize=32)
def _font(size: int, devanagari: bool) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in (DEVANAGARI_FONTS if devanagari else []) + LATIN_FONTS:
        if Path(path).is_file():
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def caption_chunks(transcript: list[dict[str, Any]], start: float, end: float) -> list[tuple[float, float, str]]:
    """Short caption chunks (a few words each) timed relative to the clip start."""
    chunks: list[tuple[float, float, str]] = []
    for segment in transcript:
        seg_start, seg_end = float(segment["start"]), float(segment["end"])
        words = str(segment.get("text", "")).replace("\n", " ").split()
        if not words or seg_end <= start or seg_start >= end:
            continue
        groups = math.ceil(len(words) / MAX_WORDS)
        size = math.ceil(len(words) / groups)
        parts = [words[i : i + size] for i in range(0, len(words), size)]
        total_chars = sum(len(" ".join(part)) for part in parts) or 1
        cursor = seg_start
        for part in parts:
            text = " ".join(part)
            share = (seg_end - seg_start) * len(text) / total_chars
            a, b = max(cursor, start), min(cursor + share, end)
            cursor += share
            if b - a >= 0.12:
                chunks.append((round(a - start, 3), round(b - start, 3), text))
    return chunks


def _wrap(draw: ImageDraw.ImageDraw, text: str, font: Any, max_width: float) -> list[str]:
    lines: list[str] = []
    current = ""
    for word in text.split():
        trial = f"{current} {word}".strip()
        if current and draw.textlength(trial, font=font) > max_width:
            lines.append(current)
            current = word
        else:
            current = trial
    if current:
        lines.append(current)
    return lines


def render_caption(text: str, path: Path, canvas_width: int, font_size: int, color: str, outline: str) -> int:
    """Draws one caption as a full-width transparent PNG; returns its height."""
    font = _font(font_size, bool(re.search(r"[\u0900-\u097F]", text)))
    stroke = max(2, round(font_size * 0.09))
    probe = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    lines = _wrap(probe, text, font, canvas_width * 0.84)
    ascent, descent = font.getmetrics() if hasattr(font, "getmetrics") else (font_size, round(font_size * 0.25))
    line_height = ascent + descent
    gap = round(font_size * 0.12)
    pad = stroke + 6
    height = len(lines) * line_height + (len(lines) - 1) * gap + pad * 2
    image = Image.new("RGBA", (canvas_width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    fill, edge = COLORS.get(color, COLORS["white"]), COLORS.get(outline, COLORS["black"])
    y = pad
    for line in lines:
        x = (canvas_width - draw.textlength(line, font=font)) / 2
        draw.text((x, y + stroke * 0.8), line, font=font, fill=(0, 0, 0, 110), stroke_width=stroke, stroke_fill=(0, 0, 0, 110))
        draw.text((x, y), line, font=font, fill=fill, stroke_width=stroke, stroke_fill=edge)
        y += line_height + gap
    image.save(path)
    return height


def build_overlays(
    transcript: list[dict[str, Any]], start: float, end: float, width: int, height: int, settings: dict[str, Any], folder: Path,
) -> list[tuple[Path, float, float, int]]:
    """PNG files plus (start, end, y) for each caption, ready for FFmpeg overlay."""
    font_size = max(22, round(min(width, height) * SIZE_SCALE.get(settings.get("subtitle_size", "medium"), 0.055)))
    margin = round(height * (0.16 if height > width else 0.08))
    overlays = []
    for index, (a, b, text) in enumerate(caption_chunks(transcript, start, end)):
        path = folder / f"caption-{index:03}.png"
        caption_height = render_caption(text, path, width, font_size, settings.get("subtitle_color", "white"), settings.get("subtitle_outline", "black"))
        position = settings.get("subtitle_position", "bottom")
        if position == "top":
            y = round(margin * 0.8)
        elif position == "center":
            y = round((height - caption_height) / 2)
        else:
            y = height - caption_height - margin
        overlays.append((path, a, b, y))
    return overlays
