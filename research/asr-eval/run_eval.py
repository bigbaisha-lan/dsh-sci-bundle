#!/usr/bin/env python3
"""Fixed-manifest ASR comparison harness (faster-whisper).

Discipline: research/DEV-CODE-2026-12-21.md §1/13/17 and docs/VERIFICATION.md.
- Reference and hypothesis get identical normalization.
- CER/WER use jiwer (true Levenshtein), never SequenceMatcher.
- transcribe() generator is consumed immediately with list().
- Word timestamps are reported only when the engine actually emits them.
- Silence samples are negative controls: produced words => hallucination.
- No numbers from READMEs are reused; every metric comes from this run.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import statistics
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import jiwer

ROOT = Path(__file__).resolve().parent
DEFAULT_MANIFEST = ROOT / "manifest.json"


def _package_version(name: str) -> str:
    from importlib.metadata import PackageNotFoundError, version
    try:
        return version(name)
    except PackageNotFoundError:
        return "unknown"


def normalize_text(text: str, *, drop_spaces: bool) -> str:
    """NFKC -> lowercase -> drop punctuation -> (optionally) drop all spaces."""
    s = unicodedata.normalize("NFKC", str(text or "")).lower()
    s = "".join(
        " " if ch.isspace() else ("" if unicodedata.category(ch).startswith("P") else ch)
        for ch in s
    )
    if drop_spaces:
        return re.sub(r"\s+", "", s)
    return re.sub(r"\s+", " ", s).strip()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def load_reference(sample: dict) -> str:
    """Reference text is inline or in a local file; never fetched from network at eval time."""
    if "reference" in sample and isinstance(sample["reference"], str):
        return sample["reference"]
    ref_path = sample.get("referenceFile")
    if ref_path:
        p = (ROOT / ref_path).resolve()
        if not p.is_relative_to(ROOT):
            raise ValueError(f"referenceFile escapes eval dir: {ref_path}")
        return p.read_text(encoding="utf-8")
    raise ValueError(f"sample {sample.get('id')} has no reference")


def nearest_time_diff(word_starts: list[float], target: float) -> float | None:
    if not word_starts:
        return None
    return min(abs(float(s) - float(target)) for s in word_starts)


def evaluate_one(model, sample: dict, args) -> dict:
    audio_path = (ROOT / sample["audio"]).resolve()
    if not audio_path.is_relative_to(ROOT):
        raise ValueError(f"audio escapes eval dir: {sample['audio']}")
    if not audio_path.is_file():
        return {"id": sample.get("id"), "status": "missing-audio", "path": str(audio_path)}

    expected = sample.get("sha256")
    actual = sha256_file(audio_path)
    if expected and actual != expected:
        return {"id": sample.get("id"), "status": "sha256-mismatch", "expected": expected, "actual": actual}

    reference = load_reference(sample)
    lang = sample.get("language")
    is_silence = bool(sample.get("silence", False)) or reference.strip() == ""

    started = time.monotonic()
    transcribe_kwargs = {
        "beam_size": args.beam_size,
        "vad_filter": True,  # production gate: silence must not become words
        "word_timestamps": not args.no_word_timestamps,
    }
    if lang and lang != "auto":
        transcribe_kwargs["language"] = lang
    # Decoding hint for Simplified Chinese: faster-whisper may otherwise emit
    # Traditional characters, which inflates CER against a Simplified reference.
    if lang == "zh" and not args.no_simplified_hint:
        transcribe_kwargs["initial_prompt"] = "以下是简体中文普通话的转写。"
    segments, info = model.transcribe(str(audio_path), **transcribe_kwargs)
    segments = list(segments)  # generator is single-pass; consume immediately

    hypothesis = " ".join(str(seg.text or "").strip() for seg in segments if seg.text and seg.text.strip())
    wall = max(time.monotonic() - started, 1e-6)

    ref_cer = normalize_text(reference, drop_spaces=True)
    hyp_cer = normalize_text(hypothesis, drop_spaces=True)
    ref_wer = normalize_text(reference, drop_spaces=False)
    hyp_wer = normalize_text(hypothesis, drop_spaces=False)

    cer = jiwer.cer(ref_cer, hyp_cer) if ref_cer else (0.0 if not hyp_cer else 1.0)
    wer = None
    if lang in (None, "auto", "en") and ref_wer:
        try:
            wer = jiwer.wer(ref_wer, hyp_wer)
        except Exception:
            wer = None

    words = []
    for seg in segments:
        for w in getattr(seg, "words", None) or []:
            word = str(getattr(w, "word", "") or "").strip()
            if word:
                words.append({"word": word, "start": float(getattr(w, "start", 0) or 0), "end": float(getattr(w, "end", 0) or 0)})

    key_terms = sample.get("keyTerms") or []
    missed, spurious = [], []
    for term in key_terms:
        t = normalize_text(term, drop_spaces=True)
        in_ref = bool(t) and t in ref_cer
        in_hyp = bool(t) and t in hyp_cer
        if in_ref and not in_hyp:
            missed.append(term)
        if in_hyp and not in_ref:
            spurious.append(term)

    timing = []
    word_starts = [w["start"] for w in words]
    for cue in sample.get("cues") or []:
        target = cue.get("tStart")
        if target is None:
            continue
        diff = nearest_time_diff(word_starts, float(target))
        if diff is not None:
            timing.append({"cueStart": float(target), "absDeltaSec": round(diff, 3)})

    hallucinated = False
    if is_silence:
        hallucinated = len(words) > 0 or len(hyp_cer) > 0

    duration = float(sample.get("durationSec") or 0) or float(getattr(info, "duration", 0) or 0)
    return {
        "id": sample.get("id"),
        "split": sample.get("split", "all"),
        "status": "ok",
        "language": lang,
        "durationSec": round(duration, 3),
        "wallSec": round(wall, 3),
        "rtfx": round(duration / wall, 3) if wall > 0 else None,
        "cer": round(cer, 4),
        "wer": round(wer, 4) if wer is not None else None,
        "wordTimestamps": len(words) > 0,
        "words": len(words),
        "referenceSource": sample.get("referenceSource"),
        "keyTerms": {"total": len(key_terms), "missed": missed, "spurious": spurious},
        "timing": {
            "cuesCompared": len(timing),
            "medianAbsDeltaSec": round(statistics.median([t["absDeltaSec"] for t in timing]), 3) if timing else None,
            "samples": timing[:10],
        },
        "silenceNegativeControl": is_silence,
        "hallucinated": hallucinated,
        "sha256": actual,
        "hypothesis": hypothesis[:600],
        "reference": reference[:600],
    }


def render_markdown(report: dict) -> str:
    lines = [
        "# ASR 小样本对照报告（本机实测）",
        "",
        f"- 时间：{report['generatedAt']}",
        f"- 模型：`{report['model']}` / device `{report['device']}` / compute `{report['computeType']}`",
        f"- engine：faster-whisper {report['versions']['faster_whisper']}；jiwer {report['versions']['jiwer']}；Python {report['versions']['python']}",
        f"- 归一化：NFKC → 小写 → 去标点 → 合并空白；中文按字符 CER，英文另报 WER",
        f"- split：`{report['split']}`；样本数 {len(report['samples'])}",
        "",
        "| id | split | 语言 | CER | WER | RTFx | 词级时间 | 关键术语漏/多 | 幻觉 |",
        "|---|---|---|---:|---:|---:|---|---|---|",
    ]
    for s in report["samples"]:
        if s.get("status") != "ok":
            lines.append(f"| {s.get('id')} | - | - | - | - | - | - | {s.get('status')} | - |")
            continue
        kt = s["keyTerms"]
        lines.append(
            "| {id} | {split} | {lang} | {cer:.2%} | {wer} | {rtfx} | {wt} | {miss}/{spur} | {hall} |".format(
                id=s["id"], split=s["split"], lang=s["language"] or "auto",
                cer=s["cer"], wer=("—" if s["wer"] is None else f"{s['wer']:.2%}"),
                rtfx=("—" if s["rtfx"] is None else f"{s['rtfx']:.2f}"),
                wt=("yes" if s["wordTimestamps"] else "no"),
                miss=len(kt["missed"]), spur=len(kt["spurious"]),
                hall=("YES" if s["hallucinated"] else "no"),
            )
        )
    agg = report["aggregate"]
    lines += [
        "",
        "## 汇总（仅本机样本）",
        "",
        f"- 平均 CER：**{agg['meanCer']:.2%}**（{agg['cerSamples']} 条有效）",
        f"- 平均 WER（英文）：{('%.2f%%' % (100 * agg['meanWer'])) if agg['meanWer'] is not None else '—'}（{agg['werSamples']} 条）",
        f"- 中位时间偏差：{agg['medianTimingDelta'] if agg['medianTimingDelta'] is not None else '—'} 秒（{agg['timingCues']} 个 cue）",
        f"- 关键术语：漏 {agg['keyTermsMissed']} / 多 {agg['keyTermsSpurious']}（共 {agg['keyTermsTotal']} 项）",
        f"- 静音负样本幻觉：{agg['hallucinations']} 条（**不计入上面的均值**：负样本是准入闸门，不是精度样本）",
        "",
        "## 证据边界",
        "",
        "- 本报告是 L2（真实音频 + 真实引擎调用）；参考文本来自 manifest 标注的数据集转写或已知文本，**不是我们独立复核的人工金标**；样本小，不外推。",
        "- CER/WER 数值只对本 manifest 的固定清单与上述归一化口径成立。",
        "- 未接入插件默认；`asr=off` 不变，机器转写仍须人工复核。",
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", default=str(DEFAULT_MANIFEST))
    ap.add_argument("--model", default="small")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--compute-type", default="int8")
    ap.add_argument("--beam-size", type=int, default=5)
    ap.add_argument("--split", default="all", choices=["dev", "test", "all"])
    ap.add_argument("--no-word-timestamps", action="store_true")
    ap.add_argument("--no-simplified-hint", action="store_true")
    ap.add_argument("--out", default=str(ROOT / "reports"))
    args = ap.parse_args()

    from faster_whisper import WhisperModel
    import faster_whisper

    manifest_path = Path(args.manifest).resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    samples = manifest.get("samples", [])
    if args.split != "all":
        samples = [s for s in samples if s.get("split", "all") in (args.split, "all")]

    print(f"loading model {args.model} device={args.device} compute={args.compute_type}", file=sys.stderr)
    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type)

    results = []
    for sample in samples:
        print(f"evaluating {sample.get('id')}", file=sys.stderr)
        try:
            results.append(evaluate_one(model, sample, args))
        except Exception as exc:  # record failure, never silently drop
            results.append({"id": sample.get("id"), "status": "error", "reason": str(exc)[:300]})

    ok = [s for s in results if s.get("status") == "ok"]
    # Negative controls are a separate gate, never folded into accuracy numbers.
    scored = [s for s in ok if not s.get("silenceNegativeControl")]
    cers = [s["cer"] for s in scored]
    wers = [s["wer"] for s in scored if s["wer"] is not None]
    deltas = [t["absDeltaSec"] for s in scored for t in s["timing"]["samples"]]
    agg = {
        "meanCer": statistics.mean(cers) if cers else None,
        "cerSamples": len(cers),
        "meanWer": statistics.mean(wers) if wers else None,
        "werSamples": len(wers),
        "medianTimingDelta": statistics.median(deltas) if deltas else None,
        "timingCues": len(deltas),
        "keyTermsTotal": sum(s["keyTerms"]["total"] for s in ok),
        "keyTermsMissed": sum(len(s["keyTerms"]["missed"]) for s in ok),
        "keyTermsSpurious": sum(len(s["keyTerms"]["spurious"]) for s in ok),
        "hallucinations": sum(1 for s in ok if s["hallucinated"]),
    }

    generated = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    report = {
        "generatedAt": generated,
        "model": args.model,
        "device": args.device,
        "computeType": args.compute_type,
        "beamSize": args.beam_size,
        "wordTimestampsRequested": not args.no_word_timestamps,
        "split": args.split,
        "manifest": str(manifest_path),
        "manifestSha256": sha256_file(manifest_path),
        "versions": {
            "faster_whisper": getattr(faster_whisper, "__version__", "unknown"),
            "jiwer": _package_version("jiwer"),
            "python": platform.python_version(),
        },
        "samples": results,
        "aggregate": agg,
    }

    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    json_path = out_dir / f"asr-eval-{stamp}.json"
    md_path = out_dir / f"asr-eval-{stamp}.md"
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    md_path.write_text(render_markdown(report), encoding="utf-8")

    print(f"report: {json_path}")
    print(f"report: {md_path}")
    if agg["meanCer"] is not None:
        print(f"mean CER {agg['meanCer']:.2%} over {agg['cerSamples']} samples")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
