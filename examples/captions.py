#!/usr/bin/env python3
"""A line-oriented display for any kkwari feature. Input goes straight to Rust."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--scope", choices=("public", "propose", "review"), default="propose")
parser.add_argument("--target", choices=("native", "wasm"), default="native")
options = parser.parse_args()
kkwari = Path(__file__).resolve().parent.parent / "kkwari"

with subprocess.Popen(
    [str(kkwari), "batch", "--scope", options.scope, "--target", options.target],
    stdin=sys.stdin.buffer, stdout=subprocess.PIPE, encoding="utf-8",
) as child:
    for index, line in enumerate(child.stdout, start=1):
        data = json.loads(line)
        phase = data.pop("phase")
        actions = data.pop("actions")
        print(f"{index} · {phase}")
        print(json.dumps(data, ensure_ascii=False))
        print("다음 동작  " + (" · ".join(actions) or "없음"), end="\n\n", flush=True)

sys.exit(child.returncode)
