import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wheels import download_chunked  # noqa: E402

BASE = "https://www.modelscope.cn/api/v1/datasets/ModelScope/aishell1_subset/repo?Revision=master&FilePath="
FILES = ["aishell1_subset.zip", "aishell1_test_subset.csv", "aishell1_train_subset.csv", "dataset_infos.json", "README.md"]
out = Path(__file__).resolve().parent / "corpus" / "aishell"
out.mkdir(parents=True, exist_ok=True)
for name in FILES:
    dest = out / name
    if dest.is_file() and dest.stat().st_size > 0:
        print("cached", name, flush=True)
        continue
    print("fetching", name, flush=True)
    download_chunked(BASE + name, dest)
    print("done", name, dest.stat().st_size, flush=True)
