"""The notice set must follow emitted code, independently of directory order."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import components
import inventory
import preview


class ServiceInputs(unittest.TestCase):
    def test_club_and_folio_are_counted_independently(self):
        files = set(inventory.GO)
        self.assertEqual(inventory.go_files(files), inventory.GO)
        app = ("examples/club/server/go.mod", "examples/club/server/go.sum")
        for path in app:
            with self.subTest(path=path), self.assertRaises(ValueError):
                inventory.go_files(files | {path})
        self.assertEqual(inventory.go_files(files.union(app)), inventory.GO + app)
        package = {"Path": "example.test/extra", "Version": "v0.1.0"}
        with patch.object(inventory, "run", return_value=json.dumps(package)) as read:
            rows = list(inventory.go_dependencies(Path("/fixture"), app[0]))
            self.assertEqual(rows, [(app[0], package["Path"], "v0.1.0", "direct", "REVIEW", "module LICENSE")])
            self.assertEqual(read.call_args.kwargs["cwd"], Path("/fixture/examples/club/server"))

    def test_notice_must_match_the_actual_go_binary_and_manifest(self):
        dependency = dict(Path="example.test/codec", Version="v1.0.0", Sum="h1:abc")
        line = "\tdep\texample.test/codec\tv1.0.0\th1:abc"
        def run(*args, cwd):
            self.assertEqual(cwd, Path("/fixture/examples/club/server"))
            if args[:3] == ("go", "version", "-m"):
                return "club: go1.24.0\n" + line
            return json.dumps(dependency)
        with patch.object(components, "run", side_effect=run):
            dependency["Sum"] = "h1:different"
            with self.assertRaisesRegex(ValueError, "Unrecognized Go dependency"):
                list(components.go_components(Path("/fixture/examples/club/server"), "club"))


class GitSource(unittest.TestCase):
    """Only small local Git fixtures. No application build or dependency cache."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name).resolve()
        self.outer = self.folder / "unrelated"
        self.outer.mkdir()
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        self.init(self.outer)
        self.kit = self.outer / "dist/kkwari-development-review"
        self.kit.mkdir(parents=True)
        (self.kit / "package.json").write_text('{"private":true}')
        self.assertEqual(self.git(self.outer, "status", "--porcelain"), "")

    def git(self, folder, *args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Local fixture", "-c", "user.email=fixture@example.invalid",
             *args], cwd=folder, env=self.env, text=True).strip()

    def init(self, folder, *options):
        self.git(folder, "init", "-q", *options)
        (folder / ".gitignore").write_text("/dist/\n")
        self.git(folder, "add", ".gitignore")
        self.git(folder, "commit", "-qm", folder.name)
        return self.git(folder, "rev-parse", "HEAD")

    def test_ignored_extraction_cannot_borrow_parent_revision(self):
        with patch.object(preview, "ROOT", self.kit), patch.object(
                components, "run", side_effect=AssertionError("unexpected build")) as build:
            with self.assertRaisesRegex(ValueError, "original Git"):
                components.collect()
            build.assert_not_called()
            with self.assertRaisesRegex(ValueError, "original Git"):
                preview.resolve("HEAD")

    def test_git_overrides_cannot_disguise_an_extraction(self):
        env = {"GIT_DIR": str(self.outer / ".git"), "GIT_WORK_TREE": str(self.kit)}
        with patch.dict(os.environ, env), patch.object(preview, "ROOT", self.kit):
            with self.assertRaisesRegex(ValueError, "original Git"):
                preview.resolve("HEAD")

    def test_initializing_a_repository_without_the_collector_is_not_a_source(self):
        self.init(self.kit)
        self.git(self.kit, "add", "package.json")
        self.git(self.kit, "commit", "-qm", "Unrelated commit")
        with patch.object(preview, "ROOT", self.kit), patch.object(
                components, "run", side_effect=AssertionError("unexpected build")) as build:
            with self.assertRaisesRegex(ValueError, "notice collector"):
                components.collect()
            build.assert_not_called()

    def test_git_metadata_pointing_to_another_worktree_is_rejected(self):
        self.init(self.kit)
        self.git(self.kit, "config", "core.worktree", str(self.outer))
        with patch.object(preview, "ROOT", self.kit), self.assertRaisesRegex(ValueError, "original Git"):
            preview.resolve("HEAD")

    def test_local_repository_and_gitfile_use_their_own_revision(self):
        expected = self.init(self.kit, "--separate-git-dir=" + str(self.folder / "metadata"))
        with patch.object(preview, "ROOT", self.outer):
            self.assertEqual(preview.resolve("HEAD"), self.git(self.outer, "rev-parse", "HEAD"))
        with patch.dict(os.environ, {"GIT_DIR": str(self.outer / ".git")}), patch.object(preview, "ROOT", self.kit):
            self.assertEqual(preview.resolve("HEAD"), expected)


class Components(unittest.TestCase):
    def test_inputs_are_traced_to_an_exact_installed_version(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            relative = "node_modules/@scope/example"
            module = root / relative
            module.mkdir(parents=True)
            manifest = {"name": "@scope/example", "version": "1.2.3", "license": "MIT"}
            (module / "package.json").write_text(json.dumps(manifest))
            (module / "LICENSE").write_text("sample copyright")
            (module / "lib.js").touch()
            (module / "index.js").touch()
            lock = {relative: manifest, "node_modules/unused": {"version": "3.4.5"}}
            files = [relative + "/lib.js", relative + "/index.js"]
            self.assertEqual(list(components.npm(root, files, lock)), [
                ("@scope/example", "1.2.3", "MIT", [module / "LICENSE"])])
            for bad in [[], ["/outside"], ["node_modules/../index.js"], ["node_modules/unknown/abc.js"]]:
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    list(components.npm(root, bad, lock))
            for field in ["license", "version"]:
                with self.subTest(field=field), self.assertRaises(ValueError):
                    list(components.npm(root, files, {relative: {**manifest, field: "other"}}))
            (module / "alias.js").symlink_to(module / "index.js")
            with self.assertRaises(ValueError):
                list(components.npm(root, [relative + "/alias.js"], lock))
            (module / "LICENSE").unlink()
            with self.assertRaises(ValueError):
                list(components.npm(root, files, lock))

    def test_source_notice_cannot_escape_the_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root / "other").write_text("different package")
            (root / "LICENSE").symlink_to(root / "other")
            with self.assertRaises(ValueError):
                components.notices(root)

    def test_go_replacement_and_unlocked_binary_fail(self):
        data = {"Path": "example", "Version": "v1.2.3", "Sum": "h1:data"}
        info = "\tdep\texample\tv1.2.3\th1:data"
        self.assertEqual(components.go_dependency(info, [data]), data)
        for items in [[], [{**data, "Replace": data}], [{**data, "Sum": "other"}]]:
            with self.assertRaises(ValueError):
                components.go_dependency(info, items)


if __name__ == "__main__":
    unittest.main()
