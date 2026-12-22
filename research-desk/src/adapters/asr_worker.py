#!/usr/bin/env python3
"""Optional faster-whisper worker for research-desk.

The worker is deliberately one-shot and offline:
- the interpreter, model directory and audio path are supplied by the Node host;
- the model is loaded with local_files_only=True and never downloaded here;
- VAD is always on and word timestamps are always requested;
- the normalized JSON payload goes to stdout (or to --out when a file is
  explicitly requested); diagnostics go to stderr.

This file ships with the plugin source, but neither Python, faster-whisper nor
any model weights are bundled.
"""
from __future__ import annotations

import argparse
import importlib.metadata
import json
import math
import sys
import time
import unicodedata
from pathlib import Path

PROTOCOL_VERSION = 1
DEFAULT_ZH_PROMPT = "以下是简体中文普通话的转写。"
LOW_AVG_LOGPROB = -1.0
HIGH_NO_SPEECH_PROB = 0.6
LOW_WORD_PROBABILITY = 0.35


def _finite(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _round3(value):
    number = _finite(value)
    return None if number is None else round(number, 3)


def _dedupe_key(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).casefold()
    return "".join(ch for ch in normalized if ch.isalnum())


def _collapse_repeated_pattern(text: str) -> tuple[str, bool]:
    """Collapse an exact repeated phrase only when it dominates the segment.

    This targets the recognizable Whisper failure mode where one short phrase
    repeats four or more times in a single segment. Ordinary repetition in
    speech is left alone; consecutive whole-segment duplicates are handled
    separately.
    """
    stripped = text.strip()
    length = len(stripped)
    if length < 12:
        return stripped, False
    max_period = min(length // 3, 160)
    for period in range(1, max_period + 1):
        unit = stripped[:period]
        repeats, remainder = divmod(length, period)
        if unit * repeats + unit[:remainder] != stripped:
            continue
        # Collapse a phrase seen at least four times, or three full times plus
        # most of a fourth (Whisper loops often omit trailing punctuation/space).
        if repeats >= 4 or (repeats == 3 and remainder >= max(1, int(period * 0.75))):
            return unit.strip(), True
    return stripped, False


def normalize_segments(raw_segments) -> tuple[list[dict], dict]:
    segments: list[dict] = []
    removed_segments = 0
    pattern_trimmed = 0
    previous_key = None

    for seg in raw_segments:
        original = str(getattr(seg, "text", "") or "").strip()
        if not original:
            continue
        text, trimmed = _collapse_repeated_pattern(original)
        if trimmed:
            pattern_trimmed += 1
        key = _dedupe_key(text)
        if not key:
            continue
        if previous_key is not None and key == previous_key and len(key) >= 4:
            removed_segments += 1
            continue
        previous_key = key

        start = _finite(getattr(seg, "start", None))
        end = _finite(getattr(seg, "end", None))
        if start is None:
            start = 0.0
        if end is None or end < start:
            end = start

        words = []
        for raw_word in getattr(seg, "words", None) or []:
            word_text = str(getattr(raw_word, "word", "") or "").strip()
            if not word_text:
                continue
            ws = _finite(getattr(raw_word, "start", None))
            we = _finite(getattr(raw_word, "end", None))
            probability = _finite(getattr(raw_word, "probability", None))
            ws_value = ws if ws is not None else start
            we_value = we if we is not None and we >= ws_value else ws_value
            words.append({
                "tStart": round(ws_value, 3),
                "tEnd": round(we_value, 3),
                "text": word_text,
                "probability": None if probability is None else round(probability, 3),
            })
        # older/custom callers may return text-only words; keep the engine facts.
        for word in words:
            if word["probability"] is None:
                word.pop("probability", None)

        avg_logprob = _finite(getattr(seg, "avg_logprob", None))
        no_speech_prob = _finite(getattr(seg, "no_speech_prob", None))
        temperature = _finite(getattr(seg, "temperature", None))
        reasons = []
        if avg_logprob is not None and avg_logprob < LOW_AVG_LOGPROB:
            reasons.append("low-avg-logprob")
        if no_speech_prob is not None and no_speech_prob > HIGH_NO_SPEECH_PROB:
            reasons.append("high-no-speech-prob")
        if any((w.get("probability") is not None and w["probability"] < LOW_WORD_PROBABILITY) for w in words):
            reasons.append("low-word-probability")

        record = {
            "tStart": round(start, 3),
            "tEnd": round(end, 3),
            "text": text,
            "words": words,
            "confidence": "low" if reasons else "high",
            "lowConfidenceReasons": reasons,
        }
        if avg_logprob is not None:
            record["avgLogProb"] = round(avg_logprob, 4)
        if no_speech_prob is not None:
            record["noSpeechProb"] = round(no_speech_prob, 4)
        if temperature is not None:
            record["temperature"] = round(temperature, 3)
        segments.append(record)

    return segments, {
        "segmentsRemoved": removed_segments,
        "segmentsPatternTrimmed": pattern_trimmed,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="One-shot local faster-whisper worker")
    parser.add_argument("--model", required=True, help="Local CTranslate2 Whisper model directory")
    parser.add_argument("--audio", required=True, help="Local audio/video file")
    parser.add_argument("--out", default="-", help="Output JSON file, or '-' for stdout")
    parser.add_argument("--language", default="auto", help="auto or ISO language code (for example zh/en)")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    parser.add_argument("--beam-size", type=int, default=5)
    parser.add_argument("--prompt", default="", help="optional short domain hint (term list, names, numbers)")
    parser.add_argument("--hotwords", default="", help="optional <=800-char hotwords biased by faster-whisper")
    args = parser.parse_args()

    model_path = Path(args.model).resolve()
    audio_path = Path(args.audio).resolve()
    if not model_path.is_dir():
        print(f"asr-worker-error: model directory not found: {model_path}", file=sys.stderr)
        return 2
    if not audio_path.is_file():
        print(f"asr-worker-error: audio file not found: {audio_path}", file=sys.stderr)
        return 2
    if args.beam_size < 1:
        print("asr-worker-error: beam-size must be positive", file=sys.stderr)
        return 2

    language = str(args.language or "").strip().lower()
    if language in ("", "auto"):
        language = None

    try:
        from faster_whisper import WhisperModel
        import faster_whisper

        try:
            engine_version = importlib.metadata.version("faster-whisper")
        except Exception:
            engine_version = str(getattr(faster_whisper, "__version__", "") or "")

        load_started = time.monotonic()
        model = WhisperModel(
            str(model_path),
            device=args.device,
            compute_type=args.compute_type,
            local_files_only=True,
        )
        model_load_seconds = time.monotonic() - load_started

        kwargs = {
            "beam_size": int(args.beam_size),
            "word_timestamps": True,
            "vad_filter": True,
            # Documented by faster-whisper to reduce repetition/failure loops on
            # long audio. VAD remains the hard silence gate.
            "condition_on_previous_text": False,
            "hallucination_silence_threshold": 2.0,
        }
        custom_prompt = str(args.prompt or "").strip()[:800]
        prompt = ""
        if language is not None:
            kwargs["language"] = language
        if custom_prompt:
            prompt = f"{DEFAULT_ZH_PROMPT} {custom_prompt}" if language == "zh" else custom_prompt
        elif language == "zh":
            prompt = DEFAULT_ZH_PROMPT
        if prompt:
            kwargs["initial_prompt"] = prompt
        hotwords = str(args.hotwords or "").strip()[:800]
        if hotwords:
            kwargs["hotwords"] = hotwords

        inference_started = time.monotonic()
        generator, info = model.transcribe(str(audio_path), **kwargs)
        # faster-whisper returns a single-pass generator; consume it once.
        raw_segments = list(generator)
        inference_seconds = time.monotonic() - inference_started

        segments, dedupe = normalize_segments(raw_segments)
        result = {
            "protocolVersion": PROTOCOL_VERSION,
            "backend": "faster-whisper-local",
            "engine": {
                "name": "faster-whisper",
                "version": engine_version,
                "model": model_path.name,
                "device": args.device,
                "computeType": args.compute_type,
                "beamSize": int(args.beam_size),
                "promptUsed": bool(prompt),
                "hotwordsUsed": bool(hotwords),
            },
            "language": getattr(info, "language", None) or language,
            "languageProbability": _round3(getattr(info, "language_probability", None)),
            "durationSec": _round3(getattr(info, "duration", None)),
            "durationAfterVadSec": _round3(getattr(info, "duration_after_vad", None)),
            "inferenceSeconds": round(inference_seconds, 3),
            "modelLoadSeconds": round(model_load_seconds, 3),
            "vad": {
                "enabled": True,
                "totalSeconds": _round3(getattr(info, "duration", None)),
                "speechSeconds": _round3(getattr(info, "duration_after_vad", None)),
            },
            "rawSegmentCount": len(raw_segments),
            "dedupe": dedupe,
            "segments": segments,
        }
        payload = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        if args.out in ("", "-"):
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stdout.write(payload + "\n")
        else:
            Path(args.out).resolve().write_text(payload, encoding="utf-8")
        return 0
    except Exception as exc:  # noqa: BLE001 - worker must surface a bounded error
        message = str(exc).replace("\\", "/").replace("\n", " ")[:500]
        print(f"asr-worker-error: {type(exc).__name__}: {message}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
