"""Make a run-only local ZIP from the trusted build that passed the browser check."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

from archive import ROOT, collect, direct, ordinary, parse, require
from review import check, verify

sys.path.insert(0, str(ROOT / "scripts/open-source"))
from components import go_components, rust_components


def digest(data):
    return sha256(data).hexdigest()


def notices(app):
    # The generated compiler is part of the same private installation. Cargo
    # excludes it from [workspace] so a consumer may embed the Rust library.
    engine = app / "engine"
    records = [
        *go_components(app / "server", app / "club"),
        *rust_components(engine, internal=[engine / "compiler/Cargo.toml"]),
    ]
    require(any(row[0] == "Rust toolchain" for row in records), "Missing Rust library copyright")
    lines = ["Print Club | local review only. Build inputs included. Redistribution approval pending."]
    for scope, name, version, _, files in records:
        lines.append(f"\n{name} {version} ({scope})")
        for path in files:
            require(not path.is_symlink() and path.is_file() and path.stat().st_size, path.name)
            lines.append(f"--- {path.name} ---\n" + path.read_text(encoding="utf-8"))
    return "\n".join(lines).encode()


def inputs(app, review):
    product = verify(review)
    paths = Path(__file__).with_name("runtime-files.txt").read_text().split()
    files = {}
    for name in sorted(paths):
        require(name.startswith(("web/", "dist/kkwari/")) and name not in files, name)
        files[name] = ordinary(direct(app / name))
    rows = [[name, digest(body)] for name, body in files.items()]
    expected = digest(json.dumps(rows, separators=(",", ":")).encode())
    files["club"] = ordinary(app / "club")
    wasm = files["dist/kkwari/engine.wasm"]
    source = files["dist/kkwari/binding.mjs"]
    prefix = b"export default "
    require(source.startswith(prefix), "Different binding format")
    binding = parse(source[len(prefix):].decode("utf-8"))
    build = binding.get("buildId")
    require(isinstance(build, str) and re.fullmatch("[a-f0-9]{64}", build), "Different binding build ID")
    require(wasm and binding.get("wasmSha256") == digest(wasm), "Different Wasm build")
    check(product, dict(assets=dict(files=len(rows), sha256=expected), goSha256=digest(files["club"]),
                        wasmBytes=len(wasm), wasmSha256=binding["wasmSha256"], buildId=build), "Different build")
    return files


def create(app, report, output):
    app, output = direct(app), direct(output)
    require(ROOT not in app.parents and app != ROOT, "Use an external assembled app")
    require(app not in output.parents and not os.path.lexists(output), "Choose a new output path")
    collect(app)
    files = inputs(app, parse(ordinary(direct(report))))
    files["LICENSE"] = ordinary(app / "LICENSE")
    files["THIRD-PARTY.txt"] = notices(app)
    files["README.txt"] = Path(__file__).with_name("run.txt").read_bytes()
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        staged = Path(folder) / "runtime.zip"
        with zipfile.ZipFile(staged, "x") as archive:
            for name, body in sorted(files.items()):
                info = zipfile.ZipInfo("print-club/" + name)
                info.create_system = 3
                info.external_attr = (0o100755 if name == "club" else 0o100644) << 16
                archive.writestr(info, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        data = staged.read_bytes()
        os.link(staged, output)
    return {"ok": True, "reviewOnly": True, "files": len(files), "bytes": len(data), "sha256": digest(data)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(create(args.app, args.report, args.output)))
    except ValueError as error:
        sys.exit(f"Cannot create Print Club runtime ({error})")
