"""Review dependencies and tracked media of the same commit as a local source ZIP."""
import argparse
from collections import Counter
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

import preview

LOCKS = ("package-lock.json", "docs/standards/package-lock.json")
GO = ("backend/folio/go.mod", "backend/folio/go.sum")
CLUB_GO = ("examples/club/server/go.mod", "examples/club/server/go.sum")


def go_files(entries):
    """Keep pre-Club commits reviewable without overlooking partial manifests."""
    if not any(name.startswith("examples/club/server/") for name in entries):
        return GO
    if not all(name in entries for name in CLUB_GO):
        raise ValueError("Incomplete Print Club Go module")
    return GO + CLUB_GO


def run(*args, cwd):
    return subprocess.check_output(args, cwd=cwd, text=True,
                                   env={**os.environ, "GOPROXY": "off", "GOWORK": "off",
                                        "GOTOOLCHAIN": "local", "GOFLAGS": ""})


def dependencies(root):
    for file in LOCKS:
        packages = json.loads((root / file).read_bytes())["packages"]
        direct = set(packages[""].get("dependencies", {}))
        dev = set(packages[""].get("devDependencies", {}))
        for path, item in packages.items():
            if not path:
                continue
            name = item.get("name", path.split("node_modules/")[-1])
            category = "transitive"
            if path == f"node_modules/{name}":
                if name in direct:
                    category = "direct"
                elif name in dev:
                    category = "direct dev"
            yield file, name, item["version"], category, item.get("license") or "REVIEW", path

    metadata = json.loads(run("cargo", "metadata", "--locked", "--offline", "--format-version=1", cwd=root))
    direct = {dep["name"] for pkg in metadata["packages"] if pkg["id"] in metadata["workspace_members"]
              for dep in pkg["dependencies"]}
    for package in metadata["packages"]:
        if package["id"] in metadata["workspace_members"]:
            continue
        kind = "direct" if package["name"] in direct else "transitive"
        yield ("Cargo.lock", package["name"], package["version"], kind,
               package["license"] or "REVIEW", "cargo metadata")

    yield from go_dependencies(root, GO[0])
    if (root / CLUB_GO[0]).is_file():
        yield from go_dependencies(root, CLUB_GO[0])


def go_dependencies(root, manifest):
    modules = run("go", "list", "-mod=readonly", "-m", "-json", "all", cwd=(root / manifest).parent)
    while modules.strip():
        module, end = json.JSONDecoder().raw_decode(modules.lstrip())
        modules = modules.lstrip()[end:]
        if module.get("Main"):
            continue
        license_id = "REVIEW"
        path = module["Path"]
        # The reviewed v1.5.3 LICENSE has two redistribution clauses. A new
        # module, altered notice or missing cache requires a fresh review.
        notice = Path(module["Dir"]) / "LICENSE" if module.get("Dir") else None
        if (path == "github.com/gorilla/websocket" and module.get("Version") == "v1.5.3"
                and not module.get("Replace") and notice and notice.is_file()
                and hashlib.sha256(notice.read_bytes()).hexdigest()
                == "2be1b548b0387ca8948e1bb9434e709126904d15f622cc2d0d8e7f186e4d122d"):
            license_id = "BSD-2-Clause"
        kind = "transitive" if module.get("Indirect") else "direct"
        yield manifest, path, module.get("Version", ""), kind, license_id, "module LICENSE"


def media(entries, members):
    suffixes = {".avif", ".gif", ".ico", ".jpeg", ".jpg", ".mp3", ".mp4", ".mov", ".ogg",
                ".otf", ".pdf", ".png", ".svg", ".ttf", ".wav", ".webm", ".webp", ".woff",
                ".woff2", ".zip"}
    paths = {name for name in entries if Path(name).suffix.lower() in suffixes}
    if paths & members:
        raise ValueError(f"Media in source review: {sorted(paths & members)}")
    for name, data in preview.blobs(entries, paths).items():
        yield name, hashlib.sha256(data).hexdigest(), "excluded", "review rights and redistribution"


def table(commit, heading, rows):
    stream = io.StringIO()
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow([*heading, "source"])
    writer.writerows((*row, commit) for row in sorted(rows))
    return stream.getvalue().encode()


def inventory(commit, output):
    archive = preview.checked_archive(commit, output)
    entries = preview.tree(commit)
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(io.BytesIO(archive)) as package:
        members = {name.partition("/")[2] for name in package.namelist()}
        assets = list(media(entries, members))
        package.extractall(temp)
        root = Path(temp) / preview.PREFIX
        for name, data in preview.blobs(entries, [*LOCKS, *go_files(entries)]).items():
            path = root / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(data)
        packages = list(dependencies(root))
    preview.write_outputs(output, {
        "dependencies.csv": table(commit, ["manifest", "name", "version", "scope", "license", "evidence"], packages),
        "media.csv": table(commit, ["path", "sha256", "source_review_zip", "next_step"], assets),
    })
    return {"source": commit, "entries": Counter(r[0] for r in packages),
            "tracked_media": len(assets), "excluded_media": len(assets),
            "unknown_licenses": [r[1] for r in packages if r[4] == "REVIEW"], "release": "blocked"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD")
    parser.add_argument("--output", type=Path, default=preview.ROOT / "dist/open-source",
                        help="Directory containing the candidate ZIP and sidecars")
    args = parser.parse_args()
    print(json.dumps(inventory(preview.resolve(args.ref), args.output)))
