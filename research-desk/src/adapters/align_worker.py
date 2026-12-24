#!/usr/bin/env python3
"""Argument Ledger L3 forced-alignment worker (optional local CTC / WhisperX).

Usage:
  python align_worker.py probe [--model-dir DIR]
  python align_worker.py align --model-dir DIR --audio FILE --payload JSON

Supports a local wav2vec2 CTC model directory (no download: local_files_only)
and, when installed, WhisperX. Never fabricates word timestamps.
"""
import json
import math
import os
import re
import sys

import numpy as np


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def read_audio(audio):
    import soundfile as sf
    import torch
    import torchaudio.functional as AF
    data, sr = sf.read(audio, dtype="float32", always_2d=True)
    wav = torch.from_numpy(np.ascontiguousarray(data.T))
    if wav.shape[0] > 1:
        wav = wav.mean(dim=0, keepdim=True)
    if sr != 16000:
        wav = AF.resample(wav, sr, 16000)
    return wav[0]


def load_ctc(model_dir):
    from transformers import AutoModelForCTC, AutoProcessor
    processor = AutoProcessor.from_pretrained(model_dir, local_files_only=True)
    model = AutoModelForCTC.from_pretrained(model_dir, local_files_only=True).eval()
    return processor, model


def clean_text(text, vocab):
    """Keep only characters the CTC tokenizer knows; preserve word spaces for Latin."""
    out = []
    for ch in str(text or "").lower():
        if ch in vocab:
            out.append(ch)
        elif ch.isspace() and " " in vocab:
            if out and out[-1] != " ":
                out.append(" ")
        # punctuation / unknown chars are dropped from the alignment target
    return "".join(out).strip()


def ctc_viterbi(log_probs, target_ids, blank_id):
    """Standard CTC Viterbi alignment; returns frame -> token-id path."""
    T = log_probs.shape[0]
    S = 2 * len(target_ids) + 1
    if T == 0 or len(target_ids) == 0:
        return []
    neg = -1e9
    dp = np.full((T, S), neg, dtype=np.float32)
    back = np.zeros((T, S), dtype=np.int16)
    dp[0, 0] = log_probs[0, blank_id]
    if S > 1:
        dp[0, 1] = log_probs[0, target_ids[0]]
    ext = [blank_id] + [t for tid in target_ids for t in (tid, blank_id)]
    for t in range(1, T):
        lp = log_probs[t]
        prev = dp[t - 1]
        for s in range(S):
            best, arg = prev[s], s
            if s - 1 >= 0 and prev[s - 1] > best:
                best, arg = prev[s - 1], s - 1
            if s - 2 >= 0 and ext[s] != blank_id and prev[s - 2] > best:
                best, arg = prev[s - 2], s - 2
            dp[t, s] = best + lp[ext[s]]
            back[t, s] = arg
    path = [int(np.argmax(dp[T - 1]))]
    for t in range(T - 1, 0, -1):
        path.append(int(back[t, path[-1]]))
    path.reverse()
    return [ext[s] for s in path]


def align_segment_ctc(processor, model, wav, t_start, t_end, text, sample_rate=16000):
    import torch
    pad = 0.25
    i0 = max(0, int((t_start - pad) * sample_rate))
    i1 = min(wav.numel(), int((t_end + pad) * sample_rate))
    if i1 <= i0:
        return []
    chunk = wav[i0:i1]
    vocab = processor.tokenizer.get_vocab()
    target = clean_text(text, vocab)
    if not target:
        return []
    target_ids = [vocab[ch] for ch in target if ch in vocab]
    blank_id = getattr(processor.tokenizer, "pad_token_id", None)
    if blank_id is None:
        blank_id = vocab.get("<pad>", vocab.get("|", 0))
    inputs = processor(chunk, sampling_rate=sample_rate, return_tensors="pt")
    with torch.no_grad():
        logits = model(**inputs).logits[0]
    log_probs = torch.log_softmax(logits, dim=-1).numpy()
    stride_sec = (i1 - i0) / sample_rate / max(1, log_probs.shape[0])
    path = ctc_viterbi(log_probs, target_ids, blank_id)
    # Collapse blanks and consecutive duplicates, keeping frame indices.
    tokens = []
    last = None
    for frame, tid in enumerate(path):
        if tid == blank_id or tid == last:
            continue
        tokens.append((tid, frame))
        last = tid
    if not tokens:
        return []
    id_to_char = {v: k for k, v in vocab.items()}
    words = []
    cur = ""
    cur_start = None
    for idx, (tid, frame) in enumerate(tokens):
        ch = id_to_char.get(tid, "")
        start = round(i0 / sample_rate + frame * stride_sec, 2)
        end = round(i0 / sample_rate + (tokens[idx + 1][1] if idx + 1 < len(tokens) else frame + 1) * stride_sec, 2)
        if end <= start:
            end = round(start + 0.04, 2)
        if re.match(r"^[a-z0-9]$", ch):
            if not cur:
                cur_start = start
            cur += ch
            cur_end = end
            nxt = id_to_char.get(tokens[idx + 1][0], "") if idx + 1 < len(tokens) else ""
            if not re.match(r"^[a-z0-9]$", nxt):
                words.append({"word": cur, "start": cur_start, "end": cur_end})
                cur = ""
        else:
            if cur:
                words.append({"word": cur, "start": cur_start, "end": end})
                cur = ""
            if ch.strip():
                words.append({"word": ch, "start": start, "end": end})
    if cur:
        words.append({"word": cur, "start": cur_start, "end": end})
    return words


def probe(model_dir):
    try:
        import torch  # type: ignore
        import transformers  # type: ignore
        import soundfile  # type: ignore
        from importlib.metadata import version
    except Exception as exc:
        emit({"ok": False, "reason": "ctc-runtime-missing", "detail": str(exc)[:200]})
        return
    if not model_dir or not os.path.isdir(model_dir):
        emit({"ok": False, "reason": "align-model-dir-missing"})
        return
    files = os.listdir(model_dir)
    if not any(f.endswith((".bin", ".safetensors")) for f in files) or "config.json" not in files:
        emit({"ok": False, "reason": "align-model-files-missing"})
        return
    try:
        whisperx_version = None
        try:
            from importlib.metadata import version as _v
            whisperx_version = _v("whisperx")
            import whisperx  # type: ignore
        except Exception:
            pass
        emit({
            "ok": True, "engine": "wav2vec2-ctc", "model": os.path.basename(model_dir),
            "transformers": version("transformers"), "whisperx": whisperx_version,
        })
    except Exception as exc:
        emit({"ok": False, "reason": "align-probe-failed", "detail": str(exc)[:200]})


def align(model_dir, audio, payload):
    try:
        wav = read_audio(audio)
        processor, model = load_ctc(model_dir)
    except Exception as exc:
        emit({"ok": False, "reason": "align-model-load-failed", "detail": str(exc)[:240]})
        return
    try:
        data = json.loads(payload)
        segments = data.get("segments") or []
        out = []
        words = 0
        for seg in segments:
            t0 = float(seg.get("tStart") or seg.get("start") or 0)
            t1 = float(seg.get("tEnd") or seg.get("end") or t0)
            text = str(seg.get("text") or "")
            w = align_segment_ctc(processor, model, wav, t0, t1, text)
            words += len(w)
            out.append({"tStart": t0, "tEnd": t1, "text": text, "words": w})
        emit({"ok": True, "engine": "wav2vec2-ctc", "segments": out, "wordsAligned": words})
    except Exception as exc:
        emit({"ok": False, "reason": "alignment-failed", "detail": str(exc)[:240]})


def main():
    argv = sys.argv[1:]
    if not argv:
        emit({"ok": False, "reason": "missing-command"})
        return
    cmd = argv[0]
    opts = {}
    i = 1
    while i < len(argv):
        if argv[i] == "--images":
            j = i + 1
            while j < len(argv) and not argv[j].startswith("--"):
                j += 1
            opts["--images"] = argv[i + 1:j]
            i = j
        elif i + 1 < len(argv):
            opts[argv[i]] = argv[i + 1]
            i += 2
        else:
            i += 1
    if cmd == "probe":
        probe(opts.get("--model-dir", ""))
        return
    if cmd == "align":
        if not opts.get("--model-dir") or not opts.get("--audio") or not opts.get("--payload"):
            emit({"ok": False, "reason": "missing-arguments"})
            return
        align(opts["--model-dir"], opts["--audio"], opts["--payload"])
        return
    emit({"ok": False, "reason": "unknown-command"})


if __name__ == "__main__":
    main()
