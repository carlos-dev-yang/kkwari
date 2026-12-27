"""The optional run-only archive is bound to a verified, self-contained app."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import runtime


def browser():
    # Synthetic run. Use different timings and feed progress from the real machines.
    def signout(actor, lost):
        return dict(status=204, browserStatus=None if lost else 204, lostBeforeHeaders=lost,
                    setsCookie=False, posts=1, wirePosts=1, reloads=1, reads=1, bound=True,
                    missing=403, stale=403, cookieKept=True, draftKept=True, savedBy=actor, saved=1)

    return dict(
        version="117.2",
        journey=dict(documents=4, workers=4, wasmResources=4, writes=13, orders=1, amountKrw=56000,
                     stage="cancelled", stock=84, comments=1, round=2, jsErrors=0),
        switchAccount=dict(early="mina", owner="curator", savedBy="curator", revoked=True),
        race=dict(stock=[1, 0], contenders=2, statuses=[200, 409], stored=1, amountKrw=29000,
                  rejected="STALE_RESOURCE", shortage=True),
        resetBeforeHeaders=dict(http=["market.order", "market.status"], references=1, stored=1, amountKrw=31000),
        continuous=dict(chart=dict(ms=84, minutes=5, localOutbound=0, lateTickIgnored=True),
                        timeline=dict(stored=12, observed=[1, 2, 5, 9, 13], whileBehind=[1, 2, 5, 9],
                                      supersededWriteOffers=0)),
        faults=dict(blockedLocal=12, http=0, ws=0, delayed=[31000, 84000], orders=1, orderKrw=56000,
                    orderTrace=[dict(via="http", action="market.order"), dict(via="http", action="market.status")],
                    voteTrace=[dict(via="ws", action="gallery.cast"), dict(via="http", action="gallery.status")],
                    reattached=[2, 9, 1], revoked=True, connection=["online", "reconnecting", "online"],
                    interrupted="CLOSED", savedOffer="FORBIDDEN"),
        restart=dict(oldCookie=401, oldPassword=401, orders=1, amountKrw=56000, post=True, votes=2),
        stalled=dict(affected=["market", "pulse"], unaffected=["gallery", "social"], observed=[31000, 56000],
                     orders=0, transitions=["online", "delayed", "reconnecting", "delayed", "online"],
                     reattached=True, dropped=[1, 17]),
        logout=dict(delayed=signout("curator", False), lost=signout("curator", True),
                    sameActorDelayed=signout("mina", False), sameActorLost=signout("mina", True)),
    )


def sha(data):
    return hashlib.sha256(data).hexdigest()


class RunArchive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="reader 호스트 ")
        self.addCleanup(tmp.cleanup)
        self.app = Path(tmp.name).resolve() / "local build"
        self.app.mkdir()
        (self.app / "LICENSE").write_bytes(b"MIT terms")
        self.names = sorted(Path(__file__).with_name("runtime-files.txt").read_text().split())
        self.assertEqual(len(self.names), 31)
        for name in self.names:
            file = self.app / name
            file.parent.mkdir(exist_ok=True, parents=True)
            file.write_bytes(name.encode())
        wasm = b"\x00asm\x01\x00\x00\x00"
        (self.app / "dist/kkwari/engine.wasm").write_bytes(wasm)
        self.binding = self.app / "dist/kkwari/binding.mjs"
        self.binding.write_text("export default " + json.dumps(dict(buildId="b" * 64, wasmSha256=sha(wasm))) + "\n")
        (self.app / "club").write_bytes(b"test-server")
        (self.app / "club.json").write_text("private ledger")
        (self.app / "web/private.txt").write_text("private note")
        self.report = self.app.parent / "review.json"
        self.review = {
            "ok": True,
            "totalMs": 5100,
            "browsers": {"chromium": browser()},
            "product": {
                "goSha256": sha(b"test-server"), "buildId": "b" * 64,
                "wasmBytes": len(wasm), "wasmSha256": sha(wasm), "assets": self.assets(),
            },
        }
        self.report.write_text(json.dumps(self.review))
        self.output = self.app.parent / "runtime.zip"

    def assets(self):
        rows = [[name, sha((self.app / name).read_bytes())] for name in self.names]
        return {"files": len(rows), "sha256": sha(json.dumps(rows, separators=(",", ":")).encode())}

    def rejected(self, data):
        self.report.write_text(data if isinstance(data, str) else json.dumps(data))
        with patch.object(runtime, "collect"), patch.object(runtime, "notices", return_value=b"notes") as notes:
            with self.assertRaises(ValueError):
                runtime.create(self.app, self.report, self.output)
            notes.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_empty_browser_cannot_create_zip(self):
        self.rejected({**self.review, "browsers": {"chromium": {}}})

    def test_browser_choices_and_variable_observations(self):
        for names in (["firefox"], ["webkit"], ["chromium", "webkit", "firefox"]):
            with self.subTest(names=names):
                browsers = {name: browser() for name in names}
                row = browsers[names[0]]
                row["version"] = "146.0.1234.12"
                row["resetBeforeHeaders"]["http"] = ["market.order"] * 3
                row["continuous"]["chart"]["ms"] = 0
                row["continuous"]["timeline"].update(observed=[1, 3, 6, 10, 11, 13], whileBehind=[1, 3, 10])
                row["stalled"]["dropped"] = [21, 4]
                runtime.inputs(self.app, {**self.review, "totalMs": 31001, "browsers": browsers})

    def test_all_browsers_and_flows_must_pass(self):
        for name in browser():
            row = browser()
            del row[name]
            with self.subTest(missing=name):
                self.rejected({**self.review, "browsers": {"webkit": browser(), "firefox": row}})
        for fields in ({"ok": 1}, {"totalMs": False}, {"browsers": []}, {"browsers": {"edge": browser()}},
                       {"browsers": {"chromium": {**browser(), "ok": False}}}):
            with self.subTest(keys=list(fields)):
                self.rejected({**self.review, **fields})
        for path, value in (
            ("version", "latest"), ("version", 153.0), ("journey.orders", True), ("journey.jsErrors", 1),
            ("journey.workers", 3), ("journey.stage", "ordered"), ("switchAccount.revoked", 1),
            ("race.stored", 2), ("race.stock", [True, False]), ("race.statuses", [200, 200]),
            ("resetBeforeHeaders.references", 2), ("resetBeforeHeaders.http", ["market.order"]),
            ("resetBeforeHeaders.http", ["market.status", "market.order"]),
            ("continuous.chart.localOutbound", 1), ("continuous.chart.ms", -5),
            ("continuous.timeline.observed", [1, 4, 3, 5, 13]), ("continuous.timeline.whileBehind", [1, 13]),
            ("continuous.timeline.supersededWriteOffers", 1), ("faults.ws", 1), ("faults.http", False),
            ("faults.savedOffer", "OK"), ("faults.voteTrace", []), ("faults.reattached", [2, 0, 1]),
            ("restart.oldCookie", 200), ("restart.post", False), ("stalled.orders", 1),
            ("stalled.dropped", [False, 2]), ("stalled.transitions", ["online", "delayed"]),
            ("logout.lost.browserStatus", 204), ("logout.sameActorLost.wirePosts", 2),
            ("logout.sameActorDelayed.setsCookie", True), ("logout.delayed.draftKept", False),
        ):
            row = browser()
            target = row
            *keys, last = path.split(".")
            for key in keys:
                target = target[key]
            target[last] = value
            with self.subTest(failed=path):
                self.rejected({**self.review, "browsers": {"chromium": browser(), "webkit": row}})

    def test_duplicate_keys_and_inconsistent_fingerprints_stop_before_output(self):
        raw = json.dumps(self.review)
        for key in ("ok", "chromium", "stored", "buildId"):
            with self.subTest(duplicate=key):
                self.rejected(raw.replace(f'"{key}":', f'"{key}":null,"{key}":', 1))
        for key, value in (("goSha256", "0" * 64), ("buildId", "a" * 64), ("wasmSha256", "f" * 64),
                           ("wasmBytes", 8.0), ("assets.files", 31.0), ("assets.sha256", "c" * 64)):
            report = deepcopy(self.review)
            target = report["product"]
            if key.startswith("assets."):
                target = target["assets"]
            target[key.split(".")[-1]] = value
            with self.subTest(failed=key):
                self.rejected(report)
        original = self.binding.read_text()
        for bad in (original.replace("export default ", ""), original.replace('"buildId":', '"buildId":0,"buildId":'),
                    original.replace("b" * 64, "x" * 64), original.replace(self.review["product"]["wasmSha256"], "a" * 64)):
            self.binding.write_text(bad)
            report = deepcopy(self.review)
            report["product"]["assets"] = self.assets()
            if "x" * 64 in bad:
                report["product"]["buildId"] = "x" * 64
            self.rejected(report)

    def test_changed_app_and_failed_reviews_stop_before_packaging(self):
        for name in ("club", "web/app.mjs", "dist/kkwari/engine.wasm"):
            path = self.app / name
            saved = path.read_bytes()
            path.write_bytes(b"unverified")
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Different"):
                runtime.inputs(self.app, self.review)
            path.write_bytes(saved)
        for change in ({"ok": False}, {"browsers": {}}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                runtime.inputs(self.app, {**self.review, **change})

    def test_public_files_only_and_no_replacement(self):
        # Source identity is tested separately by archive_test.py. Notices
        # require a real Rust toolchain and the reviewed Go executable.
        with patch.object(runtime, "collect"), patch.object(runtime, "notices", return_value=b"notices"):
            result = runtime.create(self.app, self.report, self.output)
            self.assertEqual(result["files"], len(self.names) + 4)
            data = self.output.read_bytes()
            with self.assertRaises(ValueError):
                runtime.create(self.app, self.report, self.output)
            self.assertEqual(self.output.read_bytes(), data)
        with zipfile.ZipFile(self.output) as package:
            self.assertEqual(package.getinfo("print-club/club").external_attr >> 16, 0o100755)
            self.assertNotIn("print-club/club.json", package.namelist())
            self.assertNotIn("print-club/web/private.txt", package.namelist())
            self.assertEqual(package.read("print-club/LICENSE"), b"MIT terms")
            self.assertEqual(package.read("print-club/THIRD-PARTY.txt"), b"notices")


if __name__ == "__main__":
    unittest.main()
