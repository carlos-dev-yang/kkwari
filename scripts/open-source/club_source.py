"""Build the photo-free Print Club source companion to the 0.4.0 framework ZIP."""
import argparse
import csv
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import sys
import zipfile

import checkout
import preview

sys.path.insert(0, str(preview.ROOT / "scripts"))
from club import archive

NAME = "kkwari-0.4.0-club-source"
APP = "examples/club/"
TEMPLATES = "scripts/open-source/club-source/"
TOOLS = ["scripts/open-source/club_source.py", "scripts/open-source/preview.py",
         "scripts/open-source/checkout.py", "scripts/club/archive.py"]
MANIFEST = "packages/kkwari/manifest.json"
RUN = """rustup target add wasm32-unknown-unknown
(cd ../kkwari-0.4.0-source-candidate && npm run pack:framework)
mkdir -p vendor
cp ../kkwari-0.4.0-source-candidate/dist/framework/kkwari-0.4.0.tgz vendor/
npm install --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
(cd server && go test ./...)
npm run server
npm start"""


def without_photo(files, styles):
    """Match each reviewed fragment exactly once. Leave JS and all workflow sources alone."""
    def edit(name, old, new=""):
        if files[name].count(old.encode()) != 1:
            raise ValueError(f"Review the photo references in {name}")
        files[name] = files[name].replace(old.encode(), new.encode())

    edit("server/assets.go", '"gallery.mjs", "prints.webp",', '"gallery.mjs",')
    edit("server/assets.go", '".wasm": "application/wasm", ".webp": "image/webp",', '".wasm": "application/wasm",')
    edit("server/main_test.go", "gallery.mjs prints.webp README.md", "gallery.mjs README.md")
    edit("server/main_test.go", '"/prints.webp": "image/webp", "/kkwari/flows.mjs"', '"/kkwari/flows.mjs"')
    sheet = '\n'.join(f'        <span class="art" data-sku="{sku}"></span>'
                      for sku in ("blue", "coast", "sun", "forest", "ink", "lemon"))
    edit("web/index.html", '<img src="/prints.webp" width="1536" height="1024" '
         'alt="벽에 걸린 식물, 바다, 노을, 숲, 먹과 레몬 프린트 여섯 점">',
         '<div class="sheet" aria-hidden="true">\n' + sheet + '\n      </div>')
    css = "web/style.css"
    edit(css, ".entry img { width: 100%; height: auto; display: block }\n")
    edit(css, ".entry img { aspect-ratio: 3 / 1; object-fit: cover; object-position: top }",
         ".sheet .art:nth-child(n+4) { display: none }")
    edit(css, """/* A single, locally supplied sheet of six prints. Each detail uses the same crop. */
.art {
  display: block; width: 100%; aspect-ratio: 1; flex: none;
  background: #f0ece7 url(/prints.webp) no-repeat 0 0 / 300% 200%;
}
.art[data-sku=coast] { background-position: 50% 0 }
.art[data-sku=sun] { background-position: 100% 0 }
.art[data-sku=forest] { background-position: 0 100% }
.art[data-sku=ink] { background-position: 50% 100% }
.art[data-sku=lemon] { background-position: 100% 100% }
""", styles.decode())
    edit(css, """.products .art { aspect-ratio: 1.12; background-size: 300% 224% }
.products .art:is([data-sku=blue], [data-sku=coast], [data-sku=sun]) { background-position-y: 2% }
.products .art:is([data-sku=forest], [data-sku=ink], [data-sku=lemon]) { background-position-y: 92.5% }""",
         ".products .art { aspect-ratio: 1.12 }")


def source_files(commit):
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Expected a resolved commit")
    entries = preview.tree(commit)
    controls = preview.blobs(entries, [*TOOLS, "LICENSE", MANIFEST])
    for path in TOOLS:
        if controls[path] != (preview.ROOT / path).read_bytes():
            raise ValueError(f"Use the committed generator: {path}")

    # web/README.md describes the original photo and checkout-only QA scripts.
    names = archive.sources() - {"web/prints.webp", "web/README.md"}
    origins = {name: APP + name for name in names}
    checkout.check_paths(origins.values())
    originals = preview.blobs(entries, origins.values())
    files = {name: originals[path] for name, path in origins.items()}
    meta, pkg = archive.parse(controls[MANIFEST]), archive.parse(files["package.json"])
    if (files["LICENSE"] != controls["LICENSE"] or not files["LICENSE"].startswith(b"MIT License\n")
            or meta.get("name") != "kkwari" or meta.get("version") != "0.4.0" or pkg.get("name") != "print-club"
            or any(meta.get(k) for k in ("scripts", "dependencies", "devDependencies", "optionalDependencies",
                                          "bundleDependencies", "bundledDependencies",
                                          "peerDependencies", "peerDependenciesMeta"))
            or any(p.get("private") is not True or p.get("license") != "MIT" for p in (pkg, meta))
            or pkg.get("devDependencies") != {"kkwari": "file:vendor/kkwari-0.4.0.tgz"}
            or set(pkg) != {"name", "version", "private", "license", "type", "engines", "scripts", "devDependencies"}
            or set(pkg["scripts"]) != {"setup", "test", "build", "server", "start"}):
        raise ValueError("Review Print Club licensing and local installation")

    docs = {name: TEMPLATES + name[:-3] + ".txt" for name in (*archive.DOCS, "THIRD_PARTY.md")}
    css = TEMPLATES + "prints.css"
    templates = preview.blobs(entries, [css, *docs.values()])
    without_photo(files, templates[css])
    for name in names:
        if files[name] != originals[origins[name]]:
            origins[name] += " + " + TOOLS[0]
    origins["web/style.css"] += " + " + css
    for name, path in docs.items():
        if name in archive.DOCS and any(templates[path].count(key) != 1 for key in (b"@COMMIT@", b"@RUN@")):
            raise ValueError(f"Review installation instructions in {path}")
        files[name] = templates[path].replace(b"@COMMIT@", commit.encode()).replace(b"@RUN@", RUN.encode())
        origins[name] = path + (" + " + TOOLS[0] if files[name] != templates[path] else "")
    checkout.check_contents({**files, checkout.MEDIA: b"{}"})
    for name, data in files.items():
        if re.search(rb"\.(?:webp|jpe?g|png)\b|image/webp|data:image/|/(?:private/)?(?:tmp|var/folders)/"
                     rb"|npm_[A-Za-z0-9]{36,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16}", data, re.I):
            raise ValueError(f"Review media or local data in {name}")
    if re.search(rb"<(?:img|picture)\b", files["web/index.html"], re.I) or re.search(
            rb"\burl\s*\(|@import", files["web/style.css"], re.I):
        raise ValueError("The Print Club entry and prints use only HTML and CSS")
    checkout.check_docs(files)
    return files, origins


def artifacts(commit):
    files, origins = source_files(commit)
    data, rows = io.BytesIO(), io.StringIO()
    writer = csv.writer(rows, lineterminator="\n")
    writer.writerow(["path", "source", "sha256", "bytes", "origin"])
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_STORED) as dest:
        for name, body in sorted(files.items()):
            item = zipfile.ZipInfo(NAME + "/" + name)
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            dest.writestr(item, body)
            writer.writerow([name, commit, sha256(body).hexdigest(), len(body), origins[name]])
    body = data.getvalue()
    return {NAME + ".zip": body, NAME + ".files.csv": rows.getvalue().encode(),
            NAME + ".zip.sha256": f"{sha256(body).hexdigest()}  {NAME}.zip\n".encode()}


def summary(commit, payloads):
    body = payloads[NAME + ".zip"]
    with zipfile.ZipFile(io.BytesIO(body)) as source:
        return {"source": commit, "archive": NAME + ".zip", "files": len(source.namelist()),
                "bytes": len(body), "sha256": sha256(body).hexdigest(), "reviewOnly": True, "release": "blocked"}


def build(commit, output):
    payloads = artifacts(commit)
    preview.write_outputs(output, payloads)
    return summary(commit, payloads)


def verify(commit, output):
    payloads = artifacts(commit)
    folder = preview.output_folder(output, payloads)
    for name, data in payloads.items():
        path = folder / name
        if not path.is_file() or path.read_bytes() != data:
            raise ValueError(f"Missing or mismatched {name} for {commit}")
    return summary(commit, payloads)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD")
    parser.add_argument("--output", type=Path, default=preview.ROOT / "dist/open-source")
    parser.add_argument("--verify", action="store_true", help="Compare ZIP and provenance with the selected commit")
    args = parser.parse_args()
    print(json.dumps((verify if args.verify else build)(preview.resolve(args.ref), args.output)))
