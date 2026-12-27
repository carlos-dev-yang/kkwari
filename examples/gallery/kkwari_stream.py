"""Small synchronous reader for the kkwari SSE profile on local demo origins.

Exactly one call may be outstanding. The adapter never retries a submission.
It prints no connection IDs and has no knowledge of gallery actions.
"""
from copy import deepcopy
from http.client import HTTPConnection
import json
import re
from urllib.parse import urlsplit

PROTOCOL = "relay.stream/2"
LIMIT = 524288


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("DUPLICATE_KEY")
        result[key] = value
    return result


def number(value):
    parsed = int(value)
    if value == "-0" or abs(parsed) > 9007199254740991:
        raise ValueError("INVALID_NUMBER")
    return parsed


def invalid(_):
    raise ValueError("INVALID_NUMBER")


def event(stream):
    # The publisher uses LF, one id and a single JSON data line per frame.
    parts, key = [], None
    left = LIMIT + 256
    while left:
        line = stream.readline(left)
        if not line:
            raise EOFError("DISCONNECTED")
        left -= len(line)
        line = line.rstrip(b"\r\n")
        if not line:
            if parts:
                data = b"\n".join(parts)
                if len(data) > LIMIT:
                    break
                try:
                    packet = json.loads(data.decode("utf-8"), object_pairs_hook=unique,
                                        parse_int=number, parse_float=invalid, parse_constant=invalid)
                    inspect(packet)
                except RecursionError:
                    raise ValueError("INVALID_DEPTH") from None
                return key, packet
        elif line.startswith(b"id: "):
            key = line[4:].decode("ascii")
        elif line.startswith(b"data: "):
            parts.append(line[6:])
    raise ValueError("TOO_LARGE")


def inspect(value, depth=0):
    if depth > 32:
        raise ValueError("INVALID_DEPTH")
    if isinstance(value, str):
        value.encode("utf-8")
    elif isinstance(value, dict):
        for k, v in value.items():
            k.encode("utf-8")
            inspect(v, depth + 1)
    elif isinstance(value, list):
        for item in value:
            inspect(item, depth + 1)


def text(v):
    return type(v) is str and bool(v)


def shape(obj, required, optional=()):
    return (isinstance(obj, dict) and set(required) <= obj.keys()
            and obj.keys() <= set(required).union(optional))


def column(c):
    keys = ("name", "unit", "label")
    if not shape(c, keys, ("columns",)) or not all(text(c[k]) for k in keys):
        return False
    if c["unit"] == "rows":
        return isinstance(c.get("columns"), list) and all(map(column, c["columns"]))
    return "columns" not in c


def offer(a):
    return (shape(a, ("action", "access"), ("description", "inputSchema")) and text(a["action"])
            and a["access"] in ("local", "write", "read")
            and ("description" not in a or text(a["description"]))
            and isinstance(a.get("inputSchema", {}), dict))


def checked(v):
    fields = ("protocol", "lang", "revision", "busy", "rows", "columns", "actions")
    if (not shape(v, fields, ("code",)) or v["protocol"] != "relay.view/1"
            or type(v["busy"]) is not bool or v["lang"] not in ("ko", "en")
            or not text(v["revision"]) or len(v["revision"]) > 80
            or ("code" in v and not text(v["code"]))
            or not all(isinstance(v[k], list) for k in ("rows", "actions", "columns"))
            or not all(isinstance(r, dict) for r in v["rows"])
            or not all(map(offer, v["actions"])) or not all(map(column, v["columns"]))
            or (v["busy"] and v["actions"])
            or len(set(a["action"] for a in v["actions"])) != len(v["actions"])):
        raise ValueError("INVALID_VIEW")
    return v


FRAMES = {
    "view": (("view",), ("settles",)), "ping": ((), ()), "end": (("code",), ()),
    "result": (("call", "at"), ()), "rejected": (("call", "code"), ("path",)),
}


class Stream:
    def __init__(self, url):
        addr = urlsplit(url)
        if (addr.scheme != "http" or addr.hostname != "127.0.0.1" or not addr.port
                or addr.netloc != f"127.0.0.1:{addr.port}" or addr.query or addr.fragment
                or not re.fullmatch(r"/[a-z][a-z0-9-]*", addr.path)):
            raise ValueError("LOCAL_DEMO_URL_REQUIRED")
        self.port = addr.port
        self.origin = "http://" + addr.netloc
        self.base = addr.path + "/view/"
        self.link = HTTPConnection("127.0.0.1", self.port, timeout=24)
        self.identity = self.view = self.pending = self.receipt = None
        self.seq = self.call = 0

    def send(self, action, args):
        if self.pending is not None:
            raise ValueError("BUSY")
        if not self.view or action not in [a["action"] for a in self.view["actions"]]:
            raise ValueError("NOT_ALLOWED")
        self.call += 1
        self.pending = self.seq
        body = json.dumps(dict(protocol=PROTOCOL, call=self.call, action=action,
                               revision=self.view["revision"], input=args)).encode()
        post = HTTPConnection("127.0.0.1", self.port, timeout=8)
        try:
            post.request("POST", self.base + "intent", body,
                         {"Origin": self.origin, "Content-Type": "application/json",
                          "X-Relay-View": self.identity})
            if post.getresponse().status != 202:
                raise ValueError("SUBMISSION_NOT_ACKNOWLEDGED")
            # Only the numbered downlink may settle the pending operation.
        finally:
            post.close()

    def snapshot(self):
        if self.view is None:
            return None
        current = deepcopy(self.view)
        if self.pending is not None:
            current.update(busy=True, actions=[])
        return current

    def accept(self, key, packet):
        kind = packet.get("kind") if isinstance(packet, dict) else None
        if not text(kind) or kind not in FRAMES:
            raise ValueError("INVALID_FRAME")
        required, optional = FRAMES[kind]
        if (not shape(packet, ("protocol", "seq", "id", "kind") + required, optional)
                or any(k in packet and not text(packet[k]) for k in ("code", "path"))):
            raise ValueError("INVALID_FRAME")
        if self.identity is None:
            self.identity = packet["id"]
            if not text(self.identity) or not re.fullmatch(r"[a-zA-Z0-9.-]{1,100}", self.identity):
                raise ValueError("INVALID_SESSION")
        self.seq += 1
        if (packet["protocol"] != PROTOCOL or packet["id"] != self.identity
                or key != f"{self.identity}/{self.seq}" or type(packet["seq"]) is not int
                or packet["seq"] != self.seq):
            raise ValueError("INVALID_SEQUENCE")
        if kind == "end":
            raise ValueError(packet["code"])
        if kind == "view":
            value = checked(packet["view"])
            if "settles" in packet:
                number = packet["settles"]
                if (self.pending is None or type(number) is not int or number != self.call
                        or self.receipt is not None or value["busy"]):
                    raise ValueError("INVALID_RECEIPT")
                self.receipt = (self.seq, value)
            if (self.view and value["revision"] == self.view["revision"]
                    and json.dumps(value["actions"]) != json.dumps(self.view["actions"])):
                raise ValueError("INVALID_VIEW")
            self.view = value
            return dict(seq=self.seq, kind=kind, view=self.snapshot())
        if not self.view:
            raise ValueError("NO_VIEW")
        if kind == "ping":
            return None
        if self.pending is None or type(packet["call"]) is not int or packet["call"] != self.call:
            raise ValueError("INVALID_CALL")
        if kind == "rejected" and self.receipt is None:
            self.pending = None
            raise ValueError(packet["code"])
        at = packet.get("at")
        if kind != "result" or type(at) is not int or self.receipt is None or self.receipt[0] != at:
            raise ValueError("INVALID_RECEIPT")
        value = deepcopy(self.receipt[1])
        self.pending = self.receipt = None
        return dict(seq=self.seq, kind=kind, call=self.call, at=at, view=value)

    def read(self):
        try:
            self.link.request("GET", self.base + "stream",
                              headers={"Origin": self.origin, "Accept": "text/event-stream"})
            with self.link.getresponse() as response:
                if response.status != 200 or response.headers.get_content_type() != "text/event-stream":
                    raise ValueError("STREAM_REQUIRED")
                while True:
                    incoming = self.accept(*event(response))
                    if incoming:
                        yield incoming
        finally:
            self.close()

    def close(self):
        self.link.close()
        self.view = self.identity = self.receipt = None
