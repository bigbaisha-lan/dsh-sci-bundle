#!/usr/bin/env python3
"""Argument Ledger L4 optional local VLM worker (Qwen2.5-VL via transformers).

Usage:
  python vlm_worker.py probe --model-dir DIR
  python vlm_worker.py describe --model-dir DIR --images A.jpg [B.jpg ...]

Nothing is downloaded: model files must already exist locally in DIR.
"""
import json
import sys


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_model(model_dir):
    import torch  # type: ignore
    from transformers import AutoProcessor, AutoModelForVision2Seq  # type: ignore
    processor = AutoProcessor.from_pretrained(model_dir, local_files_only=True, trust_remote_code=True)
    model = AutoModelForVision2Seq.from_pretrained(
        model_dir, local_files_only=True, trust_remote_code=True, torch_dtype=torch.float32
    ).eval()
    return processor, model


def main():
    argv = sys.argv[1:]
    if not argv:
        emit({"ok": False, "reason": "missing-command"})
        return
    cmd = argv[0]
    opts = {}
    i = 1
    while i + 1 < len(argv):
        if argv[i] == "--images":
            images = []
            j = i + 1
            while j < len(argv) and not argv[j].startswith("--"):
                images.append(argv[j])
                j += 1
            opts["--images"] = images
            i = j
        else:
            opts[argv[i]] = argv[i + 1]
            i += 2
    model_dir = opts.get("--model-dir", "")
    try:
        processor, model = load_model(model_dir)
    except Exception as exc:
        emit({"ok": False, "reason": "vlm-unavailable", "detail": str(exc)[:200]})
        return
    if cmd == "probe":
        emit({"ok": True, "engine": "transformers-vlm", "model": model_dir.split("/")[-1].split("\\")[-1]})
        return
    if cmd == "describe":
        from PIL import Image  # type: ignore
        import torch  # type: ignore
        results = []
        for path in opts.get("--images") or []:
            try:
                image = Image.open(path).convert("RGB")
                messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": "Describe the scene, charts and visible entities concisely; do not invent text."}]}]
                prompt = processor.apply_chat_template(messages, add_generation_prompt=True)
                inputs = processor(text=[prompt], images=[image], return_tensors="pt")
                with torch.no_grad():
                    out = model.generate(**inputs, max_new_tokens=160, do_sample=False)
                text = processor.batch_decode(out[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0].strip()
                results.append({"path": path, "text": text, "confidence": None})
            except Exception as exc:
                results.append({"path": path, "text": "", "confidence": None, "error": str(exc)[:160]})
        emit({"ok": True, "engine": "transformers-vlm", "results": results})
        return
    emit({"ok": False, "reason": "unknown-command"})


if __name__ == "__main__":
    main()
