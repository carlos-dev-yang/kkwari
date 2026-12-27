"""Independent acceptance checks for the local verify.mjs --app report."""
import re

from archive import require


def check(value, expected, path):
    """Keep booleans, integers and null distinct even inside arrays."""
    if callable(expected):
        require(expected(value), path)
        return
    require(type(value) is type(expected), path)
    if isinstance(expected, dict):
        for name, rule in expected.items():
            require(name in value, f"Missing {path}.{name}")
            check(value[name], rule, f"{path}.{name}")
        require(len(value) == len(expected), f"Unexpected {path} fields")
    elif isinstance(expected, list):
        require(len(value) == len(expected), path)
        for i, rule in enumerate(expected):
            check(value[i], rule, f"{path}[{i}]")
    else:
        require(value == expected, path)


def positive(n):
    return type(n) is int and n > 0


def version(text):
    return isinstance(text, str) and re.fullmatch(r"[1-9][0-9]*(?:\.[0-9]+){1,3}", text)


def recovery(calls):
    # A reused connection may replay the same order. Only the last call
    # can be an explicit status lookup. Both paths must store one order.
    return (isinstance(calls, list) and len(calls) >= 2
            and all(call == "market.order" for call in calls[:-1])
            and calls[-1] in ("market.order", "market.status"))


def revisions(values):
    return (isinstance(values, list) and all(positive(n) for n in values)
            and values[:1] == [1] and all(a < b for a, b in zip(values, values[1:])))


def signout(actor, lost):
    return dict(status=204, browserStatus=None if lost else 204, lostBeforeHeaders=lost,
                setsCookie=False, posts=1, wirePosts=1, reloads=1, reads=1, bound=True,
                missing=403, stale=403, cookieKept=True, draftKept=True, savedBy=actor, saved=1)


# Business results come from acceptance.md and the scenario inputs. Timings,
# intermediate notifications and the number of dropped reads can vary.
BROWSER = dict(
    version=version,
    journey=dict(documents=4, workers=4, wasmResources=4, writes=13, orders=1, amountKrw=56000,
                 stage="cancelled", stock=84, comments=1, round=2, jsErrors=0),
    switchAccount=dict(early="mina", owner="curator", savedBy="curator", revoked=True),
    race=dict(stock=[1, 0], contenders=2, statuses=[200, 409], stored=1, amountKrw=29000,
              rejected="STALE_RESOURCE", shortage=True),
    resetBeforeHeaders=dict(http=recovery, references=1, stored=1, amountKrw=31000),
    continuous=dict(
        chart=dict(ms=lambda n: type(n) is int and n >= 0, minutes=5, localOutbound=0, lateTickIgnored=True),
        timeline=dict(stored=12, observed=revisions, whileBehind=revisions, supersededWriteOffers=0)),
    faults=dict(
        blockedLocal=12, http=0, ws=0, delayed=[31000, 84000], orders=1, orderKrw=56000,
        orderTrace=[dict(via="http", action="market.order"), dict(via="http", action="market.status")],
        voteTrace=[dict(via="ws", action="gallery.cast"),
                   dict(via=lambda via: via in ("ws", "http"), action="gallery.status")],
        reattached=[2, lambda n: positive(n) and n > 1, 1], revoked=True,
        connection=["online", "reconnecting", "online"], interrupted="CLOSED", savedOffer="FORBIDDEN"),
    restart=dict(oldCookie=401, oldPassword=401, orders=1, amountKrw=56000, post=True, votes=2),
    stalled=dict(affected=["market", "pulse"], unaffected=["gallery", "social"], observed=[31000, 56000],
                 orders=0, transitions=["online", "delayed", "reconnecting", "delayed", "online"],
                 reattached=True, dropped=[positive, positive]),
    logout=dict(delayed=signout("curator", False), lost=signout("curator", True),
                sameActorDelayed=signout("mina", False), sameActorLost=signout("mina", True)),
)


def verify(report):
    require(isinstance(report, dict) and report.keys() == {"ok", "product", "browsers", "totalMs"}
            and report["ok"] is True and positive(report["totalMs"]), "Run verify.mjs --app first")
    browsers = report["browsers"]
    require(isinstance(browsers, dict) and browsers and browsers.keys() <= {"chromium", "firefox", "webkit"},
            "Expected one or more supported browsers")
    for name, result in browsers.items():
        check(result, BROWSER, name)
        # A fresh feed starts at 1, advances at least three times while
        # behind, then catches up to the last of the twelve saved posts.
        feed = result["continuous"]["timeline"]
        seen = feed["observed"]
        require(len(seen) >= 5 and seen[-1] == 1 + feed["stored"]
                and set(feed["whileBehind"]) <= set(seen[:-1]), f"{name}.continuous.timeline")
    return report["product"]
