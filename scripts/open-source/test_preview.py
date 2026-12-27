"""Independent checks for selecting a source review candidate. No build required."""
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import preview
import verify

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = "scripts/open-source/preview.py"
NAME = "kkwari-source-review"


def git(*args):
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=ROOT, env=env)


class ReviewTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.ref = git("rev-parse", "HEAD").decode().strip()
        # A real local Git root with access to the selected objects but no
        # checked-out sources, index or local build to borrow.
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        subprocess.run(["git", "init", "-q", "--template="], cwd=self.work, env=self.env, check=True)
        objects = ROOT / git("rev-parse", "--git-path", "objects").decode().strip()
        (self.work / ".git/objects/info/alternates").write_text(str(objects.resolve()) + "\n")
        self.script = self.work / SCRIPT
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / SCRIPT, self.script)

    def generate(self, name):
        result = subprocess.run(
            [sys.executable, SCRIPT, "--ref", self.ref, "--output", name],
            cwd=self.work, env=self.env, text=True, capture_output=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.work / name / (NAME + ".zip")

    def test_checkout_cannot_supply_or_override_input(self):
        first = self.generate("clean")
        for name in ("README.en.md", "CONTRIBUTING.md", "SECURITY.md", "node/usage.mjs",
                     "scripts/open-source/usage.mjs", "scripts/open-source/templates/README.md",
                     "scripts/open-source/templates/CONTRIBUTING.md",
                     "scripts/open-source/files.txt", "examples/quickstart/verify.mjs",
                     "examples/quickstart/unreviewed.json", "runtime/operation.mjs"):
            item = self.work / name
            item.parent.mkdir(exist_ok=True, parents=True)
            item.write_bytes(b"unreviewed checkout input")
        second = self.generate("dirty")
        for suffix in (".zip", ".files.csv", ".zip.sha256"):
            self.assertEqual(first.with_suffix(suffix).read_bytes(), second.with_suffix(suffix).read_bytes())

    def test_generator_must_match_candidate(self):
        with self.script.open("a", encoding="utf-8") as stream:
            stream.write("\n# uncommitted change\n")
        attempt = subprocess.run([sys.executable, SCRIPT, "--ref", self.ref, "--output", "out"],
                                 cwd=self.work, env=self.env, text=True, capture_output=True)
        self.assertNotEqual(attempt.returncode, 0)
        self.assertIn("preview.py differs from the selected commit", attempt.stderr)
        self.assertFalse((self.work / "out" / (NAME + ".zip")).exists())

    def test_rejects_stale_archive_or_sidecars(self):
        path = self.generate("out")
        for suffix in (".zip", ".files.csv", ".zip.sha256"):
            item = path.with_suffix(suffix)
            before = item.read_bytes()
            item.write_bytes(before + b"other candidate")
            with self.assertRaisesRegex(ValueError, "mismatched"):
                preview.checked_archive(self.ref, path.parent)
            item.write_bytes(before)

    def test_outputs_keep_the_other_kit_and_never_follow_aliases(self):
        folder = self.work / "dist/open-source"
        folder.mkdir(parents=True)
        sibling = folder / "kkwari-development-review.zip"
        sibling.write_bytes(b"other kit")
        name = NAME + ".zip"
        payload = {name: b"source kit", name + ".sha256": b"checksum"}
        preview.write_outputs(folder, payload)
        preview.write_outputs(folder, payload)
        self.assertEqual(sibling.read_bytes(), b"other kit")
        link = folder / (name + ".sha256")
        for alias in ("soft", "hard"):
            link.unlink()
            if alias == "soft":
                link.symlink_to(sibling)
            else:
                os.link(sibling, link)
            with self.assertRaises(ValueError):
                preview.write_outputs(folder, {name: b"new", link.name: b"wrong"})
            self.assertEqual((folder / name).read_bytes(), b"source kit")
            self.assertEqual(sibling.read_bytes(), b"other kit")
        directory = self.work / "alias"
        directory.symlink_to(folder, target_is_directory=True)
        for dest in (directory, directory / "child"):
            with self.assertRaises(ValueError):
                preview.write_outputs(dest, {"probe.csv": b"unexpected"})
        for filenames in (["../outside.zip"], ["part/file.zip"], ["a.zip", "A.zip"]):
            with self.assertRaises(ValueError):
                preview.write_outputs(folder, dict.fromkeys(filenames, b"unexpected"))
        self.assertFalse((folder / "child").exists())

    def test_archive_cannot_be_borrowed_from_a_linked_folder(self):
        archive = self.generate("out")
        alias = self.work / "linked"
        alias.symlink_to(archive.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            preview.checked_archive(self.ref, alias)
        os.link(archive, self.work / "second-name.zip")
        with self.assertRaises(ValueError):
            preview.checked_archive(self.ref, archive.parent)

    def test_review_ignores_parent_checkout_settings(self):
        overrides = ["RELAY_DEV_DIR", "KKWARI_PUBLIC_TOKEN", "NODE_PATH", "npm_config_node_options",
                     "NPM_CONFIG_PREFIX", "CARGO_TARGET_DIR", "GIT_DIR", "UNZIP", "UNZIPOPT"]
        with patch.dict(os.environ, dict.fromkeys(overrides, "other-checkout")):
            output = verify.run(self.work, sys.executable, "-c",
                                "import os,sys;print([k for k in sys.argv[1:] if k in os.environ])", *overrides)
        self.assertEqual(output.strip(), "[]")

    def test_refuses_unreviewable_paths(self):
        for value in (b"runtime *.mjs", b". ../notes.md", b"runtime /outside.mjs",
                      b"runtime a.mjs A.mjs", b". photo.webp", b". package.json",
                      b"node Usage.mjs", b". Readme.md", b". contributing.md", b". Package.json", b". relay",
                      b". Review.txt", b"node_modules a.mjs", b"runtime CON.txt",
                      b". ./kkwari", b". ./.gitignore", b"runtime/con sample.mjs", b"node package.json",
                      b"engine/Target source.rs", b"runtime a.mjs\nRuntime b.mjs",
                      b"client private.mjs", b"backend/folio local.json", b"examples/folio data.json"):
            with self.subTest(value=value), self.assertRaises(ValueError, msg=value):
                preview.allowlist(value)
        with self.assertRaisesRegex(ValueError, "non-regular"):
            preview.blobs({"runtime/a.mjs": ("120000", "unused")}, ["runtime/a.mjs"])

    def test_detects_missing_guide_targets_and_commands(self):
        path = self.generate("out")
        subprocess.run(["unzip", "-q", str(path)], cwd=self.work, check=True)
        root = self.work / NAME
        exe = "kkwari"
        scripts = json.loads((root / "package.json").read_bytes())["scripts"]
        # macOS temporary directories can sit behind a symlink such as /var.
        alias = self.work / "temp-link"
        alias.symlink_to(root, target_is_directory=True)
        verify.check_guide(alias, exe, scripts)
        guide = (root / "CONTRIBUTING.md").read_text(encoding="utf-8")
        self.assertIn("./kkwari check vote --case lost --brief", guide)
        for outside in ("npm run test:framework", "node_modules/.bin/kkwari", "packages/kkwari/"):
            self.assertNotIn(outside, guide)
        (self.work / "outside.mjs").touch()
        for bad in ("[app](client/README.md)", "npm run build", f"./{exe} ui", "./missing check",
                    "node client/missing.mjs", "node ../outside.mjs", "./relay check --brief",
                    "[bad](SECURITY.md#unknown)", "[outside](file:SECURITY.md)", "node relay help"):
            (root / "README.md").write_text(bad, encoding="utf-8")
            with self.assertRaises(ValueError, msg=bad):
                verify.check_guide(root, exe, scripts)

    def test_rejects_partial_checks(self):
        reports = [
            {"ok": True, "cases": 87, "runs": 261, "viewChecks": 32},
            {"ok": True, "cases": 14, "runs": 42, "viewChecks": 9, "modules": ["vote"]},
            {"staticPackages": ["booking", "vote", "edition", "supply", "press", "rates"],
             "quoteKrw": 15760, "examples": "dist/examples/1234567890abcdef"},
        ]
        synthetic = ["test result: ok. 14 passed; 0 failed;",
                     "PASS CLI quote · KRW 15760 · 0 service calls",
                     "PASS vote/single · vote.select → vote.submit · 1 vote, duplicate refused",
                     "PASS vote/denied · vote.select · NOT_ALLOWED, 0 votes",
                     "PASS external/receipt.json · vote.select → vote.submit → vote.status · 1 vote, no resubmission",
                     "PASS MCP quote · KRW 15760 · stale offer refused · quote unchanged"]
        synthetic.extend(json.dumps(value) for value in reports)
        self.assertEqual(verify.results("\n".join(synthetic))["cases"], 87)
        for index in range(len(synthetic)):
            with self.assertRaises(ValueError, msg=synthetic[index]):
                verify.results("\n".join(synthetic[:index] + synthetic[index + 1:]))
        for extra in ({"cases": 0}, {"sha256": "another archive"}, {"examples": "../other"}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                verify.results("\n".join(synthetic[:-1] + [json.dumps({**reports[2], **extra})]))
        for before, after in [("0 votes", "1 vote"), ("KRW 15760", "KRW 1"), (" → vote.status", "")]:
            with self.subTest(after=after), self.assertRaises(ValueError):
                verify.results("\n".join(synthetic).replace(before, after))

    def test_review_scope_digest_and_provenance(self):
        path = self.generate("out")
        self.assertEqual(path.with_suffix(".zip.sha256").read_text().split(),
                         [hashlib.sha256(path.read_bytes()).hexdigest(), path.name])
        with path.with_suffix(".files.csv").open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        with zipfile.ZipFile(path) as archive:
            self.assertEqual(archive.namelist(), [NAME + "/" + row["path"] for row in rows])
            names = {row["path"] for row in rows}
            self.assertEqual(len(names), len(rows))
            self.assertNotIn("relay", names)
            self.assertTrue({"kkwari", "scripts/artifacts.mjs", "node/env.mjs", "examples/quickstart/practice.mjs",
                             "runtime/operation.mjs", "runtime/controller.mjs", "README.md",
                             "scripts/open-source/check-static.mjs", "examples/quickstart/verify.mjs",
                             "examples/quickstart/mcp.mjs", "examples/quickstart/cases/receipt.json",
                             "SECURITY.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "THIRD_PARTY.md",
                             "Cargo.lock", "publication/compiler/Cargo.toml"}.issubset(names))
            for row in rows:
                name = row["path"]
                self.assertNotRegex(name, r"^(?:\.git/|\.github/|\.relay/|dist/|target/|node_modules/|"
                                          r"client/|backend/folio/|examples/folio/|publication/(?!compiler/))")
                self.assertNotRegex(name.lower(), r"\.(?:webp|jpe?g|png|wasm|woff2?|svg|zip|mp4|db)$")
                data = archive.read(NAME + "/" + name)
                self.assertEqual(row["source"], self.ref)
                self.assertEqual(row["sha256"], hashlib.sha256(data).hexdigest())
                self.assertEqual(int(row["bytes"]), len(data))
            quickstart = git("ls-tree", "-r", "--name-only", self.ref, "--", "examples/quickstart")
            self.assertFalse(set(quickstart.decode().splitlines()) - names,
                             "Review new quickstart files individually in files.txt")
            direct = [row for row in rows if SCRIPT not in row["origin"]]
            self.assertTrue({r["path"] for r in rows} - {r["path"] for r in direct}
                            <= {"kkwari", "LICENSE", "REVIEW.txt", "package.json"})
            data = git("archive", "--format=tar", self.ref, "--", *(row["origin"] for row in direct))
            with tarfile.open(fileobj=io.BytesIO(data)) as source:
                for row in direct:
                    self.assertEqual(archive.read(NAME + "/" + row["path"]),
                                     source.extractfile(row["origin"]).read(), row["path"])
            package = json.loads(archive.read(NAME + "/package.json"))
            self.assertIs(package["private"], True)
            self.assertEqual(package["version"], json.loads(git("show", self.ref + ":package.json"))["version"])
            self.assertEqual(package["license"], "MIT")
            self.assertEqual(archive.getinfo(NAME + "/kkwari").external_attr >> 16, 0o100755)
            self.assertEqual(set(package["scripts"]), {"check", "examples", "verify"})
            self.assertIn(self.ref, archive.read(NAME + "/REVIEW.txt").decode())
            self.assertIn(b"Release blocked", archive.read(NAME + "/REVIEW.txt"))


if __name__ == "__main__":
    unittest.main()
