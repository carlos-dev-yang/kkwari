"""Assemble or verify an unpublished, history-free MIT framework candidate from a trusted commit."""
import argparse
import csv
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import time
import zipfile

import checkout
import preview

MANIFEST = "packages/kkwari/manifest.json"
ALLOWLIST = "scripts/framework/files.txt"
BIN = "packages/kkwari/bin.mjs"
TOOLS = ["scripts/open-source/" + name + ".py" for name in ("candidate", "preview", "checkout")]
TEMPLATES = {
    "README.md": "README.txt", "README.ko.md": "README.ko.txt",
    "CONTRIBUTING.md": "CONTRIBUTING.txt", "THIRD_PARTY.md": "THIRD_PARTY.txt",
    "examples/README.md": "examples.txt", "examples/README.ko.md": "examples.ko.txt",
    "examples/acceptance/capacity.json": "capacity.json",
    "docs/architecture/README.md": "overview.txt", "docs/architecture/README.ko.md": "overview.ko.txt",
    "docs/authoring/README.md": "authoring.txt", "docs/authoring/README.ko.md": "authoring.ko.txt",
    "evidence/approval/README.md": "approval.txt", "evidence/approval/README.ko.md": "approval.ko.txt",
    "scripts/framework/verify-app.mjs": "verify-app.mjs",
    "scripts/framework/check-clients.mjs": "check-clients.mjs",
}
GUIDES = {
    "flows": ("packages/kkwari/sdk/flows.mjs", "Screen actions", "화면 동작"),
    "headless": ("packages/kkwari/headless.mjs", "JSON lines and MCP", "JSON 줄 입력과 MCP"),
    "rest": ("examples/rest/package.json", "Existing REST service", "기존 REST 서비스"),
}
REST = {"examples/rest/" + name for name in
        "index.html app.mjs style.css package.json server.mjs catalog.mjs reads.json "
        "stock/contract.json stock/mod.rs stock/fixture.json stock/views.json "
        "stock/cases/read.json stock/cases/retry.json stock/cases/inconsistent.json".split()}
# This is a frozen, reviewed study, independent of the package rebuilt today.
# The order is the record digest order in report.mjs. Never glob submissions.
EVIDENCE = "evidence/authoring/"
AUDIT = "experiments/authoring/"
RECORDS = [f"runs/{condition}-{n}.json" for condition in
           ("policy-js", "policy-kkwari", "feature-js", "feature-kkwari",
            "ui-controller", "ui-flows", "ui-screen") for n in range(1, 5)]
RECORDS += [f"merges/{arm}-{n}.json" for arm in ("js", "kkwari") for n in range(1, 5)]
STUDY = {*(EVIDENCE + name for name in [*RECORDS, "summary.json"]),
         *(AUDIT + name for name in ("plan.md", "report.mjs", "case-audit.mjs", "runner.mjs", "brief.mjs"))}
SUMMARY_SHA256 = "78fc799084e2b44623e769032a9af8ea0375d18b71d42d81826d0f65740565c1"
APPROVAL = "evidence/approval/"
METHOD = "experiments/approval/"
TRIALS = [f"{arm}-{n}.json" for arm in ("controller", "screen") for n in range(1, 5)]
TEXT_ONLY = {METHOD + name for name in ("observer.mjs", "observer.test.mjs", "panel.mjs")}
METHODS = TEXT_ONLY | {METHOD + name for name in ("brief.mjs", "plan.md", "rubric.md")}
APPROVAL_FILES = METHODS | {METHOD + "report.mjs", APPROVAL + "summary.json",
                            *(APPROVAL + "runs/" + name for name in TRIALS)}
APPROVAL_SHA256 = "b5d611f60e4cc82cdbebd1b75519f4f36eaab381de4b8884db8a180b616fab73"
METHODS_SHA256 = "1ca5e3ef3756b1e58d8a263eee198e91f6d3e5a88141d874947643e59951268b"
RECOUNT = "node experiments/authoring/report.mjs --check && node experiments/approval/report.mjs --check"
# Compare the full reviewed MIT text including attribution, independent of line wrapping.
MIT_TEXT_SHA256 = "43d0d7655bdd712bea29ff58fe0781a61be71942dbc70f0da73a2a4a0b1f062e"
LEGAL = (
    "**Unpublished candidate.** The project’s own code, documentation and examples use the "
    "[MIT License](LICENSE). Images and third-party material are excluded. External posting and "
    "npm publication by the project remain on hold.",
    "**미게시 후보입니다.** 자체 코드, 문서와 예제에는 [MIT 라이선스](LICENSE)를 적용합니다. "
    "이미지와 제3자 자료는 제외합니다. 프로젝트의 외부 게시와 npm 배포는 보류 중입니다.",
)
EXTRA = {
    "CODE_OF_CONDUCT.md", "SECURITY.md", ALLOWLIST,
    "scripts/framework/pack.mjs", "scripts/framework/pack-check.mjs",
    "scripts/framework/release.mjs", "scripts/framework/repository-only.mjs",
    *("examples/standalone/" + name for name in
      "README.md README.ko.md app.mjs index.html package.json server.mjs style.css "
      "test/browser.mjs test/server.mjs test/startup.mjs".split()),
    *("examples/renderers/" + name for name in
      "README.md README.ko.md app.mjs build.mjs index.html package.json style.css views.mjs".split()),
}
# The packer's list selects individual files. Independently limit the directories
# and kinds of files which may ever cross the installation boundary.
SOURCES = re.compile(
    r"Cargo\.lock|LICENSE|packages/kkwari/(?:manifest\.json|AGENTS\.md|(?:README|HOST)(?:\.ko)?\.md|"
    r"(?:sdk/)?[\w-]+(?:\.mjs|\.d\.mts))|(?:adapters|runtime|node)/[\w-]+(?:\.mjs|\.d\.mts)|"
    r"backend/(?:common|records|router)\.mjs|engine/(?:compiler/)?Cargo\.toml|engine/build\.rs|"
    r"engine/compiler/keywords\.txt|engine/(?:compiler|src|src/guard)/[\w-]+\.rs|"
    r"scripts/(?:features|client/projection)\.mjs|scripts/template(?:-api)?/"
    r"(?:contract\.json|mod\.rs|views\.json|fixture\.json|cases/[\w-]+\.json)", re.ASCII)
METADATA = {"packages/kkwari/" + name: name for name in
            ("README.md", "README.ko.md", "HOST.md", "HOST.ko.md", "AGENTS.md")}
METADATA[MANIFEST] = "package.json"


def package_paths(data):
    paths = {}
    for row in data.decode().splitlines():
        if not row.strip() or row.startswith("#"):
            continue
        folder, *names = row.split()
        if not names:
            raise ValueError(f"Missing files in row: {row}")
        for name in names:
            source = name if folder == "." else folder + "/" + name
            if ((name != "LICENSE" and not re.fullmatch(r"[\w-]+(?:\.[\w-]+)+", name, re.ASCII))
                    or not SOURCES.fullmatch(source)):
                raise ValueError(f"Unexpected framework input: {source}")
            if source in paths:
                raise ValueError(f"Duplicate framework input: {source}")
            paths[source] = METADATA.get(source, source)
    checkout.check_paths(paths)
    required = {"Cargo.lock", "LICENSE", BIN, "engine/Cargo.toml", "engine/compiler/Cargo.toml",
                "packages/kkwari/sdk/index.mjs", "packages/kkwari/sdk/worker.mjs", *METADATA}
    if required - paths.keys():
        raise ValueError(f"Missing framework inputs: {sorted(required - paths.keys())}")
    return paths


def workspace(files):
    pkg = json.loads(files[MANIFEST])
    if (not isinstance(pkg, dict) or pkg.get("private") is not True or pkg.get("license") != "MIT"
            or pkg.get("name") != "kkwari" or pkg.get("author") != "kkwari contributors"
            or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", str(pkg.get("version")))
            or any(pkg.get(k) for k in ("scripts", "dependencies", "devDependencies", "optionalDependencies",
                                         "bundleDependencies", "bundledDependencies",
                                         "peerDependencies", "peerDependenciesMeta"))):
        raise ValueError("Expected the private framework manifest without hooks or dependencies")
    version = pkg["version"]
    license_text = b" ".join(files.get("LICENSE", b"").split())
    if (sha256(license_text).hexdigest() != MIT_TEXT_SHA256
            or not files.get("packages/kkwari/AGENTS.md", b"").strip()):
        raise ValueError("Review the MIT license, attribution and installed authoring guide")
    if f"export const version = '{version}'" not in files["scripts/framework/release.mjs"].decode():
        raise ValueError("Review the framework version pin")
    for path in ("engine/Cargo.toml", "engine/compiler/Cargo.toml"):
        if not re.search(rb'^license = "MIT"$', files[path], re.M):
            raise ValueError(f"Expected the MIT license in {path}")
        if not re.search(rb"^publish = false$", files[path], re.M):
            raise ValueError(f"Expected a private crate: {path}")
    for name in files:
        if name.endswith("/package.json") and json.loads(files[name]).get("private") is not True:
            raise ValueError(f"Expected a private example: {name}")
    guard = "node scripts/framework/repository-only.mjs"
    return {
        "name": "kkwari-source-candidate", "version": version, "private": True, "license": pkg["license"],
        "author": pkg["author"],
        "type": "module", "engines": {"node": pkg["engines"]["node"]}, "files": ["README.md"],
        "scripts": {"prepack": guard, "prepublishOnly": guard,
                    "pack:framework": "node scripts/framework/pack.mjs --brief",
                    "verify": RECOUNT + " && npm run pack:framework && node scripts/framework/verify-app.mjs"},
    }


def study(entries, files, origins):
    """Pin the reviewed records without running anything from the chosen commit."""
    paths = {name for name in entries if name.startswith((EVIDENCE + "runs/", EVIDENCE + "merges/"))}
    if paths != {EVIDENCE + name for name in RECORDS}:
        raise ValueError("Review the 28 authoring runs and 8 integration records")
    observer = AUDIT + "observer.mjs"
    for path in STUDY | APPROVAL_FILES | {observer}:
        if path not in entries or entries[path][0] != "100644":
            raise ValueError(f"Expected a regular, non-executable study file: {path}")
    summary = files[EVIDENCE + "summary.json"]
    if sha256(summary).hexdigest() != SUMMARY_SHA256:
        raise ValueError("Review the frozen study summary")
    digest = sha256()
    for name in RECORDS:
        checksum = sha256(files[EVIDENCE + name]).hexdigest()
        digest.update(f"{name}\0{checksum}\n".encode())
    if digest.hexdigest() != json.loads(summary)["recordsSha256"]:
        raise ValueError("Study records differ from the reviewed summary")

    # Keep the original observations readable without shipping a browser runner
    # whose server and imports only exist in the development workspace.
    source = preview.blobs(entries, [observer])[observer]
    start = source.index(b"// pages, sheets")
    end = source.index(b"\nif (process.argv[1]", start)
    page = AUDIT + "observer.mjs.txt"
    files[page] = ("Read-only excerpt from observer.mjs. Imports and command entry omitted.\n"
                   "observer.mjs에서 가져온 열람용 코드입니다. 의존성 선언과 실행 진입점은 생략했습니다.\n\n"
                   ).encode() + source[start:end]
    origins[page] = observer + " + " + TOOLS[0]


def approval(entries, files, origins):
    """Use exact reviewed names, even when the record itself contains a filename."""
    paths = {name for name in entries if name.casefold().startswith(APPROVAL + "runs/")}
    if paths != {APPROVAL + "runs/" + name for name in TRIALS}:
        raise ValueError("Review the eight approval records")
    data = files[APPROVAL + "summary.json"]
    if sha256(data).hexdigest() != APPROVAL_SHA256:
        raise ValueError("Review the frozen approval summary")
    for name, row in zip(TRIALS, json.loads(data)["runs"]):
        if row["name"] != name or sha256(files[APPROVAL + "runs/" + name]).hexdigest() != row["sha256"]:
            raise ValueError(f"Approval record differs from the reviewed summary: {name}")

    digest = sha256()
    for name in sorted(METHODS):
        digest.update(f"{name}\0{sha256(files[name]).hexdigest()}\n".encode())
    if digest.hexdigest() != METHODS_SHA256:
        raise ValueError("Review the approval instructions, rubric and controls")
    # Preserve the actual observer, controls and later reference as source text.
    # Never import a participant module or ship the development browser runner.
    for name in TEXT_ONLY:
        files[name + ".txt"] = files.pop(name)
        origins[name + ".txt"] = origins.pop(name)
    rubric = METHOD + "rubric.md"
    body = files[rubric].split(b"\nAfter installing repository dependencies", 1)[0]
    files[rubric] = (body.replace(b"](observer.mjs)", b"](observer.mjs.txt)")
                     .replace(b"[forwarding link](../../scripts/club/link.mjs)", b"forwarding link")
                     + b"\nRead the [controls](observer.test.mjs.txt) and [recount the study](../../evidence/approval/README.md).\n")
    origins[rubric] += " + " + TOOLS[0]


def example_guides(guide, files, origins):
    """Use the copied app for Playwright. No development checkout is available."""
    filename = "kkwari-" + json.loads(files[MANIFEST])["version"] + ".tgz"
    for app in ("standalone", "renderers"):
        path = f"examples/{app}/{guide}"
        text = files[path].decode()
        if app == "standalone":
            marker = "\n\nFor the browser test," if guide == "README.md" else "\n\n브라우저 검사는"
            text, found, _ = text.partition(marker)
            text = text.replace("the development checkout root", "the extracted folder")
            text = text.replace("the development checkout", "the extracted folder")
            text = text.replace("개발 저장소 루트", "압축을 푼 루트")
            text = text.replace('TARBALL="/absolute/path/to/', 'npm run pack:framework\nTARBALL="$PWD/dist/framework/')
            text = text.replace('npm install --save-dev "$TARBALL" --offline --no-audit',
                                'mkdir vendor\ncp "$TARBALL" vendor/\nnpm install --save-dev ./vendor/' + filename)
        else:
            text, found, _ = text.rpartition("\n## ")
            text = text.replace("the development checkout or the full development ZIP", "the extracted folder")
            text = text.replace("전체 개발 저장소 또는 개발 ZIP의 루트", "압축을 푼 루트")
            text = text.replace("python3 -m http.server", 'echo "$APP"\npython3 -m http.server')
        install = "npm install --save-dev ./vendor/" + filename
        if not found or text.splitlines().count(install) != 1:
            raise ValueError(f"Review the external browser test instructions in {path}")
        text = text.replace(install, "npm install --offline --ignore-scripts --no-audit --no-fund --save-dev ./vendor/"
                            + filename)
        link = f"../{guide}"
        note = (f"See the [optional browser checks]({link}) to run [this test](test/browser.mjs) in the copy."
                if guide == "README.md" else
                f"복사한 앱에서 [화면 검사](test/browser.mjs)를 실행하려면 [브라우저 검사 안내]({link})를 참고하세요.")
        files[path] = (text.rstrip() + "\n\n" + note + "\n").encode()
        origins[path] += " + " + TOOLS[0]


def guides(entries, files, origins):
    """Keep each guide next to its translation. Only trim development-only footers."""
    topics = [topic for topic, (feature, _, _) in GUIDES.items() if feature in files]
    pages = preview.blobs(entries, [f"docs/framework/{topic}{lang}.md"
                                  for topic in topics for lang in ("", ".ko")])
    for lang in ("", ".ko"):
        guide = "README" + lang + ".md"
        example_guides(guide, files, origins)
        links = []
        rest = ""
        for topic in topics:
            page = f"docs/framework/{topic}{lang}.md"
            text = pages[page].decode().rstrip()
            if topic == "headless":
                body, _, footer = text.rpartition("\n## ")
                if "packages/kkwari/test/headless.test.mjs" in footer:
                    text = body
            else:
                body, _, footer = text.rpartition("\n\n")
                marker = "packages/kkwari/test/flows.test.mjs" if topic == "flows" else "npm run test:framework"
                if marker in footer:
                    text = body
            text = text.replace(f"]({guide}#install-once)", f"](../../{guide})")
            text = text.replace(f"]({guide})", f"](../../{guide})")
            text = text.replace("a full development checkout", "the extracted folder")
            text = text.replace("전체 개발 저장소", "압축을 푼 루트")
            files[page] = (text.rstrip() + "\n").encode()
            origins[page] = page + " + " + TOOLS[0]
            title = GUIDES[topic][2 if lang else 1]
            links.append(f"[{title}]({page})")
            if topic == "rest":
                rest = f"- [{title}](../{page})"
        index = "examples/" + guide
        files[index] = files[index].replace(b"@REST@", rest.encode())
        origins[index] += " + " + TOOLS[0]
        files[guide] = files[guide].replace(b"@GUIDES@", " · ".join(links).encode())


def source_files(commit):
    if not re.fullmatch("[0-9a-f]{40}", commit):
        raise ValueError("Resolve the Git reference to a full commit first")
    entries = preview.tree(commit)
    controls = preview.blobs(entries, [*TOOLS, ALLOWLIST, "package.json"])
    for tool in TOOLS:
        if controls[tool] != (preview.ROOT / tool).read_bytes():
            raise ValueError(f"Use the committed generator: {tool}")
    package = package_paths(controls[ALLOWLIST])
    originals = set(package) | EXTRA | STUDY | APPROVAL_FILES
    browser = "examples/renderers/test/browser.mjs"
    if browser in entries:
        originals.add(browser)
    if "examples/rest/package.json" in entries:
        originals.update(REST)
    files = preview.blobs(entries, originals)
    if entries[BIN][0] != "100755":
        raise ValueError("Expected an executable kkwari launcher")
    origins = {path: path for path in originals}
    study(entries, files, origins)
    approval(entries, files, origins)
    root = workspace(files)
    development = json.loads(controls["package.json"])
    if (development.get("private") is not True or development.get("license") != root["license"]
            or development.get("author") != root["author"]):
        raise ValueError("Review publication and licensing in the source workspace")
    version = root["version"]
    files["package.json"] = (json.dumps(root, indent=2) + "\n").encode()
    origins["package.json"] = MANIFEST + " + " + TOOLS[0]
    templates = {name: "scripts/open-source/candidate/" + path for name, path in TEMPLATES.items()}
    payloads = preview.blobs(entries, templates.values())
    english, korean = LEGAL
    for name, path in templates.items():
        files[name] = (payloads[path].replace(b"@VERSION@", version.encode()).replace(b"@COMMIT@", commit.encode())
                       .replace(b"@LEGAL_EN@", english.encode()).replace(b"@LEGAL_KO@", korean.encode()))
        origins[name] = path + (" + " + TOOLS[0] if files[name] != payloads[path] else "")
    guides(entries, files, origins)
    checkout.check_paths(files)
    checkout.check_contents({**files, checkout.MEDIA: b"{}"})
    for name, data in files.items():
        if re.search(rb"npm_[A-Za-z0-9]{36,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16}"
                     rb"|\bsk-[A-Za-z0-9_-]{35,}|/(?:private/)?var/folders/[^/\s]+/", data):
            raise ValueError(f"Review credentials or local paths in {name}")
        if name.endswith(".md"):
            for tarball in re.findall(rb"kkwari-\d+\.\d+\.\d+[-+.\w]*\.tgz", data):
                if tarball != f"kkwari-{version}.tgz".encode():
                    raise ValueError(f"Stale package reference: {name}")
    checkout.check_docs(files)
    # A link may work in the ZIP while pointing at an example missing at install.
    checkout.check_docs({target: files[name] for name, target in package.items()})
    return version, files, origins, package


def artifacts(commit):
    version, files, origins, package = source_files(commit)
    prefix = "kkwari-" + version + "-source-candidate"
    body, rows = io.BytesIO(), io.StringIO()
    writer = csv.writer(rows, lineterminator="\n")
    writer.writerow(["path", "source", "sha256", "bytes", "origin", "npm"])
    # Stable UTF-8 sources, fixed Unix modes and epoch, no host compression metadata.
    with zipfile.ZipFile(body, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo(prefix + "/" + name)
            info.create_system = 3
            info.external_attr = (0o100755 if name == BIN else 0o100644) << 16
            archive.writestr(info, data)
            writer.writerow([name, commit, sha256(data).hexdigest(), len(data), origins[name], package.get(name)])
    name = prefix + ".zip"
    data = body.getvalue()
    return {name: data, name + ".sha256": f"{sha256(data).hexdigest()}  {name}\n".encode(),
            prefix + ".files.csv": rows.getvalue().encode()}


def summary(commit, payloads):
    name = next(key for key in payloads if key.endswith(".zip"))
    data = payloads[name]
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        root = json.loads(source.read(name[:-4] + "/package.json"))
        return {"source": commit, "archive": name, "files": len(source.namelist()), "bytes": len(data),
                "version": root["version"], "license": root["license"], "sha256": sha256(data).hexdigest(),
                "reviewOnly": True, "release": "blocked"}


def build(commit, output):
    payloads = artifacts(commit)
    preview.write_outputs(output, payloads)
    return summary(commit, payloads)


def check_package(data, expected):
    """Check the actual npm tar stream against Git, without extracting its paths."""
    pending = {"package/" + name: content for name, content in expected.items()}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for item in archive:
            content = pending.pop(item.name, None)
            mode = 0o755 if item.name == "package/" + BIN else 0o644
            if (content is None or not item.isfile() or item.mode != mode or item.size != len(content)
                    or archive.extractfile(item).read() != content):
                raise ValueError(f"Unexpected npm member or contents: {item.name}")
    if pending:
        raise ValueError(f"Missing npm files: {sorted(pending)}")


def run(root, *command):
    # Keep the compiler cache but isolate npm, loaders, settings and credentials.
    keep = {"HOME", "CARGO_HOME", "RUSTUP_HOME", "RUSTUP_TOOLCHAIN", "LANG", "LC_ALL", "LC_CTYPE",
            "SDKROOT", "DEVELOPER_DIR"}
    env = {key: value for key, value in os.environ.items() if key in keep}
    env.update(PATH=os.pathsep.join(p for p in os.get_exec_path()
                                    if Path(p).is_absolute() and "node_modules" not in Path(p).parts),
               CARGO_NET_OFFLINE="true", TMPDIR=str(root.parent),
               npm_config_offline="true", npm_config_update_notifier="false",
               npm_config_cache=str(root.parent / "npm-cache"),
               npm_config_userconfig=str(root.parent / "user.npmrc"),
               npm_config_globalconfig=str(root.parent / "global.npmrc"))
    result = subprocess.run(command, cwd=root, env=env, text=True, capture_output=True, timeout=900)
    if result.returncode:
        # Node prints the assertion before pretty-printing both complete summaries.
        detail = result.stderr
        if len(detail) > 2000:
            detail = detail[:1200] + "\n...\n" + detail[-800:]
        raise ValueError(f"Failed {' '.join(command)}\n{result.stdout[-1500:]}\n{detail}")
    return result.stdout


def verify(commit, output, reference=None):
    started = time.monotonic()
    payloads = artifacts(commit)
    folder = preview.output_folder(output, payloads)
    for name, data in payloads.items():
        path = folder / name
        if not path.is_file() or path.is_symlink() or path.read_bytes() != data:
            raise ValueError(f"Missing or mismatched {name} for {commit}")
    report = summary(commit, payloads)
    name = report["archive"]
    # Unpack the exact bytes compared above into an empty tree. Do not follow a
    # replacement archive, inherit a checkout, or execute a reference tarball.
    with tempfile.TemporaryDirectory(prefix="kkwari-source-") as work:
        with zipfile.ZipFile(io.BytesIO(payloads[name])) as archive:
            archive.extractall(work)
        root = Path(work).resolve() / name[:-4]
        (root / BIN).chmod(0o755)
        version = json.loads((root / MANIFEST).read_bytes())["version"]
        filename = f"kkwari-{version}.tgz"
        reference = Path(reference) if reference else preview.ROOT / "dist/framework" / filename
        if not reference.is_file() or reference.is_symlink() or reference.stat().st_nlink != 1:
            raise ValueError(f"Expected the reference package from npm run pack:framework: {filename}")
        original = reference.read_bytes()
        paths = package_paths((root / ALLOWLIST).read_bytes())
        expected = {target: (root / path).read_bytes() for path, target in paths.items()}
        check_package(original, expected)
        result = run(root, "npm", "run", "--silent", "verify")
        if "Checked 28 submissions and 8 paired integrations. No participant code executed." not in result.splitlines():
            raise ValueError("Missing independent study recount")
        if "Checked 8 approval attempts and 9 graded versions. No participant code executed." not in result.splitlines():
            raise ValueError("Missing independent approval recount")
        packed, app = [json.loads(line) for line in result.splitlines() if line.startswith("{")]
        rebuilt = (root / "dist/framework" / filename).read_bytes()
        digest = sha256(original).hexdigest()
        if (original != rebuilt or packed["sha256"] != digest or packed["release"] != "blocked"
                or packed["files"] != len(paths) or packed["ok"] is not True or app["ok"] is not True
                or app["packageSha256"] != digest or app["version"] != version):
            raise ValueError("Rebuilt package or installed app differs from the reference")
        if (app["modules"] != ["meter", "stock"] or app["cases"] != 4 or app["nativeRuns"] != 12
                or app["capacityCheck"] != {"cases": 3, "runs": 9, "effects": 0}
                or app["caughtClippingAt"] != "$.steps[1].reject" or app["extendedBuildRuns"] != 30
                or app["buildRuns"] != 24 or app["buildViews"] != 4 or app["wasmBytes"] <= 0
                or app["rejectedBeforeExecution"] != "$.steps[1].faults.malformed"):
            raise ValueError("Incomplete native and Wasm verification of the installed app")
        if ("packages/kkwari/headless.mjs" in paths
                and app["clients"] != {"run": [9999, 9999, 10000], "mcp": [9999, 9999, 10000]}):
            raise ValueError("Incomplete installed JSON lines or MCP comparison")
        audit = json.loads((root / EVIDENCE / "summary.json").read_bytes())
        orders = json.loads((root / APPROVAL / "summary.json").read_bytes())
        return {**report, "reproducible": True, "packageFiles": len(paths), "packageBytes": len(original),
                "study": {"runs": 28, "integrations": 8, "archiveSha256": audit["archiveSha256"],
                          "recordsSha256": audit["recordsSha256"]},
                "approval": {"runs": len(orders["runs"]), "versions": 9, "summarySha256": APPROVAL_SHA256,
                             **orders["product"]},
                "consumer": app, "seconds": round(time.monotonic() - started, 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Commit containing sources and generators")
    parser.add_argument("--output", type=Path, default=preview.ROOT / "dist/open-source")
    parser.add_argument("--verify", action="store_true", help="Compare existing output and run an offline app build")
    parser.add_argument("--package", type=Path, help="Reference tgz for --verify (default dist/framework)")
    args = parser.parse_args()
    if args.package and not args.verify:
        parser.error("--package requires --verify")
    commit = preview.resolve(args.ref)
    print(json.dumps(verify(commit, args.output, args.package) if args.verify else build(commit, args.output)))
