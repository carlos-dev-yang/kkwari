"""Collect local notices for the demo. No credentials, uploads or approval."""
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess

import preview


def run(*cmd, cwd=preview.ROOT):
    env = dict(os.environ, GOPROXY="off", GOWORK="off", GOTOOLCHAIN="local", GOFLAGS="",
               CARGO_NET_OFFLINE="true", npm_config_offline="true")
    return subprocess.check_output(cmd, cwd=cwd, env=env, text=True).strip()


def notices(folder):
    files = sorted(p for p in folder.iterdir()
                   if re.fullmatch(r"(unlicen[cs]e|licen[cs]e|notice|copyright)([-.].*)?", p.name, re.I))
    if not files or any(not f.is_file() or f.is_symlink() or not f.stat().st_size for f in files):
        raise ValueError(f"Missing or unexpected notices in {folder.name}")
    return files


def npm(root, inputs, lock):
    if not inputs:
        raise ValueError("No emitted npm inputs")
    seen = set()
    for name in sorted(inputs):
        path = PurePosixPath(name)
        if (not name.startswith("node_modules/") or ".." in path.parts or "\\" in name
                or str(path) != name or not (root / name).is_file()
                or (root / name).resolve() != root / name):
            raise ValueError(f"Invalid bundle input: {name}")
        parent = next((str(p) for p in path.parents if str(p) in lock), None)
        if not parent:
            raise ValueError(f"Untracked npm input: {name}")
        if parent in seen:
            continue
        seen.add(parent)
        folder = root / parent
        pkg = json.loads((folder / "package.json").read_bytes())
        entry = lock[parent]
        if (pkg["name"] != entry.get("name", parent.split("node_modules/")[-1])
                or not entry.get("license") or any(pkg[k] != entry[k] for k in ["version", "license"])):
            raise ValueError(f"Unexpected installed package: {parent}")
        yield pkg["name"], pkg["version"], pkg["license"], notices(folder)


def go_dependency(line, modules):
    _, name, version, total = line.strip().split("\t")
    for pkg in modules:
        if (name == pkg["Path"] and version == pkg["Version"] and total == pkg.get("Sum")
                and not pkg.get("Replace")):
            return pkg
    raise ValueError(f"Unrecognized Go dependency in executable: {name} {version}")


def go_components(folder, executable):
    binary = run("go", "version", "-m", executable, cwd=folder).splitlines()
    info = run("go", "list", "-mod=readonly", "-m", "-json", "all", cwd=folder)
    modules = []
    while info:
        entry, pos = json.JSONDecoder().raw_decode(info)
        info = info[pos:].lstrip()
        if not entry.get("Main"):
            modules.append(entry)
    for line in binary:
        if line.startswith("\t=>"):
            raise ValueError("Go replacement requires separate review")
        if line.startswith("\tdep\t"):
            dep = go_dependency(line, modules)
            yield "Go executable", dep["Path"], dep["Version"], "see LICENSE", notices(Path(dep["Dir"]))
    go = Path(run("go", "env", "GOROOT", cwd=folder))
    if not (go / "LICENSE").is_file() and go.name == "libexec":
        go = go.parent  # Homebrew
    yield "Go toolchain", "Go", binary[0].split()[-1], "see LICENSE", [go / "LICENSE"]


def rust_components(folder, *, internal=()):
    meta = json.loads(run("cargo", "metadata", "--offline", "--locked", "--format-version=1", cwd=folder))
    for pkg in meta["packages"]:
        if pkg["id"] in meta["workspace_members"]:
            continue
        if pkg["source"] is None and Path(pkg["manifest_path"]) in internal:
            continue
        yield ("Cargo workspace input", pkg["name"], pkg["version"], pkg["license"],
               notices(Path(pkg["manifest_path"]).parent))
    library = Path(run("rustc", "--print", "sysroot", cwd=folder)) / "share/doc/rust/COPYRIGHT-library.html"
    if library.is_file():
        yield "Rust toolchain", "Rust library", run("rustc", "-V", cwd=folder).split()[1], "see COPYRIGHT", [library]


def components(root, inputs):
    packages = json.loads((root / "package-lock.json").read_bytes())["packages"]
    for record in npm(root, inputs, packages):
        yield ("browser JS", *record)
    yield from go_components(root / "backend/folio", root / "dist/client/folio")
    yield from rust_components(root)


def collect():
    root = preview.ROOT
    rev = preview.resolve("HEAD")
    if not preview.git("ls-tree", "--name-only", rev, "--", "scripts/open-source/components.py"):
        raise ValueError("The original Git commit must contain the notice collector")

    def check_tree():
        if preview.git("status", "--porcelain", "--untracked-files=normal") or preview.resolve("HEAD") != rev:
            raise ValueError("Review a clean, unchanged commit")
    check_tree()
    data = json.loads(run("node", "scripts/client/build.mjs", "--review-inputs"))
    product = data["reviewProduct"]
    expected = ("import {fingerprint} from './scripts/client/fingerprint.mjs';"
                "console.log(JSON.stringify(fingerprint(process.cwd())))")
    if product != json.loads(run("node", "--input-type=module", "-e", expected)):
        raise ValueError("The installed files changed during the build")
    rows = []
    text = ["kkwari | third-party notice collection for local review",
            "Includes build inputs. Scope and redistribution clearance are pending.",
            "Source " + rev, "Site " + product["site"], "Go " + product["go"]]
    for scope, name, version, declared, files in components(root, data["reviewInputs"]):
        title = f"{name} {version} ({scope})"
        text.append("\n" + title)
        texts = {}
        for path in files:
            if not path.is_file() or path.is_symlink() or not path.stat().st_size:
                raise ValueError(f"Missing notice: {title}")
            raw = path.read_bytes()
            texts[path.name] = sha256(raw).hexdigest()
            text.append(f"\n--- {path.name} ---\n" + raw.decode())
        rows.append(dict(scope=scope, name=name, version=version, declared=declared, notices=texts))
    missing = [] if any(row["scope"] == "Rust toolchain" for row in rows) else ["Rust library COPYRIGHT"]
    if product != json.loads(run("node", "--input-type=module", "-e", expected)):
        raise ValueError("The installed files changed while collecting notices")
    body = ("\n".join(text) + "\n").encode()
    details = dict(source=rev, reviewOnly=True, product=product, components=rows,
                   missing=missing, noticesSha256=sha256(body).hexdigest())
    check_tree()
    preview.write_outputs(root / "dist/open-source", {
        "kkwari-components.json": (json.dumps(details, indent=2) + "\n").encode(),
        "kkwari-dependency-notices.txt": body,
    })
    print(json.dumps(dict(source=rev, entries=len(rows), missing=missing, reviewOnly=True)))


if __name__ == "__main__":
    collect()
