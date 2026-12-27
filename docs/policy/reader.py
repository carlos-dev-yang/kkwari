"""Independent, standard-library-only reader of the demo's HTTP boundary.

Only docs/policy/http-check.mjs supplies the process-local demo addresses.
Any test expectations, including the commands to attempt, live outside the driver.
"""
import http.client
import json
import re
from urllib.parse import urlsplit


class Reader:
    def __init__(self, address):
        if not re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}/", address):
            raise ValueError("expected loopback demo")
        self.port = urlsplit(address).port
        self.headers = {"Origin": address[:-1], "Content-Type": "application/json"}
        self.stream = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.stream.request("POST", "/view/open", "{}", self.headers)
        self.lines = self.stream.getresponse()
        if self.lines.status != 200 or self.lines.getheader("Cache-Control") != "private, no-store":
            self.close()
            raise ValueError("open")
        message = json.loads(self.lines.readline())
        self.headers["x-relay-view"] = message["id"]
        self.view = message["view"]

    def close(self):
        self.lines.close()
        self.stream.close()

    def next(self):
        self.view = json.loads(self.lines.readline())["view"]
        return self.view

    def submit(self, message):
        request = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            request.request("POST", "/view/send", json.dumps(message), self.headers)
            reply = request.getresponse()
            return reply.status, json.loads(reply.read())
        finally:
            request.close()

    def send(self, action, **fields):
        if action not in [v["action"] for v in self.view["actions"]]:
            raise ValueError("no such offer")
        status, reply = self.submit({"revision": self.view["revision"], "action": action, "input": fields})
        if status != 200:
            raise ValueError(reply.get("error"))
        while self.view["revision"] != reply["revision"]:
            self.next()
        return self.view
