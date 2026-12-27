"""Create the private, installable Print Club source ZIP without Git or npm."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "examples/club"
PACKAGE = "kkwari-0.4.0.tgz"
VENDOR = "vendor/" + PACKAGE
LOCK = "package-lock.json"
DOCS = {"README.md", "README.ko.md"}
GENERATED = {"node_modules", "engine", ".kkwari", "dist"}


def sources():
    """Keep the reviewed paths explicit, including the app's own examples."""
    names = {"LICENSE", "package.json", "host.json", "setup.mjs", "workflows/README.md"}
    names.update("web/" + n for n in (
        "README.md app.mjs gallery.mjs index.html market.mjs prints.webp pulse.mjs social.mjs style.css ui.mjs"
    ).split())
    names.update("server/" + n for n in (
        "acceptance.md assets.go domain.go domain_gallery.go domain_market.go domain_pulse.go domain_social.go "
        "domain_store.go domain_test.go effects_test.go go.mod go.sum main.go main_test.go server.go "
        "server_test.go streams.go streams_test.go wire.go wire_test.go"
    ).split())
    for module, cases in {
        "gallery": "audit change closed curator lost malformed offline read reject status",
        "market": "clear error free history-offline history lost offline order read reject review revoked",
        "pulse": "cycle malformed offline read reject window",
        "social": "lost offline read reject sort thread",
    }.items():
        prefix = f"workflows/{module}/"
        names.update(prefix + n for n in ("contract.json", "mod.rs", "views.json"))
        names.add(prefix + ("fixture.json" if module == "pulse" else "fixture.mjs"))
        names.update(prefix + "cases/" + n + ".json" for n in cases.split())
    return names | {"workflows/market/history.rs"}


def require(ok, detail):
    if not ok:
        raise ValueError(str(detail))


def direct(path):
    path = Path.cwd() / path
    if sys.platform == "darwin" and path.parts[1:2] in {("tmp",), ("var",)}:
        path = Path("/private") / path.relative_to("/")
    normalized = Path(os.path.abspath(path))
    require(normalized == path.resolve(), f"Linked path: {path}")
    return normalized


def ordinary(path):
    require(not path.is_symlink() and path.is_file() and path.stat().st_nlink == 1, f"Expected a regular file: {path}")
    return path.read_bytes()


def snapshot(root, expected, assembled=False):
    """Walk only expected directories. No traversal of build or package caches."""
    directories = {str(p) for name in expected for p in Path(name).parents}
    contents = {}
    for folder in sorted(directories):
        path = root / folder
        require(not path.is_symlink() and path.is_dir(), f"Expected directory: {path}")
        for entry in path.iterdir():
            name = entry.relative_to(root).as_posix()
            if name in directories or (assembled and name in GENERATED):
                require(not entry.is_symlink() and entry.is_dir(), f"Expected directory: {entry}")
            elif name == ".gitignore" or (assembled and name == "club"):
                require(not entry.is_symlink() and entry.is_file(), f"Unexpected link: {entry}")
            else:
                require(name in expected, f"Unexpected file: {entry}")
                contents[name] = ordinary(entry)
    require(contents.keys() == expected, f"Missing sources: {sorted(expected - contents.keys())}")
    return contents


def parse(data):
    def unique(pairs):
        result = dict(pairs)
        require(len(pairs) == len(result), "Duplicate JSON key")
        return result

    value = json.loads(data, object_pairs_hook=unique)
    require(isinstance(value, dict), "Expected a JSON object")
    return value


def verify_install(files):
    archive = files[VENDOR]
    require(archive == ordinary(direct(ROOT / "dist/framework" / PACKAGE)), "Different framework packages")
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        names = set()
        for entry in tar:
            name = entry.name
            require(entry.isfile() and re.fullmatch(r"package/(?:[\w-]+/)*[\w-]+(?:\.[\w-]+)*", name)
                    and name.casefold() not in names, f"Unexpected npm member: {name}")
            names.add(name.casefold())
        kit = parse(tar.extractfile("package/package.json").read())
        require("package/license" in names and tar.extractfile("package/LICENSE").read() == files["LICENSE"],
                "Different MIT notices")
    require(kit["name"] == "kkwari" and kit["private"] is True and kit["version"] == "0.4.0"
            and not kit.get("scripts"), "Expected private kkwari 0.4.0")
    pkg = parse(files["package.json"])
    require(pkg["name"] == "print-club" and pkg["private"] is True
            and pkg["devDependencies"] == {"kkwari": "file:" + VENDOR}
            and not pkg.get("peerDependencies"), "Expected the private Print Club app")
    for manifest in (kit, pkg):
        require(manifest.get("license") == "MIT", "Expected MIT metadata")
        require(not any(manifest.get(key) for key in ("dependencies", "optionalDependencies",
                    "bundleDependencies", "bundledDependencies", "peerDependencies", "peerDependenciesMeta",
                    "workspaces", "overrides")),
                "Unexpected npm dependency")
    root = {k: pkg[k] for k in ("name", "version", "license", "engines", "devDependencies")}
    entry = {k: kit[k] for k in ("version", "license", "engines", "bin")
             if k in kit}
    entry.update(dev=True, resolved="file:" + VENDOR,
                 integrity="sha512-" + base64.b64encode(hashlib.sha512(archive).digest()).decode("ascii"))
    lock = {"name": pkg["name"], "version": pkg["version"], "lockfileVersion": 3, "requires": True,
            "packages": {"": root, "node_modules/kkwari": entry}}
    require(json.dumps(parse(files[LOCK]), sort_keys=True) == json.dumps(lock, sort_keys=True),
            "package-lock.json does not match the app and local archive")


def collect(app):
    names = sources()
    # Documentation may be completed after an isolated build. Always ship the
    # source pair together and check any copy present at installation time.
    source = direct(SOURCE)
    docs = DOCS.intersection(os.listdir(source))
    copied = DOCS.intersection(os.listdir(app))
    require((not docs or docs == DOCS) and (not copied or copied == docs), "Incomplete README pair")
    files = snapshot(source, names | docs)
    installed = snapshot(app, names | copied | {LOCK, VENDOR}, assembled=True)
    for name in sorted(names | copied):
        require(installed[name] == files[name], f"Different app source: {name}")
    if (app / "engine").exists():
        require(ordinary(app / "engine/host.json") == files["host.json"], "Different engine/host.json")
        features = {n[len("workflows/"):]: b for n, b in files.items()
                    if n.startswith("workflows/") and n.count("/") > 1}
        require(snapshot(app / "engine/features", set(features)) == features, "Different engine/features")
    for name, data in files.items():
        require(not re.search(rb"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----", data), f"Private key: {name}")
        if name == "web/prints.webp":
            require(data[:4] == b"RIFF" and data[8:12] == b"WEBP"
                    and int.from_bytes(data[4:8], "little") == len(data) - 8, f"Invalid image: {name}")
        else:
            require(b"\0" not in data, f"Unexpected binary: {name}")
            data.decode("utf-8")
    files.update({LOCK: installed[LOCK], VENDOR: installed[VENDOR]})
    verify_install(files)
    return files


def create(app, output):
    app, output = direct(app), direct(output)
    require(ROOT not in app.parents and app != ROOT, "Use an external assembled app")
    require(app not in output.parents and SOURCE not in output.parents, "Output overlaps the input")
    require(not os.path.lexists(output) and all(p.name.casefold() != output.name.casefold()
                                               for p in output.parent.iterdir()), "Choose a new output file")
    files = collect(app)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".club-") as folder:
        staged = Path(folder) / "print-club.zip"
        with zipfile.ZipFile(staged, "x", compression=zipfile.ZIP_STORED) as archive:
            for name, body in sorted(files.items()):
                info = zipfile.ZipInfo("print-club/" + name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, body)
        data = staged.read_bytes()
        require(collect(app) == files, "Inputs changed while packing")
        os.link(staged, output)  # Exclusive publication even if another writer wins during assembly.
    return {"ok": True, "file": str(output), "files": len(files), "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(), "reviewOnly": True, "release": "blocked"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(create(args.app, args.output), ensure_ascii=False))
    except (EOFError, KeyError, OSError, ValueError, RuntimeError, tarfile.TarError) as error:
        sys.exit(f"Cannot create Print Club archive: {error}")
