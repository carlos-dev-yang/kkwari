"""Replay a price change across a private stream, a public stream and crawler requests."""
import http.client
import json
from contextlib import closing
from pathlib import Path
import runpy
import sys
from urllib.parse import urlsplit

from reader import Reader

root = Path(__file__).resolve().parents[2]
public = runpy.run_path(str(root / "docs/check-publication.py"))
require, check, encode = [public[k] for k in ("require", "check", "encode")]
expected = json.loads((root / "tests/controller/expected.json").read_bytes())
task = json.loads((root / "docs/policy/http-task.json").read_bytes())


def read_quote(view, row, where):
    # The ordered column list determines display order. The object of typed
    # values may arrive with keys in any order. Do not equate 1, 1.0 and true.
    require([col["name"] for col in view["columns"]] == list(row), where + " columns")
    require([col["unit"] for col in view["columns"]] == expected["units"], where + " units")
    require(len(view["rows"]) == 1 and set(view["rows"][0]) == set(row), where + " keys")
    require(encode({k: view["rows"][0][k] for k in row}) == encode(row), where + " values")


def probe(urls):
    origin = urls["original"].removesuffix("/print/")
    results = []
    stale = []
    bad_pins = []

    def stage(name, which, receipt=None):
        second = expected[which]
        report = check(origin, updated_row=second)
        require(len(report["rejectedLocalCopies"]) == 8, "negative controls")
        revisions = {p["path"]: p["revision"] for p in report["pages"]}
        view = doc.view
        require(view["revision"] == revisions["/print/"], "document subscription")
        require(view["actions"] == [] and view["busy"] is False, "read-only document")
        require(encode(view["rows"]) == encode([expected["first"], second]), "published rows")
        facts = {"name": name, "published": view["rows"][1]["totalKrw"],
                 "saved": receipt["totalKrw"] if receipt else None}
        require(facts == task["stages"][len(results)], name)
        results.append({**facts, "revisions": revisions, "gets": report["gets"], "agents": report["agents"],
                        "fields": report["fields"], "rejected": report["rejectedLocalCopies"]})
        return revisions

    def obsolete(name, revisions):
        port = urlsplit(origin).port
        for path in task["changed"]:
            with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
                conn.request("GET", path + "document.json?v=" + revisions[path])
                reply = conn.getresponse()
                reply.read()
                require(reply.status == 409, "obsolete publication")
                bad_pins.append({"stage": name, "path": path, "status": reply.status})
        status, reply = personal.submit(old)
        require((status, reply["error"]) == (409, "STALE_VIEW"), "stale save")
        stale.append({"stage": name, "status": status, "error": reply["error"]})

    with closing(Reader(urls["published"])) as doc, closing(Reader(urls["personal"])) as personal, \
            closing(Reader(urls["pricing"])) as editor:
        args = {"copies": 201, "inks": 2}
        shown = personal.send("press.estimate", **args)
        read_quote(shown, expected["next"], "original")
        require("press.save" in [a["action"] for a in shown["actions"]], "original save")
        old = {"revision": shown["revision"], "action": "press.save", "input": {}}
        initial = stage("initial", "next")

        editor.send("rates.change", unitKrw=1100)
        doc.next()
        expired = personal.next()
        require(expired["rows"] == [] and expired["code"] == "STALE_RESOURCE", "expiry")
        require([a["action"] for a in expired["actions"]] == ["press.estimate"], "retract")
        raised = stage("repriced", "after")
        require(sorted(k for k in initial if initial[k] != raised[k]) == task["changed"], "changed pages")
        obsolete("repriced", initial)

        updated = personal.send("press.estimate", **args)
        read_quote(updated, expected["after"], "new price")
        receipt = personal.send("press.save")["rows"][0]
        require(receipt.get("receiptId") and receipt == {**expected["after"], "receiptId": receipt["receiptId"]},
                "private receipt")
        saved = stage("saved", "after", receipt)
        require(saved == raised, "private save changed public bytes")

        editor.send("rates.read", vendorId="b")
        editor.send("rates.change", unitKrw=1000)
        doc.next()
        verified = personal.send("press.status")["rows"][0]
        require(encode(verified) == encode(receipt), "receipt changed")
        restored = stage("reverted", "next", verified)
        require(restored == initial, "public content did not return to initial version")
        obsolete("reverted", raised)
        return {"stages": results, "stale": stale, "pins": bad_pins, "receiptVerified": True}


if __name__ == "__main__":
    print(json.dumps(probe(json.load(sys.stdin))))
