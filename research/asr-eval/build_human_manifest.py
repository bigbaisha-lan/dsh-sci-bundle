"""Build a fixed manifest from the AISHELL-1 human-speech subset.

Reference = dataset's own human transcript (aishell1_test_subset.csv).
Audio = wav files inside aishell1_subset.zip. No tuning on these samples.
"""
import csv
import hashlib
import io
import json
import wave
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
AISHELL = ROOT / "corpus" / "aishell"
ZIP = AISHELL / "aishell1_subset.zip"
CSV = AISHELL / "aishell1_test_subset.csv"
EXTRACT = AISHELL / "extracted"
EXTRACT.mkdir(parents=True, exist_ok=True)

with zipfile.ZipFile(ZIP) as z:
    for info in z.infolist():
        if info.filename.endswith(".wav"):
            target = EXTRACT / info.filename
            if not target.is_file():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(z.read(info))

samples = []
with CSV.open(encoding="utf-8") as f:
    for row in csv.DictReader(f):
        rel = row["Audio:FILE"]
        text = row["Text:LABEL"].strip()
        src = EXTRACT / rel
        if not src.is_file() or not text:
            continue
        with wave.open(str(src), "rb") as w:
            dur = w.getnframes() / w.getframerate()
        dest = ROOT / "corpus" / "human" / (src.stem + ".wav")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(src.read_bytes())
        samples.append({
            "id": "aishell-" + src.stem,
            "split": "human-test",
            "audio": "corpus/human/" + dest.name,
            "reference": text,
            "referenceSource": "dataset-human-transcript",
            "language": "zh",
            "durationSec": round(dur, 3),
            "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
            "license": "AISHELL-1 (CC BY-SA 4.0 / academic use, see dataset README)",
            "keyTerms": [t for t in ["二零一五", "第九", "第七", "谷歌"] if t in text],
        })

manifest = {
    "version": 1,
    "createdAt": "2026-12-21",
    "note": "真人普通话语音 + 数据集自带人工转写（AISHELL-1 subset test，20 条）。只看一次，不调参。",
    "samples": samples,
}
out = ROOT / "manifest-human.json"
out.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("wrote", out, "samples", len(samples))
