"""Build a local kkwari source review ZIP from one committed allowlist."""
import argparse
import csv
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PREFIX = "kkwari-source-review"
GENERATOR = "scripts/open-source/preview.py"
MANIFEST = "scripts/open-source/files.txt"
TEMPLATES = {
    "README.md": "scripts/open-source/templates/README.md",
    "CONTRIBUTING.md": "scripts/open-source/templates/CONTRIBUTING.md",
    "node/usage.mjs": "scripts/open-source/usage.mjs",
}
GENERATED = {"package.json", "review.txt", *(name.casefold() for name in TEMPLATES)}
DEVICE = re.compile(r"(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)", re.ASCII | re.I)
SOURCE_ROOTS = {"adapters", "backend", "engine", "examples", "node", "publication",
                "runtime", "scenarios", "scripts", "tests"}


def output_folder(output, names):
    """Reject aliases before opening any member of a review set."""
    folder = Path.cwd() / output
    # The OS supplies these links even for a fresh mktemp -d on macOS.
    if sys.platform == "darwin" and folder.parts[1:2] in {("tmp",), ("var",)}:
        folder = Path("/private") / folder.relative_to("/")
    if ".." in folder.parts or folder.resolve() != folder:
        raise ValueError(f"Expected an ordinary output directory: {output}")
    wanted = {}
    for name in names:
        if (not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*[a-zA-Z0-9]", name)
                or DEVICE.match(name) or name.casefold() in wanted):
            raise ValueError(f"Invalid or ambiguous review filename: {name}")
        wanted[name.casefold()] = name
    if folder.is_dir():
        for path in folder.iterdir():
            name = wanted.get(path.name.casefold())
            if name and (name != path.name or path.is_symlink() or not path.is_file()
                         or path.stat().st_nlink != 1):
                raise ValueError(f"Expected an ordinary review file: {path}")
    return folder


def write_outputs(output, payloads):
    """Stage the whole set and replace only the named files. Keep sibling kits."""
    folder = output_folder(output, payloads)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".review-", dir=folder) as staging:
        for name, data in payloads.items():
            (Path(staging) / name).write_bytes(data)
        for name in payloads:
            (Path(staging) / name).replace(folder / name)


def git(*args, data=None):
    # A ZIP may sit inside an unrelated clean checkout. Never inherit its
    # HEAD or a caller's Git directory, worktree, alternate index or objects.
    marker = ROOT / ".git"
    message = "Review tools require the original Git checkout at the project root"
    if marker.is_symlink() or not (marker.is_dir() or marker.is_file()):
        raise ValueError(message)
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    command = ["git", "--no-replace-objects"]
    top = subprocess.run([*command, "rev-parse", "--show-toplevel"], cwd=ROOT, env=env, capture_output=True)
    if top.returncode or Path(os.fsdecode(top.stdout.rstrip(b"\n"))).resolve() != ROOT:
        raise ValueError(message)
    return subprocess.check_output([*command, *args], cwd=ROOT, env=env, input=data)


def resolve(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()


def tree(commit):
    entries = {}
    for item in git("ls-tree", "-rz", "--full-tree", commit).split(b"\0"):
        if item:
            metadata, name = item.decode().split("\t", 1)
            mode, _, oid = metadata.split()
            entries[name] = mode, oid
    return entries


def blobs(entries, names):
    """Read selected regular files by object ID, ignoring local export filters."""
    names = sorted(names)
    ids = []
    for name in names:
        if name not in entries or entries[name][0] not in {"100644", "100755"}:
            raise ValueError(f"Missing or non-regular committed file: {name}")
        ids.append(entries[name][1] + "\n")
    stream = io.BytesIO(git("cat-file", "--batch", data="".join(ids).encode()))
    files = {}
    for name in names:
        oid, kind, size = stream.readline().decode().split()
        if oid != entries[name][1] or kind != "blob":
            raise ValueError(f"Invalid Git object for {name}")
        files[name] = stream.read(int(size))
        if stream.read(1) != b"\n":
            raise ValueError(f"Truncated Git object for {name}")
    return files


def allowlist(data):
    paths = set()
    seen = set(GENERATED)
    for line in data.decode().splitlines():
        fields = line.partition("#")[0].split()
        if not fields:
            continue
        folder, *names = fields
        if not names or (folder != "." and not re.fullmatch(r"[a-z0-9_-]+(?:/[a-z0-9_-]+)*", folder)):
            raise ValueError(f"Invalid allowlist row: {line}")
        parts = folder.split("/")
        if (parts[0] not in SOURCE_ROOTS | {"."} or {"node_modules", "target", "dist", "__pycache__"} & set(parts)
                or any(DEVICE.match(part) for part in parts)
                or (parts[0] == "publication" and parts[:2] != ["publication", "compiler"])
                or tuple(parts[:2]) in {("backend", "folio"), ("examples", "folio"), ("scripts", "client")}):
            raise ValueError(f"Directory outside the source kit: {folder}")
        for name in names:
            path = str(PurePosixPath(folder, name))
            special = folder == "." and name in {".gitignore", "LICENSE", "kkwari"}
            source = re.fullmatch(r"[\w-][\w.-]*\.(?:html|json|lock|md|mjs|rs|toml|txt)", name, re.ASCII)
            if not (source or special) or DEVICE.match(name) or name.casefold() == "package.json":
                raise ValueError(f"Invalid source path: {path}")
            if path.casefold() in seen:
                raise ValueError(f"Duplicate source path: {path}")
            seen.add(path.casefold())
            paths.add(path)
    return paths


def launcher(content, names):
    # The review kit excludes the document host, app and full-checkout fallback.
    text = content.decode()
    for remove in ("import { existsSync } from 'node:fs'\n",
                   "import { root } from './node/paths.mjs'\n",
                   "else if (cmd === 'docs') await import('./scripts/publication.mjs')\n",
                   "else if (cmd === 'ui') await import('./scripts/client/author.mjs')\n"):
        if text.count(remove) != 1:
            raise ValueError("Review the changes to the source launcher")
        text = text.replace(remove, "")
    fallback = "} else if (!existsSync(root + 'dist/contract.json')) {"
    if text.count(fallback) != 1:
        raise ValueError("Review the launcher fallback")
    text = text.split(fallback)[0] + """} else {
  console.error(JSON.stringify({ error: 'COMMAND_UNAVAILABLE', hint: './kkwari help' }))
  process.exitCode = 1
}
"""
    imports = re.findall(r"""(?:from\s+|import\()['"]\./([^'"]+)""", text)
    if set(imports) - names:
        raise ValueError("A launcher import is missing from the source allowlist")
    return text.encode()


def review_files(commit):
    entries = tree(commit)
    control = blobs(entries, [GENERATOR, MANIFEST, "package.json", *TEMPLATES.values()])
    if control[GENERATOR] != Path(__file__).read_bytes():
        raise ValueError("preview.py differs from the selected commit. Use its committed generator.")
    paths = allowlist(control[MANIFEST])
    files = blobs(entries, paths)
    if "kkwari" not in paths or entries["kkwari"][0] != "100755":
        raise ValueError("The source kit needs the executable kkwari launcher")
    origins = {path: path for path in paths}
    for name, original in TEMPLATES.items():
        files[name] = control[original]
        origins[name] = original
    files["kkwari"] = launcher(files["kkwari"], files.keys())
    origins["kkwari"] = f"kkwari + {GENERATOR}"
    metadata = json.loads(control["package.json"])
    if metadata["private"] is not True or metadata["license"] != "MIT":
        raise ValueError("Review the license and publication status before changing the source kit")
    package = {
        "name": PREFIX, "version": metadata["version"], "private": True, "license": "MIT",
        "type": "module", "engines": {"node": metadata["engines"]["node"]},
        "scripts": {
            "check": "cargo test --workspace --locked && ./kkwari check --brief && "
                     "./kkwari view vote --check && node examples/quickstart/verify.mjs",
            "examples": "node scripts/examples.mjs && node scripts/open-source/check-static.mjs",
            "verify": "npm run check && npm run examples",
        },
    }
    files["package.json"] = (json.dumps(package, indent=2) + "\n").encode()
    files["REVIEW.txt"] = (
        f"kkwari {package['version']} source review at {commit}\n"
        "Release blocked. MIT applies to original code and guides. Confirm private reporting channels and external publication separately.\n"
        "This local review copy grants no distribution rights.\n"
        "The CLI, help, README and npm scripts target only the included sources.\n"
        "The full browser app, Go service, publication host and media are excluded.\n"
    ).encode()
    origins["package.json"] = origins["REVIEW.txt"] = f"package.json + {GENERATOR}"
    for path, content in files.items():
        if b"\0" in content:
            raise ValueError(f"Binary content in {path}")
        content.decode("utf-8")
    return files, origins


def artifacts(commit):
    files, origins = review_files(commit)
    data = io.BytesIO()
    manifest = io.StringIO()
    writer = csv.writer(manifest, lineterminator="\n")
    writer.writerow(["path", "source", "sha256", "bytes", "origin"])
    # Store UTF-8 sources verbatim so zlib versions cannot change the digest.
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, content in sorted(files.items()):
            info = zipfile.ZipInfo(f"{PREFIX}/{name}", (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name == "kkwari" else 0o100644) << 16
            archive.writestr(info, content)
            writer.writerow([name, commit, hashlib.sha256(content).hexdigest(), len(content), origins[name]])
    body = data.getvalue()
    digest = hashlib.sha256(body).hexdigest()
    return {
        PREFIX + ".zip": body,
        PREFIX + ".zip.sha256": f"{digest}  {PREFIX}.zip\n".encode(),
        PREFIX + ".files.csv": manifest.getvalue().encode(),
    }


def build(commit, output):
    result = artifacts(commit)
    write_outputs(output, result)
    name = PREFIX + ".zip"
    body = result[name]
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        path = Path(output) / name
        return {"source": commit, "archive": str(path), "files": len(archive.namelist()),
                "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest(),
                "release": "blocked"}


def checked_archive(commit, folder):
    """Require the exact ZIP, checksum and provenance rebuilt from this commit."""
    expected_files = artifacts(commit)
    folder = output_folder(folder, expected_files)
    for name, expected in expected_files.items():
        path = folder / name
        if not path.is_file() or path.is_symlink() or path.read_bytes() != expected:
            raise ValueError(f"Missing or mismatched {name} for {commit}")
    # Extraction and reporting must use the same bytes that were compared.
    return expected_files[PREFIX + ".zip"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Commit containing the complete review inputs")
    parser.add_argument("--output", type=Path, default=ROOT / "dist/open-source")
    args = parser.parse_args()
    print(json.dumps(build(resolve(args.ref), args.output)))
