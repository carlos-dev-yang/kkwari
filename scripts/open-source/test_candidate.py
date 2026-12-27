"""Check private framework ZIP boundaries without running npm or a compiler."""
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
import unittest
from unittest.mock import patch
import zipfile

import candidate
import preview


class Candidate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ref = preview.resolve("HEAD")
        cls.entries = preview.tree(cls.ref)
        cls.version = json.loads(preview.blobs(cls.entries, [candidate.MANIFEST])[candidate.MANIFEST])["version"]
        cls.name = "kkwari-" + cls.version + "-source-candidate"
        cls.files = candidate.artifacts(cls.ref)

    def test_private_rebuildable_sources_and_separate_examples(self):
        with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
            self.assertEqual(archive.namelist(), sorted(set(archive.namelist())))
            rows = list(csv.DictReader(io.StringIO(self.files[self.name + ".files.csv"].decode())))
            self.assertEqual(archive.namelist(), [self.name + "/" + r["path"] for r in rows])
            files = {}
            for row in rows:
                path = row["path"]
                item = archive.getinfo(self.name + "/" + path)
                self.assertEqual(item.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(item.external_attr >> 16,
                                 0o100755 if path == "packages/kkwari/bin.mjs" else 0o100644)
                files[path] = archive.read(item)
                self.assertEqual(row["source"], self.ref)
                self.assertEqual(row["sha256"], sha256(files[path]).hexdigest())
                self.assertEqual(int(row["bytes"]), len(files[path]))
        self.assertTrue({"scripts/framework/pack.mjs", "scripts/framework/files.txt",
                         "packages/kkwari/manifest.json", "scripts/framework/verify-app.mjs",
                         "examples/standalone/app.mjs", "examples/renderers/views.mjs",
                         "examples/acceptance/capacity.json",
                         "README.md", "README.ko.md", "CONTRIBUTING.md", "SECURITY.md",
                         "CODE_OF_CONDUCT.md", "THIRD_PARTY.md"} <= files.keys())
        for path in files:
            self.assertFalse(path.startswith(("engine/features/",
                                              "examples/folio/", "examples/club/", "tests/", "web/",
                                              "publication/", "server/", "studio/", "docs/site/", ".")), path)
            self.assertNotIn(b"\x00", files[path])
            if path.endswith("package.json") or path == candidate.MANIFEST:
                self.assertIs(json.loads(files[path])["private"], True)
        root = json.loads(files["package.json"])
        self.assertEqual(root["version"], self.version)
        license_id = json.loads(files[candidate.MANIFEST])["license"]
        self.assertEqual(root["license"], license_id)
        self.assertEqual(license_id, "MIT")
        self.assertEqual(root["author"], "kkwari contributors")
        self.assertTrue(files["LICENSE"].startswith(b"MIT License\n"))
        self.assertIn(b"[MIT License](LICENSE)", files["README.md"])
        self.assertEqual(root["scripts"]["pack:framework"], "node scripts/framework/pack.mjs --brief")
        self.assertEqual(root["scripts"]["prepack"], "node scripts/framework/repository-only.mjs")
        self.assertEqual(root["scripts"]["prepublishOnly"], root["scripts"]["prepack"])
        self.assertNotIn("dependencies", root)
        packaged = {r["npm"]: r["path"] for r in rows if r["npm"]}
        self.assertEqual(packaged["LICENSE"], "LICENSE")
        self.assertEqual(packaged["AGENTS.md"], "packages/kkwari/AGENTS.md")
        self.assertEqual(packaged["package.json"], "packages/kkwari/manifest.json")
        for doc in ("README.md", "README.ko.md", "HOST.md", "HOST.ko.md"):
            self.assertEqual(packaged[doc], "packages/kkwari/" + doc)
        self.assertFalse(any(p.startswith(("examples/", "scripts/framework/", "evidence/", "experiments/", "docs/"))
                             for p in packaged))
        originals = preview.blobs(self.entries, packaged.values())
        for path, data in originals.items():
            self.assertEqual(files[path], data, path)
        for lang in ("README.md", "README.ko.md"):
            self.assertIn(self.ref.encode(), files[lang])
            self.assertIn(("kkwari-" + self.version + ".tgz").encode(), files[lang])

    def test_only_git_objects_supply_sources_and_templates(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            subprocess.run(["git", "init", "-q", "--template="], cwd=root, env=env, check=True)
            objects = preview.ROOT / preview.git("rev-parse", "--git-path", "objects").decode().strip()
            (root / ".git/objects/info/alternates").write_text(str(objects.resolve()) + "\n")
            for name in (*candidate.TOOLS, candidate.MANIFEST, candidate.ALLOWLIST,
                         "examples/standalone/app.mjs", "scripts/open-source/candidate/README.txt",
                         "runtime/extra.mjs", "examples/renderers/.env", "packages/kkwari/sdk/extra.mjs",
                         "experiments/authoring/report.mjs", "evidence/authoring/runs/ui-screen-1.json",
                         "experiments/approval/report.mjs", "evidence/approval/runs/controller-1.json"):
                path = root / name
                path.parent.mkdir(exist_ok=True, parents=True)
                path.write_bytes((preview.ROOT / name).read_bytes() if name in candidate.TOOLS else b"local")
            with patch.object(preview, "ROOT", root), patch.dict(os.environ, GIT_DIR=str(root / "elsewhere")):
                self.assertEqual(candidate.artifacts(self.ref), self.files)
                for name in candidate.TOOLS:
                    with self.subTest(tool=name):
                        saved = (root / name).read_bytes()
                        (root / name).write_bytes(saved + b"# changed\n")
                        with self.assertRaisesRegex(ValueError, "committed"):
                            candidate.artifacts(self.ref)
                        (root / name).write_bytes(saved)

    def test_reject_contaminated_list_and_missing_guides(self):
        with self.assertRaisesRegex(ValueError, "commit"):
            candidate.artifacts("HEAD")
        good = preview.blobs(self.entries, [candidate.ALLOWLIST])[candidate.ALLOWLIST]
        for row in ("examples/standalone app.mjs", ". package.json", ". README.md", "engine/features/a mod.rs",
                    "backend/folio store.go", "packages/kkwari/test consumer.mjs", "packages/kkwari/sdk bad.png",
                    "scripts/framework pack.mjs", "evidence rows.json", "node ../a.mjs", "scripts .env",
                    "experiments/authoring report.mjs", "evidence/authoring summary.json",
                    "experiments/approval study.mjs", "evidence/approval/runs screen-1.json",
                    "evidence/authoring/runs ui-controller-1.json", "evidence/authoring/merges js-2.json",
                    "node CON.mjs", "packages/kkwari/../other index.mjs", "node duplicate.mjs DUPLICATE.mjs",
                    "engine/compiler mod.rs", "engine/src *.rs", "runtime local.env", "runtime/target a.mjs"):
            with self.subTest(row=row), self.assertRaises(ValueError):
                candidate.package_paths(good + b"\n" + row.encode())
        with self.assertRaises(ValueError):
            candidate.package_paths(good.replace(b" README.ko.md", b""))

    def test_both_guides_use_the_same_install_and_test_commands(self):
        with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
            def commands(lang):
                source = archive.read(self.name + "/README" + lang + ".md").decode()
                return re.findall(r"```sh\n([\s\S]+?)```", source)
            guide = commands("")
            self.assertEqual(guide, commands(".ko"))
        self.assertEqual(guide[0], "npm run pack:framework\n")
        self.assertEqual(guide[1], "rustup target add wasm32-unknown-unknown\nnpm run verify\n")
        self.assertIn("npm install --offline --ignore-scripts --no-audit --no-fund --save-dev "
                      "./vendor/kkwari-" + self.version + ".tgz\n", guide[2])
        self.assertIn('CASES="$PWD/examples/acceptance"', guide[2])
        cli = "./node_modules/.bin/kkwari "
        self.assertEqual([line[len(cli):] for line in guide[2].splitlines() if line.startswith(cli)],
                         ["init", "new meter", "context meter --case add", "check meter --brief",
                          'check meter --against "$CASES" --brief', "new stock --api", "check --brief", "build --brief"])

    def test_independent_case_enforces_the_stated_limit(self):
        with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
            case = json.loads(archive.read(self.name + "/examples/acceptance/capacity.json"))
        self.assertEqual(case["scope"], "public")
        self.assertEqual(case["steps"], [
            {"action": "meter.add", "input": {"amount": 9999}},
            {"action": "meter.add", "input": {"amount": 2}, "reject": "INVALID_INPUT"},
            {"action": "meter.add", "input": {"amount": 1}},
        ])
        self.assertEqual(case["expect"]["meterCount"], 10000)
        self.assertEqual(case["expect"]["effects"], [])

    def test_exact_study_and_no_participant_modules(self):
        records = {"evidence/authoring/summary.json"}
        for job in ["feature", "policy", "ui"]:
            for arm in (["controller", "flows", "screen"] if job == "ui" else ["js", "kkwari"]):
                records.update(f"evidence/authoring/runs/{job}-{arm}-{n}.json" for n in range(1, 5))
        records.update(f"evidence/authoring/merges/{arm}-{n}.json" for arm in ["js", "kkwari"] for n in range(1, 5))
        audit = {"experiments/authoring/" + name for name in
                 ["plan.md", "report.mjs", "runner.mjs", "brief.mjs", "case-audit.mjs"]}
        reference = "experiments/authoring/observer.mjs.txt"
        rows = list(csv.DictReader(io.StringIO(self.files[self.name + ".files.csv"].decode())))
        paths = [r["path"] for r in rows if r["path"].startswith(("evidence/", "experiments/"))]
        orders = {"evidence/approval/summary.json", "experiments/approval/brief.mjs",
                  "experiments/approval/plan.md", "experiments/approval/report.mjs"}
        orders.update(f"evidence/approval/runs/{arm}-{n}.json" for arm in ["controller", "screen"] for n in range(1, 5))
        sources = {"experiments/approval/" + n for n in ["observer.mjs", "observer.test.mjs", "panel.mjs"]}
        pages = {"evidence/approval/README.md", "evidence/approval/README.ko.md", "experiments/approval/rubric.md"}
        self.assertEqual(set(paths), records | audit | {reference} | orders | pages | {n + ".txt" for n in sources})
        self.assertFalse(any(r["npm"] for r in rows if r["path"] in paths))
        with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
            def read(name):
                return archive.read(self.name + "/" + name)
            for path, data in preview.blobs(self.entries, records | audit | orders | sources).items():
                self.assertEqual(read(path + ".txt" if path in sources else path), data, path)
            code = read(reference)
            self.assertIn(b"async function panel", code)
            self.assertIn(b"async function rules", code)
            self.assertIn(b"Saved click usable after detach", code)
            self.assertNotIn(b"scripts/browser.mjs", code)
            self.assertNotIn(b"process.argv", code)
            root = json.loads(read("package.json"))
            self.assertTrue(root["scripts"]["verify"].startswith(
                "node experiments/authoring/report.mjs --check && node experiments/approval/report.mjs --check && "))
            approval = json.loads(read("evidence/approval/summary.json"))
            summary = json.loads(read("evidence/authoring/summary.json"))
            self.assertNotEqual(summary["archiveSha256"], approval["product"]["archiveSha256"])
            self.assertEqual([row["first"] for row in summary["rows"]], [4] * 7)
            self.assertEqual([row["passed"] for row in summary["merges"]], [4, 4])
            for guide in ("README.md", "README.ko.md"):
                path = "docs/authoring/" + guide
                self.assertIn(("](" + path + ")").encode(), read(guide))
                self.assertIn(("](../authoring/" + guide + ")").encode(), read("docs/architecture/" + guide))
                body = read(path).decode()
                self.assertIn("node experiments/authoring/report.mjs --check", body)
                self.assertIn("c59bab0", body)
                self.assertIn(summary["archiveSha256"], body)
                table = [line.split(" | ")[1:] for line in body.splitlines() if line.startswith("| ")][2:]
                expected = [[f"{row['msPerFinalPass'] / 1000:.2f}", str(row["median"]["bytesWritten"]),
                             str(row["median"]["setupMs"]), str(row["median"]["gradingMs"]) + " |"]
                            for row in summary["rows"]]
                self.assertEqual(table, expected)
                path = "evidence/approval/" + guide
                # The approval study tested agent output. Do not imply a human usability study.
                paragraph = next(p for p in read(guide).decode().split("\n\n") if "](" + path + ")" in p)
                self.assertIn("AI", paragraph)
                self.assertNotRegex(paragraph, r"\d+명|eight people")
                for page, prefix in [(guide, ""), ("docs/architecture/" + guide, "../../"),
                                     ("docs/authoring/" + guide, "../../")]:
                    self.assertIn(("](" + prefix + path + ")").encode(), read(page))
                body = read(path).decode()
                for key in ("7e48aa8", "node experiments/approval/report.mjs --check",
                            "node experiments/approval/report.mjs --submissions", "31,000", "31000",
                            "kkwari-" + self.version + "-club-source.zip", "observer.test.mjs.txt",
                            summary["archiveSha256"], approval["product"]["archiveSha256"]):
                    self.assertIn(key, body)
                table = [line.split(" | ")[1:] for line in body.splitlines() if line.startswith("| ")][2:]
                for row, group in zip(table, approval["groups"]):
                    m = group["median"]
                    checks = sum(r["metrics"]["checks"] for r in approval["runs"] if r["name"].startswith(group["arm"]))
                    self.assertEqual(row, [f"{group['first']}/4 · {group['final']}/4", str(checks),
                                           f"{m['elapsedMs']/1000:.2f} ({group['minMs']/1000:.2f}–{group['maxMs']/1000:.2f})",
                                           f"{m['bytesReturned']} / {m['bytesWritten']}", f"{m['publicMs']} |"])
                self.assertEqual(len(table), 2)

    def test_unexpected_study_inputs_cannot_change_the_snapshot(self):
        source = "evidence/authoring/runs/ui-screen-1.json"
        detached = "evidence/authoring/merges/js-1.json"
        summary = "evidence/authoring/summary.json"
        unrelated = {"evidence/authoring/private.txt", "evidence/archive.json", "experiments/authoring/extra.mjs"}
        added = {name: self.entries["packages/kkwari/bin.mjs"] for name in unrelated}
        with patch.object(preview, "tree", return_value={**self.entries, **added}):
            self.assertEqual(candidate.artifacts(self.ref), self.files)
        for name in [source, detached, summary, "experiments/authoring/report.mjs", "experiments/authoring/observer.mjs",
                     "evidence/authoring/runs/ui-screen-5.json", "evidence/authoring/merges/extra.mjs"]:
            entries = {**self.entries, name: ("100755", self.entries[source][1])}
            with self.subTest(name=name), patch.object(preview, "tree", return_value=entries), self.assertRaises(ValueError):
                candidate.artifacts(self.ref)
        for name in [source, detached, summary]:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "study summary|Study records"):
                self.replaced(preview.blobs, name, b'{"pass":true}')

    def test_approval_requires_the_original_inputs_and_non_executable_records(self):
        run = "evidence/approval/runs/controller-1.json"
        for path in ["evidence/approval/runs/controller-5.json", "evidence/approval/runs/private/local.mjs",
                     "evidence/approval/RUNS/screen-1.json", "evidence/approval/runs/../secret.env"]:
            with self.subTest(path=path), patch.object(preview, "tree", return_value={
                    **self.entries, path: self.entries[run]}), self.assertRaisesRegex(ValueError, "eight approval"):
                candidate.artifacts(self.ref)
        for path in [run, "evidence/approval/summary.json", "experiments/approval/observer.test.mjs",
                     "experiments/approval/panel.mjs", "experiments/approval/brief.mjs", "experiments/approval/rubric.md",
                     "experiments/approval/observer.mjs", "experiments/approval/plan.md", "experiments/approval/report.mjs"]:
            for mode in ["100755", "120000"]:
                with self.subTest(path=path, mode=mode), patch.object(preview, "tree", return_value={
                        **self.entries, path: (mode, self.entries[path][1])}), self.assertRaises(ValueError):
                    candidate.artifacts(self.ref)
            if path != "experiments/approval/report.mjs":
                with self.subTest(path=path), self.assertRaisesRegex(ValueError, "(?i)approval"):
                    self.replaced(preview.blobs, path, b'{"pass":true}')

    def test_approval_recount_is_read_only_and_refuses_tampering(self):
        with tempfile.TemporaryDirectory() as temp:
            with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
                archive.extractall(temp)
            root = Path(temp).resolve() / self.name
            data = root / "evidence/approval"

            def run(*args):
                return candidate.run(root, "node", "--permission", "--allow-fs-read=.",
                                     "--disallow-code-generation-from-strings", "experiments/approval/report.mjs", *args)

            self.assertEqual(json.loads(run()), json.loads((data / "summary.json").read_bytes()))
            self.assertIn("8 approval attempts and 9 graded versions", run("--check"))
            listing = run("--submissions")
            versions = [json.loads(line) for line in listing.splitlines() if line.startswith("{")]
            self.assertEqual(len(versions), 9)
            self.assertEqual([sum(v[k] for v in versions) for k in ["first", "final"]], [8, 8])
            for v in versions:
                record = json.loads((data / "runs" / v["name"]).read_bytes())
                source = record["submissions"][v["key"]]
                self.assertIn(source, listing)
                self.assertEqual(sha256(source.encode()).hexdigest(), v["key"])
                self.assertEqual(record["outcomes"][v["key"]], v["outcome"])
            for args in [("--check", "../"), ("--submissions", "runs/controller-1.json"), ("replay",)]:
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, "AssertionError"):
                    run(*args)

            record = data / "runs/controller-1.json"
            original = record.read_bytes()
            for before, after in [(b'"observations":19', b'"observations":18'), (b'"staleAttempts":0', b'"staleAttempts":1'),
                                  (b'"orderAttempts":1', b'"orderAttempts":2'), (b'"storedOrders":1', b'"storedOrders":0'),
                                  (b'[31000]', b'[30999]'), (b"function mount", b"function other"),
                                  (b'"at":13043', b'"at":13042')]:
                with self.subTest(field=before):
                    self.assertIn(before, original)
                    record.write_bytes(original.replace(before, after, 1))
                    with self.assertRaisesRegex(ValueError, "AssertionError"):
                        run("--check")
            record.write_bytes(original)
            record.chmod(0o755)
            with self.assertRaisesRegex(ValueError, "AssertionError"):
                run("--check")
            record.chmod(0o644)
            extra = data / "runs/extra.json"
            extra.write_text("{}")
            with self.assertRaisesRegex(ValueError, "AssertionError"):
                run("--check")
            extra.unlink()
            record.write_bytes(original.replace(b'"at":13043', b'"at":13042'))
            # Even a recalculated summary cannot silently replace the frozen study.
            (data / "summary.json").write_text(run())
            with self.assertRaisesRegex(ValueError, "reviewed summary changed"):
                run("--submissions")

    def test_extracted_recount_checks_submissions_and_integrations_as_data(self):
        with tempfile.TemporaryDirectory() as temp:
            with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
                archive.extractall(temp)
            root = Path(temp).resolve() / self.name
            script = "experiments/authoring/report.mjs"
            self.assertIn("No participant code executed", candidate.run(root, "node", script, "--check"))
            costs = json.loads(candidate.run(root, "node", script, "--costs"))
            self.assertEqual([row["withSetupMs"] for row in costs[:2]], [28437.5, 30988.5])
            # Recount without writes, child processes or generated JavaScript.
            actual = candidate.run(root, "node", "--permission", "--allow-fs-read=.",
                                   "--disallow-code-generation-from-strings", script)
            evidence = root / "evidence/authoring"
            self.assertEqual(json.loads(actual), json.loads((evidence / "summary.json").read_bytes()))
            for name, old, new in [
                ("runs/ui-screen-1.json", b"panel.mjs", b"extra.mjs"),
                ("runs/policy-kkwari-2.json", b'"first":true', b'"first":false'),
                ("runs/feature-js-3.json", b'"observations":18', b'"observations":17'),
                ("merges/js-1.json", b'"conflicts":[]', b'"conflicts":["booklet.mjs"]'),
                ("merges/kkwari-3.json", b'"observations":33', b'"observations":32'),
                ("summary.json", b'"attempts": 4', b'"attempts": 5'),
            ]:
                path = evidence / name
                original = path.read_bytes()
                with self.subTest(name=name):
                    self.assertIn(old, original)
                    path.write_bytes(original.replace(old, new, 1))
                    with self.assertRaisesRegex(ValueError, "AssertionError"):
                        candidate.run(root, "node", script, "--check")
                    path.write_bytes(original)
            (evidence / "runs/extra.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "AssertionError"):
                candidate.run(root, "node", script, "--check")

    def test_install_guides_and_examples_stay_local(self):
        with zipfile.ZipFile(io.BytesIO(self.files[self.name + ".zip"])) as archive:
            def text(path):
                return archive.read(self.name + "/" + path).decode()
            for lang in ("", ".ko"):
                guide = "README" + lang + ".md"
                self.assertNotIn("@GUIDES@", text(guide))
                for term in ("meter.add", "meter.clear", "MCP", "JSON Lines"):
                    self.assertIn(term, text("docs/architecture/" + guide))
                self.assertIn("STALE_VIEW", text("docs/architecture/" + guide))
                for topic in ("flows", "headless", "rest"):
                    path = "docs/framework/" + topic + lang + ".md"
                    with self.subTest(path=path):
                        self.assertIn("](" + path + ")", text(guide))
                        content = text(path)
                        self.assertNotIn("packages/kkwari/test/", content)
                        self.assertNotIn("npm run test:framework", content)
                        self.assertIn("](../../" + guide + ")", content)
                        # The runnable blocks must survive when the links and
                        # tests that need the full development checkout are removed.
                        original = preview.blobs(self.entries, [path])[path].decode()
                        for block in re.findall(r"```(?:js|json|jsonl)\n[\s\S]+?```", original):
                            self.assertIn(block, content)
                self.assertIn("](../docs/framework/rest" + lang + ".md)", text("examples/" + guide))
                for example in ["standalone", "renderers"]:
                    content = text("examples/" + example + "/" + guide)
                    self.assertIn('TARBALL="$PWD/dist/framework/kkwari-' + self.version + '.tgz"', content)
                    self.assertIn("npm run pack:framework", content)
                    self.assertIn('cp "$TARBALL" vendor/', content)
                    self.assertIn('npm install --offline --ignore-scripts --no-audit --no-fund --save-dev '
                                  './vendor/kkwari-' + self.version + '.tgz', content)
                    self.assertIn("](../" + guide + ")", content)
                    self.assertNotRegex(content, "test:framework|development checkout|개발 저장소|/absolute/path/")
                self.assertNotRegex(text("docs/framework/rest" + lang + ".md"), "development checkout|개발 저장소")
                self.assertIn("node test/browser.mjs .", text("examples/" + guide))
                self.assertIn("node test/browser.mjs http://127.0.0.1:4173/", text("examples/" + guide))
            self.assertIn("view_send", text("docs/framework/headless.md"))
            self.assertIn("meter", text("docs/framework/flows.md"))
            self.assertIn("engine/reads.json", text("docs/framework/rest.md"))
            self.assertIn("examples/rest/stock/mod.rs", text("docs/framework/rest.md"))
            self.assertIn("checkClient", text("scripts/framework/check-clients.mjs"))

    def test_license_and_private_flags_are_independent(self):
        paths = [candidate.MANIFEST, "engine/Cargo.toml", "engine/compiler/Cargo.toml",
                 "scripts/framework/release.mjs"]
        files = preview.blobs(self.entries, paths)
        pkg = json.loads(files[candidate.MANIFEST])
        files[candidate.MANIFEST] = json.dumps({**pkg, "license": "MIT"}).encode()
        with self.assertRaisesRegex(ValueError, "MIT"):
            candidate.workspace(files)
        files["packages/kkwari/AGENTS.md"] = b"# App guide\n"
        notice = "MIT License\n\nCopyright (c) 2026 kkwari contributors\n".encode()
        for body in (b"", b"MIT License\n", notice, notice + b"Modified terms."):
            files["LICENSE"] = body
            with self.assertRaisesRegex(ValueError, "MIT"):
                candidate.workspace(files)
        files["LICENSE"] = preview.blobs(self.entries, ["LICENSE"])["LICENSE"]
        root = candidate.workspace(files)
        self.assertEqual(root["license"], "MIT")
        self.assertIs(root["private"], True)
        self.assertIn("prepublishOnly", root["scripts"])
        for path in ["engine/Cargo.toml", "engine/compiler/Cargo.toml"]:
            with self.assertRaisesRegex(ValueError, "MIT"):
                candidate.workspace({**files, path: b"publish = false\n"})
        files["engine/Cargo.toml"] = files["engine/Cargo.toml"].replace(b"publish = false", b"publish = true")
        with self.assertRaisesRegex(ValueError, "private crate"):
            candidate.workspace(files)

    def test_committed_aliases_invalid_metadata_links_and_private_inputs(self):
        real = preview.blobs
        base = real(self.entries, [candidate.MANIFEST, "packages/kkwari/README.md"])
        manifest = json.loads(base[candidate.MANIFEST])
        for key, value in [("name", "other"), ("private", 1), ("license", "approved"), ("license", "UNLICENSED"), ("author", "other"),
                           ("version", "../local"), ("version", "0.0.0"), ("scripts", {"prepare": "false"}),
                           ("peerDependencies", {"vue": "*"}), ("peerDependenciesMeta", {"vue": {"optional": True}})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.replaced(real, candidate.MANIFEST, json.dumps({**manifest, key: value}).encode())
        with self.assertRaisesRegex(ValueError, "workspace"):
            self.replaced(real, "package.json", b'{"private":false}')
        for body in [b"[broken](missing.md)", b"[typo](host.md)", b"[section](HOST.md#unknown)",
                     b"[zip-only](examples/standalone/app.mjs)", b"[local](file:///tmp/private.md)",
                     b"\x00", b"\xff", b"/Us" + b"ers/example/local.md", b"-----BEGIN " + b"PRIVATE KEY-----",
                     b"npm_" + b"x" * 36]:
            with self.subTest(body=body), self.assertRaises(ValueError):
                self.replaced(real, "packages/kkwari/README.md", base["packages/kkwari/README.md"] + b"\n" + body)
        for path in ["packages/kkwari/bin.mjs", "scripts/framework/pack.mjs", "examples/renderers/views.mjs"]:
            with self.subTest(link=path), patch.object(preview, "tree", return_value={
                    **self.entries, path: ("120000", self.entries[path][1])}), self.assertRaises(ValueError):
                candidate.artifacts(self.ref)

    def replaced(self, real, path, payload):
        def change(tree, names):
            files = real(tree, names)
            if path in files:
                files[path] = payload
            return files
        with patch.object(preview, "blobs", side_effect=change):
            candidate.artifacts(self.ref)

    def test_sidecars_and_aliases_checked_before_execution_or_writes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            output = root / "output"
            output.mkdir()
            sibling = output / "kkwari-source-review.zip"
            sibling.write_bytes(b"other review")
            candidate.build(self.ref, output)
            with patch.object(candidate, "run") as runner:
                for name, data in self.files.items():
                    path = output / name
                    path.write_bytes(data + b"tamper")
                    with self.assertRaisesRegex(ValueError, "mismatched"):
                        candidate.verify(self.ref, output)
                    path.write_bytes(data)
                runner.assert_not_called()
            external = root / "outside"
            external.write_bytes(b"other file")
            sidecar = output / (self.name + ".zip.sha256")
            for kind in ("soft", "hard"):
                sidecar.unlink()
                if kind == "soft":
                    sidecar.symlink_to(external)
                else:
                    os.link(external, sidecar)
                with self.assertRaises(ValueError):
                    candidate.build(self.ref, output)
                self.assertEqual(external.read_bytes(), b"other file")
            sidecar.unlink()
            (root / "alias").symlink_to(output, target_is_directory=True)
            with self.assertRaises(ValueError):
                candidate.build(self.ref, root / "alias")
            self.assertEqual(sibling.read_bytes(), b"other review")

    def test_tgz_must_contain_only_the_listed_bytes_and_modes(self):
        def make(names):
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode="w:gz") as archive:
                for path, contents in names:
                    item = tarfile.TarInfo("package/" + path)
                    item.size = len(contents)
                    archive.addfile(item, io.BytesIO(contents))
            return data.getvalue()
        one = [("README.md", b"unchanged")]
        candidate.check_package(make(one), dict(one))
        for records in [[], one * 2, one + [("examples/extra.mjs", b"unexpected")],
                        [("README.md", b"changed")], [("../README.md", b"unchanged")]]:
            with self.subTest(records=records), self.assertRaises(ValueError):
                candidate.check_package(make(records), dict(one))


if __name__ == "__main__":
    unittest.main()
