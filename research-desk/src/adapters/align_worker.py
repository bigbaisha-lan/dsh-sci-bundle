#!/usr/bin/env python3
"""Argument Ledger L3 forced-alignment worker (optional local WhisperX).

Usage:
  python align_worker.py probe
  python align_worker.py align --model-dir DIR --audio FILE --payload JSON

The align model directory is supplied by the user; nothing is downloaded.
"""
import json
import sys


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def probe():
    try:
        import whisperx  # type: ignore
        from importlib.metadata import version
        emit({"ok": True, "engine": "whisperx", "version": version("whisperx")})
    except Exception as exc:
        emit({"ok": False, "reason": "whisperx-missing", "detail": str(exc)[:200]})


def align(model_dir, audio, payload):
    try:
        import whisperx  # type: ignore
        import torch  # type: ignore
    except Exception as exc:
        emit({"ok": False, "reason": "whisperx-missing", "detail": str(exc)[:200]})
        return
    try:
        data = json.loads(payload)
        segments = data.get("segments") or []
        language = data.get("language") or "en"
        # Language code expected by wav2vec2 alignment models; Chinese uses a
        # Chinese CTC model supplied in model_dir (never auto-downloaded).
        lang_code = "zh" if str(language).lower().startswith("zh") else "en"
        model, metadata = whisperx.load_align_model(language_code=lang_code, device="cpu", model_dir=model_dir)
        audio_data = whisperx.load_audio(audio)
        aligned = whisperx.align(segments, model, metadata, audio_data, device="cpu", return_char_alignments=False)
        out = []
        words = 0
        for seg in aligned.get("segments") or []:
            words += len(seg.get("words") or [])
            out.append({
                "tStart": seg.get("start"),
                "tEnd": seg.get("end"),
                "text": seg.get("text", ""),
                "words": seg.get("words") or [],
            })
        emit({"ok": True, "engine": "whisperx", "segments": out, "wordsAligned": words})
    except Exception as exc:
        emit({"ok": False, "reason": "alignment-failed", "detail": str(exc)[:240]})


def main():
    argv = sys.argv[1:]
    if not argv:
        emit({"ok": False, "reason": "missing-command"})
        return
    if argv[0] == "probe":
        probe()
        return
    if argv[0] == "align":
        opts = {}
        i = 1
        while i + 1 < len(argv):
            opts[argv[i]] = argv[i + 1]
            i += 2
        if not opts.get("--model-dir") or not opts.get("--audio") or not opts.get("--payload"):
            emit({"ok": False, "reason": "missing-arguments"})
            return
        align(opts["--model-dir"], opts["--audio"], opts["--payload"])
        return
    emit({"ok": False, "reason": "unknown-command"})


if __name__ == "__main__":
    main()
