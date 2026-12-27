"""Regression checks for the full, history-free development snapshot."""
import hashlib
import json
import unittest

import checkout


class Checkout(unittest.TestCase):
    def test_framework_sources_and_examples_belong_only_to_the_development_tree(self):
        files = {
            "README.md": b"[Korean](README.ko.md) [Framework](docs/framework.md)",
            "README.ko.md": b"[English](README.md)",
            "docs/framework.md": b"[Example](../examples/meter/README.md)",
            "examples/meter/README.md": b"[Code](index.mjs)",
            "examples/meter/index.mjs": b"export const count = 0",
            "packages/kkwari/manifest.json": b'{"private":true}',
            "packages/kkwari/bin.mjs": b"#!/usr/bin/env node\n",
            "packages/kkwari/README.md": b"[Korean](README.ko.md)",
            "packages/kkwari/README.ko.md": b"# kkwari",
            "packages/kkwari/api.d.mts": b"export {}",
            "packages/kkwari/sdk/worker.mjs": b"export {}",
            "packages/kkwari/test/cli.mjs": b"export {}",
            "scripts/framework/files.txt": b". Cargo.lock",
        }
        checkout.check_paths(files)
        self.assertEqual(checkout.check_docs(files), 6)
        modes = dict.fromkeys(files, "100644")
        modes["packages/kkwari/bin.mjs"] = "100755"
        checkout.check_archive(checkout.encode(files, modes), files, modes)
        for extra in ("packages/kkwari/dist/index.mjs", "packages/kkwari/node_modules/foo/index.js",
                      "packages/kkwari/.npmrc", "packages/kkwari/kkwari-0.3.0.tgz",
                      "packages/other/package.json", "examples/meter/kkwari-0.3.0.tgz"):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                checkout.check_paths([*files, extra])
        with self.assertRaisesRegex(ValueError, "Missing project link"):
            checkout.check_docs({**files, "docs/framework.md": b"[Install](../dist/framework/kkwari-0.3.0.tgz)"})

    def test_rejects_private_inputs_and_case_collisions(self):
        for paths in [
            ["docs/.env"], ["docs/.env.local"], ["client/.relay/state.json"],
            ["node_modules/module/index.mjs"], ["tests/../note.md"],
            ["tmp/new.go"], ["docs/latest.sqlite"], ["dist/output.js"],
            ["engine/target/data.rs"], ["README.md", "Readme.md"],
            ["tests/A/a.json", "tests/a/a.json"], ["client/CON.js"],
            ["docs/old;new.md"], ["/tests/absolute.json"], ["docs/data\\test.md"],
        ]:
            with self.subTest(paths=paths), self.assertRaises(ValueError):
                checkout.check_paths(paths)

    def test_new_or_changed_images_require_a_record(self):
        original = b"RIFF1234WEBPpicture"
        source = "examples/shop/media.webp"
        entry = {"kind": "generated-image", "sha256": hashlib.sha256(original).hexdigest(),
                 "sourcePngSha256": "a" * 64, "cwebp": "-q 80", "commit": "c" * 40}
        files = {source: original, checkout.MEDIA: json.dumps({source: entry}).encode()}
        checkout.check_contents(files)
        for invalid in [
            {**files, source: b"RIFF9876WEBPswitched"},
            {**files, "examples/extra.webp": original},
            {**files, checkout.MEDIA: b"{}"},
            {checkout.MEDIA: files[checkout.MEDIA]},
            {**files, "tests/old.txt": b"\x00"},
            {**files, "tests/credentials.txt": b"/Us" + b"ers/example-account/code"},
            {**files, "tests/credentials.txt": b"-----BEGIN " + b"PRIVATE KEY-----"},
        ]:
            with self.assertRaises(ValueError):
                checkout.check_contents(invalid)

    def test_unpacking_is_unambiguous_on_case_insensitive_filesystems(self):
        for paths in [
            ["docs/run.md", "docs/RUN.md/sub.md"],
            ["docs/run.md", "docs/run.md/extra.json"],
            ["engine/Target/data.rs"], ["scripts/NODE_MODULES/module.js"],
            ["docs/Part/a.md", "docs/part/b.md"],
            ["examples/shop/assets/x.js", "examples/Shop/source/index.mjs"],
            ["docs/.gitignore/notes.md"], ["tests/.github/setup.yml"],
            [".gitignore", ".gitignore/notes.md"], ["engine/a.rs", "engine/a.rs"],
        ]:
            for order in (paths, list(reversed(paths))):
                with self.subTest(paths=order), self.assertRaises(ValueError):
                    checkout.check_paths(order)
        checkout.check_paths(["docs/run.md", "docs/test/a.md", "docs/test/b.md",
                              "docs/standards/.gitignore", ".github/workflows/source.yml"])

    def test_do_not_bundle_local_credentials(self):
        for body in [
            b"C:\\Us" + b"ers\\someone\\dev\\", b"gh" + b"p_" + b"g" * 36,
            b"https:" + b"//me:password@example.org/data", b"-----BEGIN OPENSSH " + b"PRIVATE KEY-----",
        ]:
            with self.subTest(length=len(body)), self.assertRaises(ValueError):
                checkout.check_contents({checkout.MEDIA: b"{}", "docs/guide.md": body})

    def test_local_links_resolve_from_git_paths_even_on_case_insensitive_hosts(self):
        files = {"docs/guide.md": "## 업무와 화면\n".encode(),
                 "docs/intro.md": b"[Use](guide.md#%EC%97%85%EB%AC%B4%EC%99%80-%ED%99%94%EB%A9%B4)",
                 "README.md": b"[Docs](docs) [Intro](docs/intro.md) [Demo](http://127.0.0.1:4610)"}
        self.assertEqual(checkout.check_docs(files), 3)
        for bad in (b"Docs/guide.md", b"../README.md", b"docs/guide.md#missing",
                    b"dist/old.json", b"docs/%2E%2E/%2e%2e/README.md", b"file:///tmp/private.md"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                checkout.check_docs({**files, "README.md": b"[bad](" + bad + b")"})

    def test_zip_only_contains_the_requested_sources_and_their_modes(self):
        files = {"kkwari": b"#!/usr/bin/env node\n", "README.md": b"# kkwari\n"}
        modes = {"kkwari": "100755", "README.md": "100644"}
        first = checkout.encode(files, modes)
        second = checkout.encode(dict(reversed(list(files.items()))), modes)
        self.assertEqual(first, second)
        checkout.check_archive(first, files, modes)
        with self.assertRaises(ValueError):
            checkout.check_archive(first, {**files, "kkwari": b"stale"}, modes)
        with self.assertRaises(ValueError):
            checkout.check_archive(first, files, {**modes, "kkwari": "100644"})


if __name__ == "__main__":
    unittest.main()
