"""Check a running kkwari sample from a second language, using only Python's standard library.

python3 docs/check-publication.py http://127.0.0.1:4180
This is an independent check of the five reference documents. It never follows
untrusted links, forwards credentials, creates sessions, or invokes an action.
"""
import hashlib
import http.client
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

# The consumer's expectations are independent of the sender's field policy.
# A plausible quantity with the wrong unit is still the wrong answer.
UNITS = {
    "copies": "copy", "inks": "colour", "sheets": "sheet",
    "impressions": "impression", "packs": "pack", "printKrw": "KRW",
    "inkKrw": "KRW", "totalKrw": "KRW", "title": "text", "venue": "text",
    "startsAt": "time", "endsAt": "time",
}
SUFFIX = {"copy": "부", "colour": "도", "sheet": "장", "impression": "회", "pack": "팩", "KRW": "원"}


def require(ok, where):
    if not ok:
        raise ValueError(where)


def encode(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def check_document(raw, header, version, canonical, entry, expected):
    document = json.loads(raw.decode("utf-8"))
    require(isinstance(document, dict), "document")
    # Re-encoding also detects duplicate names, reordered escapes and noncanonical numbers.
    require(encode(document) + b"\n" == raw, "JSON bytes")
    revision = document.pop("revision")
    computed = hashlib.sha256(encode(document)).hexdigest()
    require(version == revision == header == computed, "revision")
    require(document["protocol"] == expected["protocol"] and document["kind"] == "page", "protocol")
    require(document["demo"] is True, "sample flag")
    path = urlsplit(canonical).path
    require(document["url"] == canonical, "canonical")
    require(document["lang"] == ("en" if path.startswith("/en/") else "ko"), "language")
    require(document["title"] == expected["titles"][path] == entry["displayName"], "title")
    require(document["summary"] == entry["description"], "summary")
    expected_rows = []
    if path.endswith("/print/"):
        expected_rows = expected["print"]
    elif path == "/workshops/poster/":
        expected_rows = expected["workshop"]
    # Comparing JSON bytes distinguishes 1, 1.0, true and "1" even in Python.
    rows = document["rows"]
    require(encode(rows) == encode(expected_rows), "cells")
    columns = document["columns"]
    require([c["name"] for c in columns] == (list(rows[0]) if rows else []), "columns")
    for col in columns:
        require(col["unit"] == UNITS[col["name"]], col["name"] + " unit")
        for row in rows:
            value = row[col["name"]]
            kind = str if col["unit"] in ("text", "time") else int
            require(type(value) is kind, col["name"])
    return {"path": path, "revision": revision, "fields": len(columns) * len(rows)}


class Page(HTMLParser):
    """Read the actual heading, terms, values and JSON-LD without executing scripts."""

    def __init__(self):
        super().__init__()
        self.items = []
        self.field = self.current = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "data-field" in attrs:
            self.field = attrs["data-field"]
        if tag in ("h1", "title", "dt", "dd") or (
            tag == "script" and attrs.get("type") == "application/ld+json"
        ):
            self.current = tag
            self.items.append([tag, self.field, ""])

    def handle_data(self, data):
        if self.current:
            self.items[-1][2] += data

    def handle_endtag(self, tag):
        if tag == self.current:
            self.current = None
            if tag == "dd":
                self.field = None


def display(value, unit, lang):
    if unit == "text":
        return value
    if unit == "time":
        kst = datetime.fromisoformat(value).astimezone(timezone(timedelta(hours=9)))
        return f"{kst.year}년 {kst.month}월 {kst.day}일 {kst:%H:%M} KST"
    suffix = SUFFIX[unit] if lang == "ko" else (" KRW" if unit == "KRW" else "")
    return f"{value:,}{suffix}"


def check_html(html, document):
    page = Page()
    page.feed(html.decode("utf-8"))
    page.close()

    def parts(name):
        return [value for tag, _, value in page.items if tag == name]

    require(parts("title") == parts("h1") == [document["title"]], "HTML heading")
    require(len(parts("script")) == 1, "JSON-LD count")
    ld = json.loads(parts("script")[0])
    require(ld["url"] == document["url"] and ld["name"] == document["title"], "JSON-LD identity")
    require(ld["description"] == document["summary"], "JSON-LD summary")
    fields = []
    for row in document["rows"]:
        for col in document["columns"]:
            name, label = col["name"], col["label"]
            value = display(row[name], col["unit"], document["lang"])
            fields.extend([["dt", name, label], ["dd", name, value]])
            require(label + " " + value in ld["text"], name + " JSON-LD")
    require([item for item in page.items if item[0] in ("dt", "dd")] == fields, "visible HTML fields")


def negative_controls(raw, html, entry, expected):
    """Corrupt local copies only. Make sure each error is caught for the intended reason."""
    caught = []

    def reject(case, reason, fn, *args):
        try:
            fn(*args)
        except ValueError as error:
            require(str(error) == reason, case + " wrong diagnostic")
            caught.append(case)
            return
        raise ValueError(case + " accepted")

    original = json.loads(raw)
    for case, value in [("string", "19060"), ("boolean", True), ("float", 19060.0), ("null", None),
                        ("wrongTotal", 19061), ("wrongUnit", "pack")]:
        copy = json.loads(raw)
        del copy["revision"]
        if case == "wrongUnit":
            copy["columns"][-1]["unit"] = value
            reason = "totalKrw unit"
        else:
            copy["rows"][0]["totalKrw"] = value
            reason = "cells"
        digest = hashlib.sha256(encode(copy)).hexdigest()
        copy["revision"] = digest
        reject(case, reason, check_document, encode(copy) + b"\n", digest, digest, copy["url"], entry, expected)
    price = expected["print"][1]["totalKrw"]
    visible = html.replace(f">{price:,}원</data>".encode(), f">{price + 1:,}원</data>".encode(), 1)
    structured = html.replace(f"합계 {price:,}원".encode(), f"합계 {price + 1:,}원".encode(), 1)
    reject("onlyHTML", "visible HTML fields", check_html, visible, original)
    reject("onlyJSONLD", "totalKrw JSON-LD", check_html, structured, original)
    return caught


def check(origin, *, updated_row=None):
    require(re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin), "use a local preview origin")
    port = urlsplit(origin).port
    expected = json.loads((Path(__file__).resolve().parents[1] / "tests/publication/expect.json").read_bytes())
    if updated_row is not None:
        # Independent fixture supplied by the repricing test, never a server response.
        expected["print"][1] = updated_row
    requests = 0

    def get(path, media, agent="Relay-Reader/1"):
        nonlocal requests
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            requests += 1
            connection.request("GET", path, headers={"Accept": media, "User-Agent": agent})
            reply = connection.getresponse()
            require(reply.status == 200, path + " status " + str(reply.status))
            require(reply.getheader("Set-Cookie") is None, path + " unexpected cookie")
            require(reply.getheader("Content-Type", "").split(";")[0] == media, path + " media type")
            return reply.read(), reply.getheader("Relay-Revision")
        finally:
            connection.close()

    catalog, _ = get("/.well-known/ai-catalog.json", "application/ai-catalog+json")
    manifest = json.loads(catalog)
    require(manifest["specVersion"] == "1.0", "catalog version")
    seen = {}
    rejected = []
    for entry in manifest["entries"]:
        require(entry["type"] == "application/json", "catalog media type")
        source = urlsplit(entry["url"])
        path = source.path.removesuffix("document.json")
        require(path in expected["pages"] and path not in seen, "catalog path")
        require(re.fullmatch(r"v=[0-9a-f]{64}", source.query), path + " pin")
        version = source.query[2:]
        pinned = path + "document.json?v=" + version
        # The standalone release uses a .example canonical domain. All I/O stays on loopback.
        base = source.scheme + "://" + source.netloc
        require(base in (origin, "https://relay.example") and entry["url"] == base + pinned, path + " origin")
        raw, header = get(pinned, "application/json")
        result = check_document(raw, header, version, base + path, entry, expected)
        html, revision = get(path, "text/html")
        require(revision == version, path + " HTML version")
        check_html(html, json.loads(raw))
        if path == "/print/":
            rejected = negative_controls(raw, html, entry, expected)
        for agent in expected["agents"]:
            value, revision = get(path, "text/html", agent)
            require(value == html and revision == version, path + " " + agent)
        seen[path] = result
    require(sorted(seen) == expected["pages"], "incomplete catalog")
    return {
        "ok": True,
        "origin": origin,
        "gets": requests,
        "agents": len(expected["agents"]),
        "compared": ["JSON", "HTML", "JSON-LD"],
        "rejectedLocalCopies": rejected,
        "fields": sum(item["fields"] for item in seen.values()),
        "pages": list(seen.values()),
    }


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2, "supply the local server origin")
        print(json.dumps(check(sys.argv[1]), ensure_ascii=False, indent=2))
    except (OSError, http.client.HTTPException, ValueError, LookupError, TypeError, AttributeError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        sys.exit(1)
