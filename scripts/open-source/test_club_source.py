"""Fast Git/ZIP checks. KKWARI_CLUB_E2E=1 also rebuilds and runs both archives."""
import csv
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import candidate
import club_source
import preview


NAME = "kkwari-0.4.0-club-source"
COMMANDS = """rustup target add wasm32-unknown-unknown
(cd ../kkwari-0.4.0-source-candidate && npm run pack:framework)
mkdir -p vendor
cp ../kkwari-0.4.0-source-candidate/dist/framework/kkwari-0.4.0.tgz vendor/
npm install --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
(cd server && go test ./...)
npm run server
npm start
"""


class ClubSource(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.commit = preview.resolve("HEAD")
        cls.entries = preview.tree(cls.commit)
        cls.payloads = club_source.artifacts(cls.commit)
        cls.zip = cls.payloads[NAME + ".zip"]
        with zipfile.ZipFile(io.BytesIO(cls.zip)) as source:
            cls.files = {p.removeprefix(NAME + "/"): source.read(p) for p in source.namelist()}

    def test_exact_sources_without_history_images_sdk_or_ledger(self):
        original = club_source.archive.sources() - {"web/README.md", "web/prints.webp"}
        self.assertEqual(len(original), 84)
        self.assertEqual(self.files.keys(), original | {"README.md", "README.ko.md", "THIRD_PARTY.md"})
        self.assertFalse(any(b".webp" in b or b"image/webp" in b for b in self.files.values()))
        self.assertNotIn(b"<img", self.files["web/index.html"])
        self.assertNotIn(b"url(", self.files["web/style.css"])
        for sku in ("blue", "coast", "sun", "forest", "ink", "lemon"):
            self.assertEqual(self.files["web/index.html"].count(f'data-sku="{sku}"'.encode()), 1)
            self.assertIn(f".art[data-sku={sku}]".encode(), self.files["web/style.css"])
        sources = preview.blobs(self.entries, ["examples/club/" + p for p in original])
        for name in original - {"web/index.html", "web/style.css"}:
            data = sources["examples/club/" + name]
            if name == "server/assets.go":
                data = data.replace(b', "prints.webp"', b'').replace(b', ".webp": "image/webp"', b'')
            if name == "server/main_test.go":
                data = data.replace(b" prints.webp", b"").replace(b'"/prints.webp": "image/webp", ', b'')
            self.assertEqual(self.files[name], data, name)
        self.assertEqual(self.files["LICENSE"], preview.blobs(self.entries, ["LICENSE"])["LICENSE"])
        self.assertEqual(json.loads(self.files["package.json"])["devDependencies"],
                         {"kkwari": "file:vendor/kkwari-0.4.0.tgz"})

    def test_install_instructions_and_notices(self):
        for name in ("README.md", "README.ko.md"):
            guide = self.files[name].decode()
            self.assertEqual(re.findall(r"```sh\n([\s\S]*?)```", guide), [COMMANDS])
            for marker in (self.commit, "](LICENSE)", "](THIRD_PARTY.md)", "codes.mina", "club.json",
                           "31,000", "56,000", "WebSocket", "SSE", "engine/features/"):
                self.assertIn(marker, guide)
        self.assertIn(b"github.com/gorilla/websocket v1.5.3", self.files["THIRD_PARTY.md"])

    def test_reproducible_and_traceable(self):
        self.assertEqual(club_source.artifacts(self.commit), self.payloads)
        digest = sha256(self.zip).hexdigest()
        self.assertEqual(self.payloads[NAME + ".zip.sha256"], f"{digest}  {NAME}.zip\n".encode())
        rows = list(csv.DictReader(io.StringIO(self.payloads[NAME + ".files.csv"].decode())))
        self.assertEqual([row["path"] for row in rows], sorted(self.files))
        with zipfile.ZipFile(io.BytesIO(self.zip)) as source:
            self.assertEqual(source.namelist(), [NAME + "/" + p for p in sorted(self.files)])
            for item, row in zip(source.infolist(), rows):
                self.assertEqual(item.external_attr >> 16, 0o100644)
                self.assertEqual(item.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(row["sha256"], sha256(source.read(item)).hexdigest())
                self.assertEqual(row["source"], self.commit)
                self.assertNotIn("..", row["origin"])
                self.assertFalse(row["origin"].startswith("/"))

    def test_drift_or_private_material_fails_before_output(self):
        read = preview.blobs
        for name, old, new in [
            ("scripts/club/archive.py", b"def sources", b"def changed"),
            ("examples/club/web/index.html", b"<img ", b"<img loading=lazy "),
            ("examples/club/web/style.css", b"300% 224%", b"300% 223%"),
            ("examples/club/server/assets.go", b'"prints.webp"', b'"prints.webp", "prints.webp"'),
            ("examples/club/server/main_test.go", b"image/webp", b"image/png"),
            ("examples/club/package.json", b"file:vendor/", b"file:elsewhere/"),
            ("examples/club/package.json", b'"setup":', b'"preinstall":'),
            ("packages/kkwari/manifest.json", b'"type":', b'"peerDependencies":{"react":"*"},"type":'),
            ("examples/club/LICENSE", b"MIT License", b"Missing"),
            ("scripts/open-source/club-source/README.ko.txt", b"@RUN@", b"npm ci"),
            ("scripts/open-source/club-source/prints.css", b"/* The", b"@import url(cover); /* The"),
            ("examples/club/web/ui.mjs", b"// DOM", b"// \0"),
            ("examples/club/web/ui.mjs", b"// DOM", b"// /Us" + b"ers/local/code"),
            ("examples/club/web/ui.mjs", b"// DOM", b"// /private/var/" + b"folders/abc/foo"),
            ("examples/club/web/ui.mjs", b"// DOM", b"// data:image/png;base64,iVBOR"),
        ]:
            def changed(entries, names):
                data = read(entries, names)
                self.assertNotIn("examples/club/web/prints.webp", data)
                if name in data:
                    self.assertIn(old, data[name])
                    data[name] = data[name].replace(old, new)
                return data

            with self.subTest(name=name, old=old), tempfile.TemporaryDirectory() as folder, \
                    patch.object(preview, "blobs", changed):
                with self.assertRaises(ValueError):
                    club_source.build(self.commit, folder)
                self.assertEqual(list(Path(folder).iterdir()), [])

    def test_output_alias_and_replacement(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            sibling = root / "other.zip"
            sibling.write_bytes(b"keep")
            path = root / (NAME + ".zip")
            path.symlink_to(sibling)
            with self.assertRaises(ValueError):
                club_source.build(self.commit, root)
            path.unlink()
            club_source.build(self.commit, root)
            self.assertEqual(sibling.read_bytes(), b"keep")
            self.assertEqual(path.read_bytes(), self.zip)
            club_source.verify(self.commit, root)
            for name, body in self.payloads.items():
                (root / name).write_bytes(body + b"wrong")
                with self.assertRaises(ValueError):
                    club_source.verify(self.commit, root)
                (root / name).write_bytes(body)

    @unittest.skipUnless(os.environ.get("KKWARI_CLUB_E2E") == "1", "requires Rust, Go and Playwright Chromium")
    def test_install_reinstall_and_real_browser_order(self):
        with tempfile.TemporaryDirectory(prefix="club source ") as temp:
            root = Path(temp).resolve()
            kit = "kkwari-0.4.0-source-candidate"
            with zipfile.ZipFile(io.BytesIO(candidate.artifacts(self.commit)[kit + ".zip"])) as source:
                source.extractall(root)
            (root / kit / candidate.BIN).chmod(0o755)
            candidate.run(root / kit, "npm", "run", "pack:framework")
            lock = None
            for folder, operation in (("first", "install"), ("again", "ci")):
                with zipfile.ZipFile(io.BytesIO(self.zip)) as source:
                    source.extractall(root / folder)
                app = root / folder / NAME
                (app / "vendor").mkdir()
                shutil.copy(root / kit / "dist/framework/kkwari-0.4.0.tgz", app / "vendor")
                if lock:
                    (app / "package-lock.json").write_bytes(lock)
                self.assertFalse((app.parent / "npm-cache").exists())
                candidate.run(app, "npm", operation, "--offline", "--ignore-scripts", "--no-audit", "--no-fund")
                lock = (app / "package-lock.json").read_bytes()
                self.assertEqual(set(json.loads(lock)["packages"]), {"", "node_modules/kkwari"})
            check = json.loads(candidate.run(app, "npm", "test").splitlines()[-1])
            build = json.loads(candidate.run(app, "npm", "run", "build").splitlines()[-1])
            for result, runs in ((check, 102), (build, 204)):
                self.assertIs(result["ok"], True)
                self.assertEqual((result["cases"], result["runs"]), (34, runs))
            self.assertEqual(build["hosted"], ["gallery", "market", "pulse", "social"])
            self.assertIs(build["requiresEndpoint"], False)
            candidate.run(app / "server", "go", "test", "-race", "-count=1", "./...")
            candidate.run(app, "npm", "run", "server")
            # Run the same service, rendering, concurrency and recovery tests as
            # the full example. The alternate assets get their own report type.
            report = json.loads(subprocess.check_output(
                ["node", "scripts/club/verify.mjs", "--app", str(app), "--companion"],
                cwd=preview.ROOT, timeout=600))
            self.assertIs(report["ok"], True)
            self.assertEqual(report["focus"], "companion")
            self.assertEqual(report["product"]["wasmSha256"], build["wasmSha256"])
            self.assertEqual(report["product"]["assets"]["files"], 30)
            self.assertEqual(list(report["browsers"]), os.environ.get("KKWARI_BROWSERS", "chromium").split(","))
            for name, row in report["browsers"].items():
                self.assertEqual(row["journey"]["amountKrw"], 56000, name)
                self.assertEqual(row["panelLifetime"]["staleOrders"], 0, name)
                self.assertEqual(row["panelLifetime"]["orderKrw"], 31000, name)
                self.assertEqual(row["faults"]["blockedLocal"], 12, name)
                self.assertEqual((row["faults"]["http"], row["faults"]["ws"]), (0, 0), name)
                self.assertEqual(row["race"]["stored"], 1, name)
                self.assertEqual(row["restart"]["oldCookie"], 401, name)


if __name__ == "__main__":
    unittest.main()
