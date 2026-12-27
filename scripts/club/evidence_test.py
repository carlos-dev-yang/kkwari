"""Cross-check the published 0.4 measurements. Never execute submitted code."""
from collections import Counter
import json
from pathlib import Path
from statistics import median
import unittest

from review import BROWSER, check, positive, verify

ROOT = Path(__file__).resolve().parents[2] / "evidence"
BASE = ROOT / "framework/v0.4"
ENGINES = {"chromium", "webkit", "firefox"}
OLD = {"stale": "STALE_VIEW", "revoked": "FORBIDDEN"}
PANELS = dict(
    panelLifetime=dict(retained="STALE_VIEW", sameAppAction=True, secondDisposeSafe=True,
                       outbound=0, staleOrders=0, orders=1, orderKrw=31000),
    drafts=dict(posts=4, comments=1, lookups=4, repeatedWrites=0, revoked=True),
    galleryRecovery=[["gallery.cast", "gallery.status", "gallery.status"],
                     ["gallery.finish", "gallery.audit", "gallery.audit"]])
SWAP = dict(workers=1, wasmResources=1, subscriptions=[3, 0, 3], pendingKrw=31000,
            reattachedKrw=56000, localOutbound=0, reattachOutbound=0, staleOutbound=0,
            staleRejected=3, revokedRejected=3, detached=["STALE_VIEW"] * 3,
            settled="OK", raw=OLD, flow=OLD, orders=1, orderKrw=56000)


def read(name):
    return json.loads((BASE / (name + ".json")).read_bytes())


class Measurements(unittest.TestCase):
    def setUp(self):
        self.full = read("club")
        self.product = self.full["product"]
        self.archive = self.full["install"]["archive"]
        self.versions = read("together")["together"]["versions"]

    def test_worker_and_storage(self):
        self.assertIs(self.full["ok"], True)
        check(self.archive, dict(version="0.4.0", bytes=149614,
              sha256="f3ac7978844935163d5bf0674705827374e52e478975d768f7d3becd2b3c21be"), "install")
        self.assertEqual(set(self.versions), ENGINES)
        self.assertEqual(set(self.full["browsers"]), ENGINES - {"firefox"})
        self.assertEqual(self.product["goSha256"], self.full["install"]["go"]["sha256"])
        check(self.full["server"], dict(tests=28, race=True, vet=True), "Go")
        for stage, runs, views in [("check", 102, 25), ("build", 204, 50)]:
            report = self.full["install"][stage]
            for key, value in dict(ok=True, cases=34, runs=runs, commands=27, viewChecks=views,
                                   modules=["gallery", "market", "pulse", "social"]).items():
                check(report[key], value, stage + "." + key)
        for key in ("wasmSha256", "wasmBytes"):
            self.assertEqual(self.product[key], self.full["install"]["build"][key])
        for key in ("firefox", "unzip-source", "unzip-runtime"):
            report = read(key)
            self.assertEqual(verify(report), self.product)
            self.assertEqual(set(report["browsers"]), {"firefox" if key == "firefox" else "chromium"})
            for name, result in report["browsers"].items():
                self.assertEqual(result["version"], self.versions[name])
        firefox = read("panels-firefox")
        self.assertIs(firefox["ok"], True)
        self.assertEqual(firefox["product"], self.product)
        check(firefox["browsers"], {"firefox": dict(version=self.versions["firefox"], **PANELS)}, "firefox")
        self.assert_browsers(self.full)

    def assert_browsers(self, report):
        for name, result in report["browsers"].items():
            self.assertEqual(result["version"], self.versions[name])
            check(result, {**BROWSER, **PANELS}, name)
            # Reuse the independent feed catch-up check from the run-only archive.
            verify(dict(ok=True, product=report["product"], totalMs=report["totalMs"],
                        browsers={name: {k: result[k] for k in BROWSER}}))

    def test_firefox_reinstall(self):
        report = read("club-firefox")
        self.assertIs(report["ok"], True)
        self.assertEqual(report["product"], self.product)
        self.assertEqual(report["install"]["archive"], self.archive)
        self.assertEqual(set(report["browsers"]), {"firefox"})
        self.assert_browsers(report)
        check(report["renderers"]["browsers"], {"firefox": dict(version=self.versions["firefox"], **SWAP)},
              "firefox.renderers")
        self.assertEqual(report["mixed"]["combinedRuns"], 216)
        check(report["mixed"]["results"], dict(firefox=dict(stock=[84, 83, 84], orderKrw=31000,
                                                             cancelled=True, workers=1)), "firefox.mixed")

    def assert_views(self, group, names):
        self.assertEqual(group["views"], ["React", "Vue", "DOM"])
        self.assertIs(group["ok"], True)
        self.assertEqual(set(group["browsers"]), names)
        for name, result in group["browsers"].items():
            check(result, dict(version=self.versions[name], **SWAP), "renderers." + name)

    def assert_swaps(self, first, second):
        self.assert_views(first, {"chromium", "webkit"})
        self.assert_views(second, {"firefox"})

    def assert_rotations(self, together, product):
        self.assertIs(together["ok"], True)
        self.assertEqual(together["product"], product)
        self.assertEqual(together["together"]["versions"], self.versions)
        rounds = together["together"]["rounds"]
        self.assertEqual(len(rounds), 3)
        for row in rounds:
            self.assertEqual(set(row["roles"].values()), ENGINES)
            check(row, dict(roles=row["roles"], **BROWSER["journey"]), "together")
        for role in ["mina", "jun", "curator"]:
            self.assertEqual({r["roles"][role] for r in rounds}, ENGINES)

    def test_swapping_and_interoperation(self):
        self.assert_swaps(self.full["renderers"], read("renderers-firefox"))
        self.assert_rotations(read("together"), self.product)
        mixed = self.full["mixed"]
        self.assertIs(mixed["ok"], True)
        self.assertEqual(mixed["combinedRuns"], 216)
        check(mixed["results"], {k: dict(stock=[84, 83, 84], orderKrw=31000, cancelled=True, workers=1)
                                 for k in ["chromium", "webkit"]}, "mixed")
        self.assertIs(self.full["alternate"]["ok"], True)
        self.assertEqual(self.full["alternate"]["archiveSha256"], self.archive["sha256"])

    def test_source_companion(self):
        first, second = read("companion"), read("companion-firefox")
        product = first["product"]
        for key in ("wasmSha256", "wasmBytes", "buildId"):
            self.assertEqual(product[key], self.product[key])
        self.assertEqual(self.product["assets"]["files"], 31)
        self.assertEqual(product["assets"]["files"], 30)
        self.assertNotEqual(product["assets"]["sha256"], self.product["assets"]["sha256"])
        self.assertNotEqual(product["goSha256"], self.product["goSha256"])
        for report, names in [(first, {"chromium", "webkit"}), (second, {"firefox"})]:
            self.assertIs(report["ok"], True)
            self.assertEqual(report["focus"], "companion")
            self.assertEqual(report["product"], product)
            self.assertEqual(set(report["browsers"]), names)
            self.assert_browsers(report)
            with self.assertRaises(ValueError):
                verify(report)  # A companion check cannot approve a run-only ZIP.
        self.assert_rotations(read("companion-together"), product)
        self.assert_swaps(read("companion-views"), read("companion-views-firefox"))

    def test_linux_install_and_moves(self):
        report = read("portability")
        kit = report["framework"]
        self.assertIs(kit["ok"], True)
        self.assertEqual(kit["packageSha256"], self.archive["sha256"])
        self.assertEqual(kit["node"], report["system"]["node"])
        self.assertEqual(report["existingUi"], read("existing-ui")[0])
        check(kit["clients"], dict(run=[9999, 9999, 10000], mcp=[9999, 9999, 10000]), "clients")
        self.assertEqual(kit["rejectedBeforeExecution"], "$.steps[1].faults.malformed")
        self.assertEqual(len(set(report["goRaceTests"])), 28)
        linux = report["service"]["product"]
        mac = read("companion")["product"]
        for key in ("wasmSha256", "goSha256", "buildId", "assets"):
            self.assertNotEqual(linux[key], mac[key])
        for key in ("npmLock", "cargoLock", "goSha256", "wasmSha256"):
            self.assertEqual(report["install"][key], report["ci"][key])
        for method in ("install", "ci"):
            run = report[method]
            for key in ("goSha256", "wasmSha256"):
                self.assertEqual(run[key], linux[key])
            for stage, count, views in [("check", 102, 25), ("build", 204, 50)]:
                for key, value in dict(ok=True, cases=34, commands=27, runs=count, viewChecks=views,
                                       modules=["gallery", "market", "pulse", "social"]).items():
                    check(run[stage][key], value, method + "." + stage + "." + key)
            for key in ("wasmSha256", "wasmBytes"):
                self.assertEqual(run["build"][key], linux[key])
        for name, client, server, browsers in [
            ("service", linux, linux, ENGINES),
            ("macClientOnLinux", mac, linux, {"chromium"}),
            ("linuxClientOnMac", linux, mac, {"chromium"}),
        ]:
            with self.subTest(deployment=name):
                trace = report[name]
                self.assertIs(trace["ok"], True)
                self.assertEqual(trace["focus"], "companion")
                self.assertEqual(set(trace["browsers"]), browsers)
                self.assertEqual(trace["product"], dict(client, goSha256=server["goSha256"]))
                self.assert_browsers(trace)
        self.assert_views(report["renderers"], ENGINES)
        self.assert_rotations(report["together"], linux)
        pair = report["buildPair"]
        self.assertEqual(pair["chromium"], self.versions["chromium"])
        self.assertEqual(pair["builds"], [dict(buildId=p["buildId"], wasmSha256=p["wasmSha256"])
                                          for p in (mac, linux)])
        self.assertEqual(len(pair["results"]), 4)
        for index, row in enumerate(pair["results"]):
            client, binary = divmod(index, 2)
            expected = (dict(modules=["gallery", "market", "pulse", "social"], afterLogin=positive)
                        if client == binary else dict(code="INCOMPATIBLE", afterLogin=0))
            check(row, dict(client=client, binary=binary, **expected), "buildPair")

    def test_trials_and_resubmissions(self):
        primary = read("authoring-replay")
        self.assertEqual(primary["studyArchiveSha256"], read("../../authoring/summary")["archiveSha256"])
        self.assertEqual(primary["archiveSha256"], self.archive["sha256"])
        self.assertNotEqual(primary["studyArchiveSha256"], primary["archiveSha256"])
        for group, folder in [("replays", "runs"), ("integrations", "merges")]:
            self.assertEqual(sorted(row["name"] for row in primary[group]),
                             sorted(p.name for p in (ROOT / "authoring" / folder).glob("*.json")))
        for row in primary["replays"]:
            job, arm, _ = row["name"].split("-")
            self.assertEqual((row["job"], row["arm"]), (job, arm))
            check(row["results"], [{"pass": True, "observations": {"feature": 18, "ui": 9, "policy": 15}[job]}],
                  row["name"])
        for row in primary["integrations"]:
            arm = row["name"].split("-")[0]
            check(row, {"name": row["name"], "arm": arm, "complete": True, "conflicts": [],
                        "pass": True, "observations": 33,
                        "additional": dict(pairedSteps=5, workers=1 if arm == "kkwari" else 0)}, row["name"])
        origin = read("../../approval/summary")["product"]
        self.assertEqual(len({primary["studyArchiveSha256"], origin["archiveSha256"],
                              self.archive["sha256"]}), 3)
        identity = ("wasmSha256", "goSha256", "buildId")
        for key in identity:
            self.assertEqual(origin[key], self.product[key])
        expected = Counter({p.name: len(json.loads(p.read_bytes())["outcomes"])
                            for p in (ROOT / "approval/runs").glob("*.json")})
        self.assertEqual(sum(expected.values()), 9)
        for source, product in [("order-replay", self.product), ("order-companion", read("companion")["product"])]:
            with self.subTest(orders=source):
                orders = read(source)
                check(orders["product"], dict(archiveSha256=self.archive["sha256"],
                      **{key: product[key] for key in identity}), source)
                self.assertEqual(Counter(r["name"] for r in orders["results"]), expected)
                for row in orders["results"]:
                    check(row, {"name": row["name"], "pass": True, "observations": 19,
                                "orderAttempts": 1, "storedOrders": 1, "amountsKrw": [31000],
                                "staleAttempts": 0, "pageRequests": 0, "pageErrors": 0, "ms": positive}, row["name"])

    def test_measurement_scope(self):
        previous = read("../../approval/summary")["product"]["archiveSha256"]
        self.assert_costs({name: read(name) for name in ("club-start", "club-cost", "kit-cost", "kit-default-cost")},
                          previous)
        current = read("current-costs")
        self.assertEqual(set(current), {"concurrent", "sequential"})
        for run, data in current.items():
            with self.subTest(run=run):
                self.assert_costs(data, self.archive["sha256"])

    def assert_costs(self, data, sha):
        start, costs = data["club-start"], data["club-cost"]
        self.assertIs(start["ok"], True)
        self.assertIs(costs["ok"], True)
        self.assertEqual(start["wasmBytes"], self.product["wasmBytes"])
        self.assertEqual(start["chromium"], self.versions["chromium"])
        self.assertEqual(len(start["rows"]), 7)
        self.assertEqual(start["columns"], ["readyMs", "wasmFetchMs", "untilSessionMs"])
        for row in start["rows"]:
            self.assertEqual(len(row), 3)
            for ms in row:
                self.assertIn(type(ms), (float, int))
                self.assertGreaterEqual(ms, 0)
        self.assertEqual(start["median"], dict(zip(start["columns"], map(median, zip(*start["rows"])))))
        self.assertEqual(costs["archive"]["sha256"], sha)
        for name in ("caseMs", "marketMs", "allMs"):
            check(costs["warm"][name], [positive] * 3, "warm." + name)
        self.assertEqual(len(costs["warm"]["build"]), 3)
        for row in [*costs["warm"]["build"], *(edit["build"] for edit in costs["edits"]), costs["restored"]]:
            for field in ("ms", "cacheBytes"):
                check(row[field], positive, "build." + field)
        self.assertEqual(costs["cold"]["wasmBytes"], start["wasmBytes"])
        check(costs["failure"], dict(caseMs=positive, buildMs=positive,
              path="$.expect.storefront.totalKrw", preserved=True), "failure")
        self.assertEqual([step["limit"] for step in costs["edits"]], [5, 4, 3])
        for name, kind in [("kit-cost", "init"), ("kit-default-cost", "cargo")]:
            kit = data[name]
            self.assertIs(kit["ok"], True)
            self.assertEqual(kit["profiles"], kind)
            self.assertEqual(kit["tarball"], {k: costs["archive"][k] for k in ("sha256", "bytes")})
            self.assertEqual(len(kit["unchanged"]), 3)
            self.assertEqual(len(kit["edits"]), 5)
            for build in kit["unchanged"]:
                self.assertEqual(kit["first"]["wasmSha256"], build["wasmSha256"])
            self.assertEqual(kit["again"]["wasmSha256"], kit["edits"][-1]["build"]["wasmSha256"])

    def test_generated_example_and_separate_lab(self):
        counters = read("counters")
        self.assertEqual(len(counters), 3)
        self.assertEqual({row["engine"] for row in counters}, ENGINES)
        for row in counters:
            self.assertEqual(row["version"], self.versions[row["engine"]])
            self.assertIs(row["ok"], True)
            self.assertEqual(row["views"], ["React", "Vue", "DOM"])
            check(row["values"], [1, 2, 3, 4, 5, 0], "counter")
            check(row["workerWasmDownloads"], 1, "counter.wasm")
            self.assertEqual(row["stale"], "STALE_VIEW")
            observed = row["caught"]
            self.assertEqual(observed["layer"], "DOM")
            self.assertEqual(observed["expected"]["text"], "1")
            self.assertEqual(observed["actual"]["text"], "2")
            check(observed["controller"]["rows"], [{"meterCount": 1}], "counter.rows")
        lab = read("folio")
        self.assertEqual(set(lab["versions"]), ENGINES - {"firefox"})
        self.assertEqual(len(set(lab["groups"])), 32)
        self.assertEqual(lab["rows"], 210)
        check(lab["firefox"], dict(ok=True, ms=positive, site=lab["product"]["site"][:16],
                                   groups=32, rows=105, browsers=["firefox"]), "folio")

    def test_installation_in_existing_ui(self):
        reports = read("existing-ui")
        self.assertEqual(len(reports), 2)
        for report, node, npm in zip(reports, ("v24.11.1", "v26.8.1"), ("11.6.2", "11.19.0")):
            check(report, dict(ok=True, node=node, npm=npm, chromium=self.versions["chromium"],
                  ui=["react@19.3.1", "react-dom@19.3.1", "vue@3.5.48"],
                  esbuild="0.28.2", preserved=53, archiveSha256=self.archive["sha256"]), "existing-ui")

    def test_lab_pricing(self):
        report = read("pricing-lab")
        self.assertIs(report["ok"], True)
        self.assertEqual([(r["name"], r["target"]) for r in report["results"]],
                         [("chromium", "native"), ("webkit", "wasm")])
        for row in report["results"]:
            check(row["quote"], [28060, 28360], "pricing.quote")
            check(row["receipt"], 28360, "pricing.receipt")
            check(row["revertedPublic"], 28060, "pricing.public")
            check(row["pricing"], [
                dict(renderer="React", label="단가 변경", input="1100", frames=positive, observed=["1,000원", "1,100원"]),
                dict(renderer="Vue", label="단가 변경", input="1000", frames=positive, observed=["1,100원", "1,000원"]),
                dict(renderer="Vue", label="단가 조회", input="1000", frames=positive, observed=["1,000원"]),
            ], "pricing.controls")
            self.assertEqual(row["failures"], [])
            self.assertEqual(row["warnings"], [])

    def test_reject_stale_or_untyped_results(self):
        for key, wrong in [("outbound", False), ("staleOrders", 1), ("retained", "OK"),
                           ("orderKrw", 56000), ("secondDisposeSafe", "true")]:
            result = read("panels-firefox")["browsers"]["firefox"]
            del result["version"]
            result["panelLifetime"][key] = wrong
            with self.assertRaises(ValueError):
                check(result, PANELS, "sample")


if __name__ == "__main__":
    unittest.main()
