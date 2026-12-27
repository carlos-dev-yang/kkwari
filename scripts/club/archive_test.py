"""Black-box source ZIP checks with a Git-free project and a local npm fixture."""
import base64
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
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PACKAGE = "kkwari-0.4.0.tgz"
DOCS = ("README.md", "README.ko.md")


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="클럽 확인 ")
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name).resolve()
        repo = self.work / "source review"
        self.tool = repo / "scripts/club/archive.py"
        self.tool.parent.mkdir(parents=True)
        shutil.copyfile(Path(__file__).with_name("archive.py"), self.tool)
        self.source = repo / "examples/club"
        self.app = self.work / "외부 app"
        shutil.copytree(ROOT / "examples/club", self.source, symlinks=True)
        for name in DOCS:
            (self.source / name).unlink(missing_ok=True)
        shutil.copytree(self.source, self.app)
        (self.source / ".gitignore").write_text("node_modules/\n")
        (self.app / "engine").mkdir()
        shutil.copyfile(self.app / "host.json", self.app / "engine/host.json")
        shutil.copytree(self.app / "workflows", self.app / "engine/features",
                        ignore=shutil.ignore_patterns("README.md"))
        for name in ("node_modules", ".kkwari", "dist"):
            (self.app / name).mkdir()
            (self.app / name / "secret.key").write_text("never include")
        (self.app / "club").write_bytes(b"binary")
        self.dist = repo / "dist/framework" / PACKAGE
        self.vendor = self.app / "vendor" / PACKAGE
        self.lock = self.app / "package-lock.json"
        self.output = self.work / "print-club.zip"
        self.install()

    def install(self, version="0.4.0", **extra):
        kit = {"name": "kkwari", "version": version, "private": True, "license": "MIT",
               "bin": {"kkwari": "packages/kkwari/bin.mjs"}, "engines": {"node": ">=24"}, **extra}
        self.dist.parent.mkdir(parents=True, exist_ok=True)
        self.vendor.parent.mkdir(exist_ok=True)
        with tarfile.open(self.dist, "w:gz") as tar:
            for name, data in [("LICENSE", (self.source / "LICENSE").read_bytes()), ("package.json", json.dumps(kit).encode()), ("packages/kkwari/bin.mjs", b"// test")]:
                entry = tarfile.TarInfo("package/" + name)
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))
        shutil.copyfile(self.dist, self.vendor)
        integrity = "sha512-" + base64.b64encode(hashlib.sha512(self.dist.read_bytes()).digest()).decode()
        root = json.loads((self.source / "package.json").read_bytes())
        packages = {
            "": {k: root[k] for k in ("name", "version", "license", "engines", "devDependencies")},
            "node_modules/kkwari": {"version": version, "resolved": "file:vendor/" + PACKAGE, "dev": True,
                                    "integrity": integrity, "license": kit["license"], "bin": kit["bin"],
                                    "engines": kit["engines"]},
        }
        self.lock.write_text(json.dumps({"name": "print-club", "version": "1.0.0", "lockfileVersion": 3,
                                         "requires": True, "packages": packages}))

    def invoke(self, output=None, success=False):
        dest = output or self.output
        occupied = os.path.lexists(dest)
        result = subprocess.run([sys.executable, self.tool, self.app, dest], cwd=self.work, capture_output=True,
                                text=True, env={"PATH": ""}, timeout=10)
        self.assertEqual(result.returncode, 0 if success else 1, result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        if success:
            report = json.loads(result.stdout)
            self.assertTrue(report["ok"])
            self.assertEqual(report["sha256"], hashlib.sha256(dest.read_bytes()).hexdigest())
        elif not occupied:
            self.assertFalse(os.path.lexists(dest))

    def test_only_the_reproducible_install_sources_survive(self):
        self.invoke(success=True)
        later = self.work / "나중.zip"
        os.utime(self.source / "package.json", (1234567890, 1234567890))
        self.invoke(later, True)
        self.assertEqual(self.output.read_bytes(), later.read_bytes())
        with zipfile.ZipFile(self.output) as archive:
            expected = {p.relative_to(self.source).as_posix(): p for p in self.source.rglob("*")
                        if p.is_file() and p.name != ".gitignore"}
            expected.update({"package-lock.json": self.lock, "vendor/" + PACKAGE: self.vendor})
            self.assertEqual(archive.namelist(), sorted("print-club/" + key for key in expected))
            for info in archive.infolist():
                self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(info.external_attr >> 16, 0o100644)
                self.assertEqual(archive.read(info), expected[info.filename.split("/", 1)[1]].read_bytes())

    def test_bilingual_docs_are_paired_even_if_written_after_the_build(self):
        (self.source / DOCS[0]).write_text("English")
        self.invoke()
        (self.source / DOCS[1]).write_text("한국어", encoding="utf-8")
        self.invoke(success=True)
        with zipfile.ZipFile(self.output) as archive:
            for name in DOCS:
                self.assertEqual(archive.read("print-club/" + name), (self.source / name).read_bytes())

    def test_source_edits_and_unknown_files_cannot_be_packaged(self):
        for root, name in [(self.source, "web/app.mjs"), (self.app, "server/main.go"),
                           (self.app, "engine/host.json"), (self.app, "engine/features/market/mod.rs")]:
            file = root / name
            before = file.read_bytes()
            file.write_bytes(before + b" ")
            self.invoke()
            file.write_bytes(before)
        for name in ["server/private.key", "web/new.mjs", ".env", "club.json", "web/..\\db", "workflows/key.json"]:
            for root in (self.source, self.app):
                (root / name).write_text("same change")
            self.invoke()
            for root in (self.source, self.app):
                (root / name).unlink()
        (self.app / "vendor/extra.tgz").write_text("old")
        self.invoke()

    def test_package_and_lock_are_pinned(self):
        self.dist.write_bytes(b"other build")
        self.invoke()
        self.install("0.3.0")
        self.invoke()
        self.install(peerDependencies={"react": "*"}, peerDependenciesMeta={"react": {"optional": True}})
        self.invoke()
        self.install()
        original = self.lock.read_bytes()
        for key, value in [("integrity", "sha512-fake"), ("resolved", "file:../other.tgz"), ("link", True)]:
            data = json.loads(original)
            data["packages"]["node_modules/kkwari"][key] = value
            self.lock.write_text(json.dumps(data))
            self.invoke()
        self.lock.write_bytes(original.replace(b'{"name":', b'{"token":"secret","name":', 1))
        self.invoke()

    def test_matching_copies_cannot_disguise_a_secret_or_an_unlocked_dependency(self):
        for name, data in [
            ("server/main.go", b"-----BEGIN %s-----" % b"OPENSSH PRIVATE KEY"),
            ("web/prints.webp", b"unexpected customer data"),
            ("package.json", json.dumps({**json.loads((self.source / "package.json").read_bytes()),
                                         "optionalDependencies": {"extra": "file:../extra"}}).encode()),
        ]:
            before = (self.source / name).read_bytes()
            for root in (self.app, self.source):
                (root / name).write_bytes(data)
            self.invoke()
            for root in (self.app, self.source):
                (root / name).write_bytes(before)

    def test_relative_external_paths(self):
        sub = self.work / "launch"
        sub.mkdir()
        result = subprocess.run([sys.executable, self.tool, "../" + self.app.name, "../print-club.zip"],
                                cwd=sub, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.output.is_file())

    def test_existing_or_aliased_paths_are_untouched(self):
        self.output.write_bytes(b"keep")
        self.invoke()
        self.assertEqual(self.output.read_bytes(), b"keep")
        alias = self.work / "alias"
        alias.symlink_to(self.work, target_is_directory=True)
        self.invoke(alias / "new.zip")
        self.invoke(self.source / "new.zip")
        self.invoke(self.app / "new.zip")
        self.output.unlink()
        self.output.symlink_to(self.work / "missing")
        self.invoke()
        self.assertTrue(self.output.is_symlink())
        self.assertFalse((self.work / "missing").exists())

    def test_source_and_package_links_are_rejected(self):
        for file in (self.source / "web/index.html", self.app / "host.json", self.vendor, self.dist, self.lock):
            saved = self.work / "saved"
            file.rename(saved)
            file.symlink_to(saved)
            self.invoke()
            file.unlink()
            os.link(saved, file)
            self.invoke()
            saved.unlink()
        (self.source / "web").rename(self.work / "web")
        (self.source / "web").symlink_to(self.work / "web", target_is_directory=True)
        self.invoke()


if __name__ == "__main__":
    unittest.main()
