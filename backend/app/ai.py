"""Free clip planner: no paid API and no API key.

1. Built-in rules read the prompt for video settings and score every stretch of the
   transcript to find complete, well-bounded moments with valid timestamps.
2. If a local Ollama model is running, it picks the best of those moments and writes
   the titles and platform captions. If Ollama is off or fails, the built-in editor
   finishes the job on its own, so editing always works.
"""
from __future__ import annotations

import json
import os
import re
from collections import Counter
from typing import Any

import httpx

DEFAULT_SETTINGS: dict[str, Any] = {
    "aspect_ratio": "9:16",
    "background": "blurred",
    "subtitles": True,
    "subtitle_color": "white",
    "subtitle_outline": "black",
    "subtitle_position": "bottom",
    "subtitle_size": "medium",
}

STOPWORDS = set(
    """a an the and or but if then so to of in on at for from by with about as is are was were be been being it its
    this that these those i im i'm me my we our you your youre he she they them his her their what which who whom when
    where why how all any both each few more most other some such no nor not only own same than too very can will just
    dont don't should now also into over under again further once here there do does did doing have has had having up
    down out off would could get got going gonna want really yeah yes okay ok um uh like know mean think thing things
    lot well right said say says one two three four five six make made clip clips video videos moment moments find pick
    keep start starts long short seconds second sec secs minute minutes add use using best strongest top each every
    subtitle subtitles caption captions format vertical square horizontal frame background blurred blur crop fit
    yellow white black bottom center centre middle canvas visible enough distinct strong if everyone everybody welcome
    back today show hello thanks thank watching watch guys myself yourself take let lets let's come came went go gets
    something anything everything someone always never very much many even still back honestly basically literally""".split()
)

WORD_NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5}

INTENT_CUES = {
    "funny": ["laugh", "laughing", "haha", "funny", "joke", "hilarious", "crazy", "weird", "ridiculous", "insane", "lol", "laughter"],
    "tips": ["tip", "tips", "should", "need to", "how to", "step", "first", "important", "remember", "mistake", "avoid", "best way", "key", "lesson", "learned", "advice", "secret", "never", "always"],
    "emotional": ["dream", "believe", "give up", "family", "love", "fear", "hope", "proud", "change", "life", "grateful", "hard", "struggle", "heart", "cried", "mother", "father"],
    "insight": ["think", "believe", "realized", "learned", "because", "reason", "truth", "important", "matters", "meaning", "actually", "understand"],
    "hook": ["never", "always", "secret", "truth", "mistake", "biggest", "worst", "why", "how", "nobody", "everyone", "actually", "changed", "realized", "problem", "money", "crazy", "shocking", "love", "hate", "honestly", "imagine"],
}

UNSUPPORTED = [
    (r"\b(music|song|soundtrack|bgm|background score)\b", "Adding music isn't supported yet; clips keep the original audio."),
    (r"\btransitions?\b", "Transitions aren't supported yet; each clip is one continuous cut."),
    (r"\b(zoom|ken burns|pan)\b", "Zoom and pan effects aren't supported yet."),
    (r"\b(emoji|emojis|stickers?|gif)\b", "Emojis and stickers on the video aren't supported yet."),
    (r"\b(b-?roll|stock footage|generated footage)\b", "Adding new footage isn't supported."),
    (r"\b(voice ?over|narration|dub|dubbing)\b", "Voice-over and dubbing aren't supported."),
    (r"\b(logo|watermark)\b", "Logos and watermarks aren't supported yet."),
    (r"\b(slow ?motion|speed up|fast forward)\b", "Speed changes aren't supported yet."),
    (r"\btranslat", "Translation isn't supported; subtitles use the spoken language."),
]


# ---------------------------------------------------------------- prompt rules

def _sentences(text: str) -> list[str]:
    return [part.strip() for part in re.split(r"(?<=[.!?\n])\s+", text) if part.strip()]


def parse_settings(prompt: str) -> tuple[dict[str, Any], list[str]]:
    """Read clear video settings from the prompt (English plus common Hinglish words)."""
    p = prompt.lower()
    settings = dict(DEFAULT_SETTINGS)

    ratio = re.search(r"\b(9\s*[:x/]\s*16|16\s*[:x/]\s*9|1\s*[:x/]\s*1)\b", p)
    if ratio:
        digits = re.sub(r"\D", "", ratio.group(1))
        settings["aspect_ratio"] = {"916": "9:16", "169": "16:9", "11": "1:1"}[digits]
    elif re.search(r"\bsquare\b", p):
        settings["aspect_ratio"] = "1:1"
    elif re.search(r"\b(horizontal|landscape|widescreen)\b", p):
        settings["aspect_ratio"] = "16:9"
    elif re.search(r"\b(vertical|portrait|reels?|tiktok|youtube shorts|shorts)\b", p):
        settings["aspect_ratio"] = "9:16"

    if re.search(r"\bblur", p):
        settings["background"] = "blurred"
    elif re.search(r"\bcrop|fill the (whole |entire )?(frame|screen|canvas)", p):
        settings["background"] = "crop"
    elif re.search(r"black bars|letterbox|\bfit\b|\bpad", p):
        settings["background"] = "fit"

    caption_words = r"(subtitles?|captions?|text|words)"
    if re.search(rf"\b(no|without|remove|skip|hide|don'?t add|do not add|bina)\s+(any\s+)?{caption_words}", p) or re.search(rf"{caption_words}\s+(off|nahi|mat)\b", p):
        settings["subtitles"] = False
    colors = {"yellow": "yellow", "peel": "yellow", "white": "white", "safed": "white", "black": "black", "kaal": "black", "kale": "black"}
    for sentence in _sentences(p):
        if not re.search(r"subtitle|caption|text|words", sentence):
            continue
        for word, color in colors.items():
            if re.search(rf"\b{word}", sentence):
                settings["subtitle_color"] = color
                break
        position = re.search(r"\b(top|upar|center|centre|middle|beech|bottom|neeche|niche)\b", sentence)
        if position:
            settings["subtitle_position"] = {"top": "top", "upar": "top", "bottom": "bottom", "neeche": "bottom", "niche": "bottom"}.get(position.group(1), "center")
        if re.search(r"\b(big|bigger|large|larger|huge|bade|bada)\b", sentence):
            settings["subtitle_size"] = "large"
        elif re.search(r"\b(small|smaller|tiny|chhote|chota)\b", sentence):
            settings["subtitle_size"] = "small"
        if re.search(r"white (outline|border|stroke)", sentence):
            settings["subtitle_outline"] = "white"
    if settings["subtitle_color"] == "black" and settings["subtitle_outline"] == "black":
        settings["subtitle_outline"] = "white"

    warnings = [message for pattern, message in UNSUPPORTED if re.search(pattern, p)]
    return settings, warnings


def parse_count(prompt: str, fallback: int) -> int:
    p = prompt.lower()
    match = re.search(r"\b(\d|one|two|three|four|five|six|teen|chaar|char|paanch|panch)\s+(?:\w+\s+){0,3}?(clips?|shorts?|reels?|videos?|moments?|highlights?|parts?)\b", p)
    if not match:
        return fallback
    value = match.group(1)
    return int(value) if value.isdigit() else WORD_NUMBERS.get(value, fallback)


def parse_duration(prompt: str) -> tuple[float, float, float]:
    """Returns (min, max, target) clip length in seconds."""
    p = prompt.lower()
    unit = r"(s|sec|secs|seconds?|min|mins|minutes?)\b"

    def seconds(value: str, unit_text: str) -> float:
        return float(value) * (60 if unit_text.startswith("m") else 1)

    span = re.search(rf"(\d+(?:\.\d+)?)\s*(?:-|to|and)\s*(\d+(?:\.\d+)?)\s*{unit}", p)
    if span:
        low, high = sorted((seconds(span.group(1), span.group(3)), seconds(span.group(2), span.group(3))))
        return max(3.0, low), high, (low + high) / 2
    cap = re.search(rf"(under|below|less than|max(?:imum)?|up ?to|within|at most|no longer than)\s*(\d+(?:\.\d+)?)\s*{unit}", p)
    floor = re.search(rf"(at least|minimum|min|over|more than|longer than)\s*(\d+(?:\.\d+)?)\s*{unit}", p)
    if cap or floor:
        high = seconds(cap.group(2), cap.group(3)) if cap else 60.0
        low = seconds(floor.group(2), floor.group(3)) if floor else min(15.0, high * 0.5)
        low = min(low, high * 0.9)
        return max(3.0, low), high, low + (high - low) * 0.6
    exact = re.search(rf"(\d+(?:\.\d+)?)\s*{unit}", p)
    if exact:
        target = seconds(exact.group(1), exact.group(2))
        return max(3.0, target * 0.75), target * 1.25, target
    return 20.0, 45.0, 32.0


def detect_intent(prompt: str) -> str:
    p = prompt.lower()
    if re.search(r"funn|laugh|humou?r|comedy|joke|mazedaar|hasi", p):
        return "funny"
    if re.search(r"\btips?\b|takeaway|lesson|advice|how to|learn|practical|seekh", p):
        return "tips"
    if re.search(r"motivat|inspir|emotional|uplift|josh", p):
        return "emotional"
    if re.search(r"podcast|insight|interview|answer|opinion|deep", p):
        return "insight"
    return "hook"


# ---------------------------------------------------------------- transcript scoring

def _words(text: str) -> list[str]:
    return re.findall(r"[a-zA-Zऀ-ॿ']+", text.lower())


def _stem(word: str) -> str:
    """Tiny English stemmer so "founder" matches "founders" and "hiring" matches "hire"."""
    if len(word) > 5 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 5 and word.endswith("ing"):
        return word[:-3]
    if len(word) > 4 and word.endswith("ed"):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


# Greetings, sign-offs and breaks rarely make good clips.
FILLER = re.compile(r"\b(welcome back|hi everyone|hey guys|hello everyone|thanks for watching|thank you for watching|subscribe|like and share|take a (quick )?break|we'?re back|see you next)\b")


def prompt_keywords(prompt: str) -> set[str]:
    # The Studio adds instruction lines; only the creator's own words carry topic keywords.
    first_lines = [line for line in prompt.splitlines() if not re.match(r"(make \d|use a|keep the full|crop the|fit the|do not add|add (white|yellow))", line.strip().lower())]
    return {_stem(word.strip("'")) for word in _words(" ".join(first_lines)) if len(word) > 2 and word not in STOPWORDS}


def _ends_sentence(text: str) -> bool:
    return bool(re.search(r"[.!?…।]['\"”]?$", text.strip()))


def _score(text: str, duration: float, keywords: set[str], cues: list[str], target: float, clean_start: bool, clean_end: bool) -> tuple[float, list[str]]:
    words = [_stem(word) for word in _words(text)]
    lowered = text.lower()
    matched = sorted(set(words) & keywords)
    cue_hits = sum(1 for cue in cues if re.search(rf"\b{re.escape(cue)}\b", lowered))
    density = len(words) / max(duration, 1.0)
    score = len(matched) * 3.0 + min(sum(1 for word in words if word in keywords), 8) * 0.5
    score += min(cue_hits, 6) * 1.1 + min(density, 3.5) * 0.8
    score += 0.8 if "?" in text else 0.0
    score += 0.6 if "!" in text else 0.0
    score += 1.5 if clean_start else -1.0
    score += 1.0 if clean_end else -0.5
    if re.match(r"\s*(and|but|so|because|or|um|uh|which|that)\b", lowered):
        score -= 1.5
    score -= 2.5 * len(FILLER.findall(lowered))
    score -= abs(duration - target) / max(target, 1.0) * 2.0
    return score, matched


def build_candidates(transcript: list[dict[str, Any]], video_duration: float, prompt: str, min_d: float, max_d: float, target: float) -> list[dict[str, Any]]:
    keywords = prompt_keywords(prompt)
    cues = INTENT_CUES[detect_intent(prompt)]
    segments = [segment for segment in transcript if str(segment.get("text", "")).strip()]
    candidates: list[dict[str, Any]] = []
    for i, first in enumerate(segments):
        previous = segments[i - 1] if i else None
        clean_start = previous is None or _ends_sentence(previous["text"]) or float(first["start"]) - float(previous["end"]) > 0.8
        start = float(first["start"])
        texts: list[str] = []
        for j in range(i, len(segments)):
            segment = segments[j]
            end = min(float(segment["end"]), video_duration)
            texts.append(str(segment["text"]).strip())
            duration = end - start
            if duration > max_d * 1.1:
                break
            if duration < min_d:
                continue
            following = segments[j + 1] if j + 1 < len(segments) else None
            clean_end = following is None or _ends_sentence(segment["text"]) or float(following["start"]) - end > 0.8
            text = " ".join(texts)
            score, matched = _score(text, duration, keywords, cues, target, clean_start, clean_end)
            candidates.append({"start": start, "end": end, "text": text, "score": score, "matched": matched, "clean_end": clean_end})
    return sorted(candidates, key=lambda item: item["score"], reverse=True)


def pick_distinct(candidates: list[dict[str, Any]], count: int, taken: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    chosen = list(taken or [])
    picked: list[dict[str, Any]] = []
    for candidate in candidates:
        if len(picked) >= count:
            break
        if any(candidate["start"] < other["end"] and other["start"] < candidate["end"] for other in chosen):
            continue
        chosen.append(candidate)
        picked.append(candidate)
    return picked


def find_moments(transcript: list[dict[str, Any]], video_duration: float, prompt: str, needed: int, pool: int) -> list[dict[str, Any]]:
    """Up to `pool` distinct moments; relaxes the length rules only when fewer than `needed` fit."""
    min_d, max_d, target = parse_duration(prompt)
    spoken_end = min(video_duration, float(transcript[-1]["end"]))
    if spoken_end - float(transcript[0]["start"]) <= min_d:
        start = float(transcript[0]["start"])
        text = " ".join(str(segment["text"]).strip() for segment in transcript)
        return [{"start": start, "end": spoken_end, "text": text, "score": 0.0, "matched": [], "clean_end": True}]
    best: list[dict[str, Any]] = []
    for relax in (1.0, 0.6, 0.35):
        candidates = build_candidates(transcript, video_duration, prompt, max(3.0, min_d * relax), max_d / max(relax, 0.6), target)
        distinct = pick_distinct(candidates, pool)
        if len(distinct) >= needed:
            return distinct
        if len(distinct) > len(best):
            best = distinct
    return best


# ---------------------------------------------------------------- built-in copywriting

def _hashtags(text: str, keywords: set[str], limit: int = 3) -> list[str]:
    words = [word for word in _words(text) if len(word) > 3 and word not in STOPWORDS and word.isascii() and "'" not in word]
    counts = Counter(words)
    ranked = sorted(counts, key=lambda word: (_stem(word) in keywords, counts[word], len(word)), reverse=True)
    return [f"#{word.capitalize()}" for word in ranked[:limit]]


def _best_sentence(text: str, cues: list[str]) -> str:
    sentences = [sentence for sentence in _sentences(text) if len(_words(sentence)) >= 4] or [text]
    def strength(sentence: str) -> float:
        lowered = sentence.lower()
        return sum(1 for cue in cues if cue in lowered) + (1 if "?" in sentence or "!" in sentence else 0) - abs(len(_words(sentence)) - 14) / 14
    return max(sentences, key=strength).strip()


def builtin_copy(moment: dict[str, Any], prompt: str, platforms: list[str]) -> dict[str, Any]:
    cues = INTENT_CUES[detect_intent(prompt)]
    hook = _best_sentence(moment["text"], cues)
    hook = hook if len(hook) <= 220 else hook[:217].rsplit(" ", 1)[0] + "…"
    title_words = re.sub(r"[\"“”]", "", hook).split()
    title = " ".join(title_words[:10]).rstrip(",.;:!?") + ("…" if len(title_words) > 10 else "")
    tags = _hashtags(moment["text"], prompt_keywords(prompt))
    duration = round(moment["end"] - moment["start"])
    reason_bits = [f"matches “{', '.join(moment['matched'][:3])}”" if moment.get("matched") else "strong, self-contained moment"]
    reason_bits.append("ends on a complete thought" if moment.get("clean_end") else "keeps the speaker's full point")
    copy = {}
    for platform in platforms:
        if platform == "youtube":
            copy[platform] = f"{hook}\n\n#shorts {' '.join(tags)}".strip()
        elif platform == "linkedin":
            copy[platform] = f"{hook}\n\nA {duration}-second moment worth your time. What's your take?\n\n{' '.join(tags)}".strip()
        elif platform == "instagram":
            copy[platform] = f"{hook}\n\n{' '.join(tags)} #reels".strip()
        elif platform == "x":
            text = f"“{hook}” {' '.join(tags[:2])}".strip()
            copy[platform] = text if len(text) <= 280 else text[:277] + "…"
        else:
            copy[platform] = f"{hook}\n\n{' '.join(tags)}".strip()
    return {"title": title[:1].upper() + title[1:], "hook": hook, "reason": f"Built-in editor: {', '.join(reason_bits)}.", "copy": copy}


# ---------------------------------------------------------------- local AI (Ollama)

def _ollama_url() -> str:
    return os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")


def _ollama_model() -> str:
    return os.getenv("OLLAMA_MODEL", "qwen2.5:3b").strip()


def _provider() -> str:
    value = os.getenv("AI_PROVIDER", "auto").strip().lower()
    return value if value in {"auto", "ollama", "builtin"} else "auto"


async def status() -> dict[str, Any]:
    """Which engine will plan the next edit."""
    provider, model = _provider(), _ollama_model()
    available = model_ready = False
    if provider != "builtin":
        try:
            async with httpx.AsyncClient(timeout=1.5) as client:
                response = await client.get(f"{_ollama_url()}/api/tags")
            if response.is_success:
                available = True
                names = {item.get("name", "") for item in response.json().get("models", [])}
                model_ready = model in names or f"{model}:latest" in names
        except httpx.HTTPError:
            pass
    use_ollama = provider != "builtin" and model_ready
    return {
        "provider": "ollama" if use_ollama else "builtin",
        "label": f"Local AI · {model}" if use_ollama else "Built-in editor",
        "model": model,
        "ollama_available": available,
        "model_ready": model_ready,
        "setting": provider,
    }


PLATFORM_STYLE = {
    "youtube": "YouTube Shorts description: 1-2 lines plus 3-5 hashtags including #shorts",
    "linkedin": "LinkedIn post: 2-4 short sentences, professional and thoughtful, end with a question, 2-3 hashtags",
    "x": "X post: one punchy line under 240 characters with at most 2 hashtags",
    "instagram": "Instagram caption: a catchy line plus 5 hashtags",
}


async def _ollama_pick(prompt: str, platforms: list[str], moments: list[dict[str, Any]], count: int) -> list[dict[str, Any]]:
    listing = "\n".join(
        f"[c{index + 1}] {moment['start']:.1f}s to {moment['end']:.1f}s ({round(moment['end'] - moment['start'])}s): \"{moment['text'][:900]}\""
        for index, moment in enumerate(moments)
    )
    styles = "\n".join(f"- {key}: {PLATFORM_STYLE.get(key, 'a short social caption')}" for key in platforms)
    user = f"""Creator's editing brief: {prompt.strip() or 'Pick the most engaging moments.'}

Choose the {count} best clips from the candidate moments below. Use the candidate ids exactly as written (like "c3"). Prefer moments that match the brief, open strongly and make sense on their own. Never choose the same id twice.

For each clip write:
- title: catchy, at most 8 words, no hashtags
- hook: one exact sentence copied word for word from that candidate's text
- reason: one short sentence on why it fits the brief
- copy: one caption per platform:
{styles}

The captions are posted by the creator who is sharing this clip. Describe or quote what the speaker says; never write in first person as if you were the speaker, and never invent events, numbers or names that are not in the candidate text. Write in the same language as the transcript.

Candidate moments:
{listing}"""
    schema = {
        "type": "object",
        "properties": {
            "clips": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "title": {"type": "string"},
                        "hook": {"type": "string"},
                        "reason": {"type": "string"},
                        "copy": {"type": "object", "properties": {key: {"type": "string"} for key in platforms}, "required": platforms},
                    },
                    "required": ["id", "title", "hook", "reason", "copy"],
                },
            }
        },
        "required": ["clips"],
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(300, connect=5)) as client:
        response = await client.post(
            f"{_ollama_url()}/api/chat",
            json={
                "model": _ollama_model(),
                "stream": False,
                "format": schema,
                "keep_alive": "15m",
                "options": {"temperature": 0.4, "num_ctx": 8192},
                "messages": [
                    {"role": "system", "content": "You are an expert short-form video editor and social media copywriter. Reply with JSON only."},
                    {"role": "user", "content": user},
                ],
            },
        )
    response.raise_for_status()
    data = json.loads(response.json().get("message", {}).get("content", "{}"))
    clips = data.get("clips") if isinstance(data, dict) else None
    return clips if isinstance(clips, list) else []


# ---------------------------------------------------------------- entry point

async def plan_edit(prompt: str, platforms: list[str], transcript: list[dict[str, Any]], max_clips: int, video_duration: float) -> dict[str, Any]:
    settings, warnings = parse_settings(prompt)
    count = max(1, min(max_clips, parse_count(prompt, min(3, max_clips))))
    engine = await status()

    if engine["setting"] == "ollama" and engine["provider"] != "ollama":
        warnings.append(f"Ollama model {engine['model']} isn't running; the built-in editor picked these clips.")
    pool_size = count + 7 if engine["provider"] == "ollama" else count
    moments = find_moments(transcript, video_duration, prompt, count, pool_size)
    if not moments:
        raise ValueError("Could not find a usable moment in this video's speech.")

    chosen: list[tuple[dict[str, Any], dict[str, Any]]] = []
    if engine["provider"] == "ollama":
        try:
            picks = await _ollama_pick(prompt, platforms, moments, count)
            used: set[int] = set()
            for pick in picks:
                match = re.search(r"\d+", str(pick.get("id", "")))
                index = int(match.group()) - 1 if match else -1
                if not 0 <= index < len(moments) or index in used:
                    continue
                used.add(index)
                fallback = builtin_copy(moments[index], prompt, platforms)
                raw_copy = pick.get("copy") if isinstance(pick.get("copy"), dict) else {}
                copy = {key: str(raw_copy.get(key) or "").strip() or fallback["copy"][key] for key in platforms}
                if "x" in copy and len(copy["x"]) > 280:
                    copy["x"] = copy["x"][:277].rsplit(" ", 1)[0] + "…"
                chosen.append((moments[index], {
                    "title": str(pick.get("title") or "").strip().strip('"') or fallback["title"],
                    "hook": str(pick.get("hook") or "").strip().strip('"') or fallback["hook"],
                    "reason": str(pick.get("reason") or "").strip() or fallback["reason"],
                    "copy": copy,
                }))
                if len(chosen) >= count:
                    break
        except (httpx.HTTPError, ValueError, json.JSONDecodeError, KeyError) as error:
            warnings.append(f"Local AI didn't respond ({type(error).__name__}); the built-in editor picked these clips.")
            engine = {**engine, "provider": "builtin", "label": "Built-in editor"}

    # Fill any remaining slots (or all of them) with the built-in editor's top moments.
    if len(chosen) < count:
        remaining = pick_distinct(moments, count - len(chosen), [moment for moment, _ in chosen])
        chosen.extend((moment, builtin_copy(moment, prompt, platforms)) for moment in remaining)

    if engine["provider"] == "builtin":
        chosen.sort(key=lambda item: item[0]["start"])
    clips = [
        {"start_seconds": moment["start"], "end_seconds": moment["end"], **details}
        for moment, details in chosen
    ]
    return {"clips": clips, "settings": settings, "warnings": warnings, "engine": engine["label"]}
