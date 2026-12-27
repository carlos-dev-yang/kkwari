"""Build the complete local development review, never a public release."""
import argparse
from hashlib import sha256
import io
import json
from pathlib import Path, PurePosixPath
import posixpath
import re
from urllib.parse import unquote, urlsplit
import zipfile

import preview

PREFIX = "kkwari-development-review"
MEDIA = "docs/open-source/media.json"
FOLDERS = set(".github adapters backend client docs engine evidence examples experiments "
              "node publication runtime scenarios scripts server studio tests web".split())
TOP = set(".gitignore AGENTS.md CODE_OF_CONDUCT.md CONTRIBUTING.md Cargo.lock Cargo.toml "
          "README.en.md README.ko.md README.md SECURITY.md THIRD_PARTY.md LICENSE NOTICE CHANGELOG.md "
          "kkwari relay package-lock.json package.json".split())
TYPES = set("css csv go html java js json jsx lock md mjs mod mts png py rs sum svg "
            "swift toml ts txt vue webp yml".split())


def check_paths(names):
    # Every path component must have a single spelling and a single role
    # (file or directory) whether extracted on Linux or macOS.
    components = {}
    for name in names:
        path = PurePosixPath(name)
        parts = path.parts
        if (not parts or path.is_absolute() or str(path) != name
                or any(not re.fullmatch(r"[\w.-]+", p, re.ASCII) or p.endswith(".")
                       or p.casefold() in {"node_modules", "target", "dist", "__pycache__"}
                       or p.startswith(".") and not (
                           (idx == 0 and p == ".github") or
                           (name in {".gitignore", "docs/standards/.gitignore"} and p == ".gitignore"))
                       or re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM\d|LPT\d)(?:\..*)?", p, re.I)
                       for idx, p in enumerate(parts))):
            raise ValueError(f"Invalid or duplicate project path: {name}")
        for length in range(1, len(parts) + 1):
            component = "/".join(parts[:length])
            key = component.casefold()
            directory = length < len(parts)
            if key in components and (not directory or components[key] != (component, True)):
                raise ValueError(f"Ambiguous file or directory: {component}")
            components[key] = (component, directory)
        if name in TOP or name in {"docs/standards/.gitignore", "examples/club/LICENSE"}:
            continue
        framework = parts[:2] == ("packages", "kkwari") and len(parts) > 2
        if (parts[0] not in FOLDERS and not framework) or path.suffix[1:] not in TYPES:
            raise ValueError(f"Review new directory or file type: {name}")


def check_contents(files):
    records = json.loads(files[MEDIA])
    media = {s for s in files if s.endswith((".webp", ".svg", ".png"))}
    if set(records) != media:
        raise ValueError(f"Review media changes: {sorted(set(records) ^ media)}")
    private = re.compile(rb"-----BEGIN (?:[A-Z\d]+ )*PRIVATE KEY-----|/(?:Users|home)/[^/\s]+/"
                         rb"|(?i:[a-z]:[\\/]users[\\/][^\\/\s]+[\\/])"
                         rb"|(?i:https?://[^:/\s@]+:[^/\s@]+@)"
                         rb"|(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}")
    for name, data in files.items():
        if name in media:
            record = records[name]
            if (record["sha256"] != sha256(data).hexdigest()
                    or not re.fullmatch("[0-9a-f]{40}", record["commit"])):
                raise ValueError(f"Media differs from reviewed input: {name}")
            if name.endswith(".webp"):
                if (record["kind"] != "generated-image" or not record["cwebp"]
                        or not re.fullmatch("[0-9a-f]{64}", record["sourcePngSha256"])
                        or data[:4] != b"RIFF" or data[8:12] != b"WEBP"):
                    raise ValueError(f"Missing WebP origin: {name}")
                continue
            if name.endswith(".png"):
                if record["kind"] != "controller-capture" or not data.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise ValueError(f"Missing capture origin: {name}")
                continue
            if record["kind"] not in {"local-vector", "brand"}:
                raise ValueError(f"Missing vector origin: {name}")
        if b"\0" in data or private.search(data):
            raise ValueError(f"Review binary or local data in {name}")
        data.decode("utf-8")


def check_docs(files):
    """Check inline Markdown paths in the snapshot, never the checkout or network."""
    directories = {str(p) for name in files for p in PurePosixPath(name).parents}
    count = 0
    for name, content in files.items():
        # Relative links in source-review templates are checked after extraction.
        if not name.endswith(".md") or name.startswith("scripts/open-source/templates/"):
            continue
        source = content.decode()
        for link in re.findall(r"\]\(<?([^>\s)]+)>?\)", source):
            url = urlsplit(link)
            if url.scheme in {"http", "https", "mailto"}:
                continue
            target = (posixpath.normpath(posixpath.join(posixpath.dirname(name), unquote(url.path)))
                      if url.path else name)
            if url.scheme or url.netloc or target not in files and target not in directories:
                raise ValueError(f"Missing project link: {name} -> {link}")
            if url.fragment and target.endswith(".md") and target in files:
                titles = re.findall(r"^#+ (.+)$", files[target].decode(), re.M)
                anchors = {re.sub(r"[^\w -]", "", t.lower()).replace(" ", "-") for t in titles}
                if unquote(url.fragment) not in anchors:
                    raise ValueError(f"Missing section: {name} -> {link}")
            count += 1
    return count


def encode(files, modes):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, body in sorted(files.items()):
            info = zipfile.ZipInfo(PREFIX + "/" + name)
            info.create_system = 3
            info.external_attr = int(modes[name], 8) << 16
            archive.writestr(info, body)
    return stream.getvalue()


def check_archive(data, files, modes):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if archive.namelist() != [PREFIX + "/" + name for name in sorted(files)]:
            raise ValueError("Unexpected development review paths")
        for name, body in files.items():
            item = archive.getinfo(PREFIX + "/" + name)
            if archive.read(item) != body or item.external_attr >> 16 != int(modes[name], 8):
                raise ValueError(f"Review differs from the selected commit: {name}")


def build(commit, output):
    entries = preview.tree(commit)
    check_paths(entries)
    files = preview.blobs(entries, entries)
    modes = {name: mode for name, (mode, _) in entries.items()}
    for tool in ["checkout.py", "preview.py"]:
        name = "scripts/open-source/" + tool
        if files[name] != (preview.ROOT / name).read_bytes():
            raise ValueError(f"Run the committed generator: {name}")
    for entry in ["kkwari", "relay"]:
        if modes.get(entry) != "100755":
            raise ValueError(f"Missing executable: {entry}")
    check_contents(files)
    links = check_docs(files)
    data = encode(files, modes)
    check_archive(data, files, modes)
    digest = sha256(data).hexdigest()
    meta = {"source": commit, "reviewOnly": True, "files": len(files), "localLinks": links,
            "sha256": digest, "bytes": len(data)}
    name = PREFIX + ".zip"
    preview.write_outputs(output, {
        name: data,
        name + ".sha256": f"{digest}  {name}\n".encode(),
        PREFIX + ".json": (json.dumps(meta, indent=2) + "\n").encode(),
    })
    return meta


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD")
    parser.add_argument("--output", type=Path, default=preview.ROOT / "dist/open-source")
    args = parser.parse_args()
    print(json.dumps(build(preview.resolve(args.ref), args.output)))
