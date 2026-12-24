#!/usr/bin/env python3
"""Argument Ledger OCR worker (optional local RapidOCR / PyMuPDF).

Usage:
  python ocr_worker.py probe
  python ocr_worker.py images <path> [<path> ...]
  python ocr_worker.py pdf <path> [--max-pages N] [--min-text-chars N] [--zoom F]

Prints one JSON object on the last stdout line. Nothing is uploaded: all
recognition runs locally. Missing optional packages return {"ok":false,...}.
"""
import json
import os
import shutil
import sys
import tempfile

ENGINE = "rapidocr_onnxruntime"


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def engine_version():
    try:
        from importlib.metadata import version
        return version("rapidocr_onnxruntime")
    except Exception:
        return None


def load_engine():
    try:
        from rapidocr_onnxruntime import RapidOCR
    except Exception as exc:  # pragma: no cover - environment dependent
        return None, str(exc)[:200]
    try:
        return RapidOCR(), None
    except Exception as exc:  # pragma: no cover
        return None, str(exc)[:200]


def run_ocr(engine, path):
    result, _elapse = engine(path)
    lines = []
    for row in result or []:
        try:
            box, text, score = row[0], str(row[1]), float(row[2])
        except Exception:
            continue
        text = text.strip()
        if not text:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        lines.append({
            "text": text,
            "confidence": round(score, 4),
            "box": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
        })
    lines.sort(key=lambda item: (round(item["box"][1] / 8), item["box"][0]))
    confs = [item["confidence"] for item in lines]
    return {
        "path": path,
        "text": "\n".join(item["text"] for item in lines),
        "lines": lines,
        "avgConfidence": round(sum(confs) / len(confs), 4) if confs else None,
        "chars": sum(len(item["text"]) for item in lines),
    }


def cmd_images(paths):
    engine, err = load_engine()
    if engine is None:
        emit({"ok": False, "reason": "rapidocr-missing", "detail": err})
        return
    results = []
    errors = []
    for path in paths:
        if not os.path.isfile(path):
            errors.append({"path": path, "reason": "file-not-found"})
            continue
        try:
            results.append(run_ocr(engine, path))
        except Exception as exc:
            errors.append({"path": path, "reason": "ocr-failed", "detail": str(exc)[:200]})
    emit({"ok": True, "engine": ENGINE, "version": engine_version(), "results": results, "errors": errors})


def cmd_pdf(path, max_pages, min_text_chars, zoom):
    try:
        import pymupdf as fitz
    except Exception:
        try:
            import fitz  # type: ignore
        except Exception as exc:
            emit({"ok": False, "reason": "pymupdf-missing", "detail": str(exc)[:200]})
            return
    engine, err = load_engine()
    if engine is None:
        emit({"ok": False, "reason": "rapidocr-missing", "detail": err})
        return
    if not os.path.isfile(path):
        emit({"ok": False, "reason": "file-not-found"})
        return
    base = os.environ.get("RD_OCR_TMP") or ""
    if base and not os.path.isdir(base):
        os.makedirs(base, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="rd-ocr-pdf-", **({"dir": base} if base else {}))
    pages = []
    try:
        doc = fitz.open(path)
        total = len(doc)
        limit = total if max_pages <= 0 else min(total, max_pages)
        for i in range(limit):
            page = doc[i]
            text = (page.get_text("text") or "").strip()
            if len(text) >= min_text_chars:
                pages.append({"page": i + 1, "source": "text-layer", "text": text, "chars": len(text)})
                continue
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom))
            img = os.path.join(tmp, f"page-{i + 1}.png")
            pix.save(img)
            ocr = run_ocr(engine, img)
            pages.append({"page": i + 1, "source": "ocr", "text": ocr["text"], "lines": ocr["lines"], "avgConfidence": ocr["avgConfidence"], "chars": ocr["chars"]})
        doc.close()
    except Exception as exc:
        emit({"ok": False, "reason": "pdf-ocr-failed", "detail": str(exc)[:200]})
        return
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    emit({"ok": True, "engine": ENGINE, "version": engine_version(), "pages": pages, "pageCount": total, "processedPages": limit})


def main():
    argv = sys.argv[1:]
    if not argv:
        emit({"ok": False, "reason": "missing-command"})
        return
    cmd = argv[0]
    if cmd == "probe":
        engine, err = load_engine()
        if engine is None:
            emit({"ok": False, "reason": "rapidocr-missing", "detail": err})
            return
        emit({"ok": True, "engine": ENGINE, "version": engine_version(), "python": sys.version.split()[0]})
    elif cmd == "images":
        cmd_images(argv[1:])
    elif cmd == "pdf":
        if len(argv) < 2:
            emit({"ok": False, "reason": "missing-path"})
            return
        max_pages = 30
        min_text_chars = 20
        zoom = 2.0
        i = 2
        while i < len(argv):
            if argv[i] == "--max-pages" and i + 1 < len(argv):
                max_pages = int(argv[i + 1]); i += 2
            elif argv[i] == "--min-text-chars" and i + 1 < len(argv):
                min_text_chars = int(argv[i + 1]); i += 2
            elif argv[i] == "--zoom" and i + 1 < len(argv):
                zoom = float(argv[i + 1]); i += 2
            else:
                i += 1
        cmd_pdf(argv[1], max_pages, min_text_chars, zoom)
    else:
        emit({"ok": False, "reason": "unknown-command"})


if __name__ == "__main__":
    main()
