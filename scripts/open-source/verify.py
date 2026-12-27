"""Check a source review ZIP, then run only the extracted kit in a fresh directory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import unquote, urlsplit

import preview


def run(root, *args, missing=None, rejected=None):
    # Forward compiler locations, not caller credentials, npm hooks, checkout
    # overrides or unzip options. A parent npm script may prepend its own .bin.
    keep = {"HOME", "USER", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "CARGO_HOME",
            "CARGO_NET_OFFLINE", "RUSTUP_HOME", "RUSTUP_TOOLCHAIN", "SDKROOT", "DEVELOPER_DIR"}
    env = {key: value for key, value in os.environ.items() if key in keep}
    env["PATH"] = os.pathsep.join(folder for folder in os.get_exec_path()
                                  if Path(folder).is_absolute() and "node_modules" not in Path(folder).parts)
    env["npm_config_userconfig"] = os.devnull
    env["npm_config_offline"] = "true"
    env["CARGO_TERM_COLOR"] = "never"
    result = subprocess.run(args, cwd=root, env=env, text=True, capture_output=True, timeout=900)
    if rejected:
        if result.returncode and rejected in result.stderr:
            return
        raise ValueError(f"Expected rejection for {rejected}\n{result.stderr[-1200:]}")
    if missing:
        error = re.search(r"ERR_MODULE_NOT_FOUND\]: Cannot find module '([^']+)'", result.stderr)
        if result.returncode and error and error.group(1).endswith(missing):
            return
        raise ValueError(f"Expected a missing-module error for {missing}\n{result.stderr[-1200:]}")
    if result.returncode:
        raise ValueError(f"{' '.join(args)} failed ({result.returncode})\n"
                         f"{result.stdout[-3000:]}\n{result.stderr[-3000:]}")
    return result.stdout


def check_guide(root, exe, scripts):
    root = root.resolve()
    help_text = run(root, "./" + exe, "help")
    if "examples/quickstart/verify.mjs" not in help_text:
        raise ValueError("Missing source-specific CLI help")
    guides = [help_text]
    for path in root.rglob("*.md"):
        text = path.read_text(encoding="utf-8")
        guides.append(text)
        for link in re.findall(r"\]\(([^)\s]+)", text):
            url = urlsplit(link)
            if url.scheme in {"https", "http", "mailto"}:
                continue
            if url.scheme or url.netloc or url.path.startswith("/"):
                raise ValueError(f"Invalid review URL in {path.name}: {link}")
            target = (path.parent / unquote(url.path)).resolve() if url.path else path
            if not target.is_relative_to(root):
                raise ValueError(f"Link outside review in {path.name}: {link}")
            directory = url.path.endswith("/") and target.is_dir() and any(target.iterdir())
            if not (target.is_file() or directory):
                raise ValueError(f"Broken review link in {path.name}: {link}")
            if url.fragment and target.suffix == ".md":
                titles = re.findall(r"^#+ (.+)$", target.read_text(encoding="utf-8"), re.M)
                anchors = {re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-") for title in titles}
                if unquote(url.fragment) not in anchors:
                    raise ValueError(f"Missing heading in {path.name}: {link}")
    for guide in guides:
        if re.search(r"(?:\bnode\s+|\./)relay\b", guide):
            raise ValueError("The compatibility CLI is not included in the source kit")
        for script in re.findall(r"\bnpm run ([\w:-]+)", guide):
            if script not in scripts:
                raise ValueError(f"Unavailable npm script: {script}")
        for cli, command in re.findall(r"(?<![.\w/])\./([\w-]+)[ \t]+([\w:-]+)", guide):
            if cli != exe or command not in {"new", "context", "local", "view", "help", "check", "pack"}:
                raise ValueError(f"Unavailable CLI command: ./{cli} {command}")
        for script in re.findall(r"\bnode ([\w./-]+\.mjs)", guide):
            target = (root / script).resolve()
            if not target.is_relative_to(root) or not target.is_file():
                raise ValueError(f"Unavailable Node script: {script}")


def results(output):
    rust = sum(map(int, re.findall(r"^test result: ok\. (\d+) passed; 0 failed;", output, re.M)))
    if rust < 14:
        raise ValueError(f"Incomplete Rust workspace tests: {rust}")
    lines = output.splitlines()
    reports = [json.loads(line) for line in lines if line.startswith("{") and line.endswith("}")]
    native, vote, static = reports
    for run_info, minimum, views in [(native, 87, 32), (vote, 14, 9)]:
        if (run_info["ok"] is not True or run_info["cases"] < minimum or run_info["viewChecks"] < views
                or run_info["runs"] != 3 * run_info["cases"]):
            raise ValueError(f"Incomplete workflow check: {run_info}")
    if vote["modules"] != ["vote"]:
        raise ValueError("Missing vote view check")
    passed = [line.split(maxsplit=1)[1] for line in lines if line.startswith("PASS ")]
    expected = [
        "CLI quote · KRW 15760 · 0 service calls",
        "vote/single · vote.select → vote.submit · 1 vote, duplicate refused",
        "vote/denied · vote.select · NOT_ALLOWED, 0 votes",
        "external/receipt.json · vote.select → vote.submit → vote.status · 1 vote, no resubmission",
        "MCP quote · KRW 15760 · stale offer refused · quote unchanged",
    ]
    if passed != expected:
        raise ValueError(f"Incomplete quickstart: {passed}")
    if (set(static) != {"examples", "staticPackages", "quoteKrw"}
            or not re.fullmatch(r"dist/examples/[0-9a-f]{16}", static["examples"])
            or static["staticPackages"] != ["booking", "vote", "edition", "supply", "press", "rates"]
            or static["quoteKrw"] != 15760):
        raise ValueError(f"Incomplete static check: {static}")
    return {"quickstart": passed, "rustTests": rust, "cases": native["cases"], "runs": native["runs"],
            "viewChecks": native["viewChecks"], "voteViews": vote["viewChecks"], **static}


def negative_controls(root, examples):
    # Each import must fail for the removed module and only that module.
    with tempfile.TemporaryDirectory() as temp:
        copy = Path(temp).resolve() / "kit"
        shutil.copytree(root, copy, ignore=shutil.ignore_patterns("target"))
        sources = {"node/env.mjs": "node/paths.mjs", "scripts/artifacts.mjs": "scripts/examples.mjs",
                   "runtime/operation.mjs": "runtime/controller.mjs"}
        for missing, entry in sources.items():
            link = ("node", "--input-type=module", "-e", f"await import('./{entry}')")
            run(copy, *link)
            (copy / missing).unlink()
            run(copy, *link, missing="/" + missing)
            shutil.copyfile(root / missing, copy / missing)

        # A real emitted package must still work without the original source.
        shutil.rmtree(copy / "runtime")
        check = ("node", "scripts/open-source/check-static.mjs")
        run(copy, *check)
        pointer = copy / "dist/examples/current.json"
        pointer.write_bytes(pointer.read_bytes().replace(b"127.0.0.1", b"0.0.0.0"))
        run(copy, *check, rejected="Non-local static server")
        shutil.copyfile(root / "dist/examples/current.json", pointer)
        engine = copy / examples / "press/engine.wasm"
        shutil.copyfile(copy / examples / "edition/engine.wasm", engine)
        run(copy, *check, rejected="Mismatched static bytes press/engine.wasm")
        shutil.copyfile(root / examples / "press/engine.wasm", engine)
        target = (copy / examples / "edition/operation.mjs").resolve()
        if not target.is_relative_to(copy / "dist/examples"):
            raise ValueError(f"Unexpected example directory: {examples}")
        # An identical file reached via another path is still not portable.
        target.unlink()
        target.symlink_to(root / examples / "edition/operation.mjs")
        run(copy, *check, rejected="Non-local artifact")
        target.unlink()
        run(copy, *check, rejected="Mismatched static files edition")
        run(copy, "node", "--input-type=module", "-e", f"await import('./{examples}/edition/index.mjs')",
            missing="/edition/operation.mjs")
    return [*sources, "edition/operation.mjs"]


def verify_extracted(root):
    for name in (".git", "node_modules", "target", "dist", "client", "backend/folio", "examples/folio", "relay"):
        if (root / name).exists() or (root / name).is_symlink():
            raise ValueError(f"Unexpected input in review kit: {name}")
    if any(path.is_symlink() or path.is_file() and path.stat().st_nlink != 1 for path in root.rglob("*")):
        raise ValueError("Aliased source in extracted kit")
    package = json.loads((root / "package.json").read_bytes())
    if package["private"] is not True or set(package["scripts"]) != {"check", "examples", "verify"}:
        raise ValueError("Expected a private source kit with only local checks")
    if not os.access(root / "kkwari", os.X_OK):
        raise ValueError("The kkwari executable is missing from the extracted kit")
    check_guide(root, "kkwari", package["scripts"])
    # This is the private kit's three-script package, never the full app's verify.
    observed = results(run(root, "npm", "run", "verify"))
    practice = run(root, "node", "examples/quickstart/practice.mjs").splitlines()
    if len(practice) != 3 or not (
        practice[0].startswith("PASS  14 pages · 4 sheets · 2 blank pages · 49 pages refused")
        and practice[1].startswith("EXPECTED FAILURE  $.steps[1].reject")
        and practice[2].startswith("PASS  40 pages accepted · 41 refused · previous plan kept")
    ):
        raise ValueError("The isolated policy exercise did not fail at the expected decision and recover")
    observed["practice"] = practice
    observed["rejectedMissing"] = negative_controls(root, observed["examples"])
    return observed


def verify(commit, existing=None):
    start = time.monotonic()
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        if existing is None:
            existing = work / "first"
            preview.build(commit, existing)
        archive = preview.checked_archive(commit, existing)
        (work / "verified.zip").write_bytes(archive)
        run(work, "unzip", "-q", "verified.zip", "-d", "clean")
        observed = verify_extracted(work / "clean" / preview.PREFIX)
        return {"source": commit, "sha256": hashlib.sha256(archive).hexdigest(),
                "reproducible": True, **observed, "release": "blocked",
                "seconds": round(time.monotonic() - start, 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD")
    parser.add_argument("--input", type=Path, help="Existing ZIP and sidecars to compare with a new build")
    args = parser.parse_args()
    print(json.dumps(verify(preview.resolve(args.ref), args.input), ensure_ascii=False))
