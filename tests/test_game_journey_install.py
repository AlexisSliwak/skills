"""Check the real Skills CLI against this collection in a disposable project."""

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
GAME = "create-game-journey-app"
DOCKER = "docker-lifecycle"


def contents(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes()
            for p in folder.rglob("*") if p.is_file()}


class GameJourneyInstall(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory(prefix="skills install ")
        self.addCleanup(sandbox.cleanup)
        self.workspace = Path(sandbox.name) / "project"
        self.workspace.mkdir()
        self.skills = self.workspace / ".agents/skills"
        home = Path(sandbox.name) / "home"
        home.mkdir()
        self.env = {
            **os.environ,
            "HOME": str(home),
            "USERPROFILE": str(home),
            "CODEX_HOME": str(home / ".codex"),
            "XDG_CONFIG_HOME": str(home / ".config"),
            "DISABLE_TELEMETRY": "1",
        }

    def add(self, *args):
        npx = shutil.which("npx")
        self.assertIsNotNone(npx, "Install Node.js and npm to run this test.")
        return subprocess.run(
            [npx, "--yes", "skills@1.13.1", "add", str(ROOT), *args],
            cwd=self.workspace, env=self.env, check=True, encoding="utf-8",
            stdout=subprocess.PIPE, timeout=120,
        ).stdout

    def test_discovery_does_not_install(self):
        listing = self.add("--list")
        self.assertIn(GAME, listing)
        self.assertIn(DOCKER, listing)
        self.assertFalse(self.skills.exists())

    def test_checkout_preserves_the_same_bytes_on_windows(self):
        # A local CLI install skips the Git checkout used for a GitHub source.
        paths = subprocess.check_output(["git", "ls-files", "-z", "--", f"skills/{GAME}"], cwd=ROOT)

        def checkout(autocrlf):
            export = self.workspace / autocrlf
            export.mkdir()
            subprocess.run(
                ["git", "-c", f"core.autocrlf={autocrlf}", "checkout-index",
                 f"--prefix={export.as_posix()}/", "-z", "--stdin"],
                input=paths, cwd=ROOT, check=True,
            )
            return contents(export / "skills" / GAME)

        windows, unix = checkout("true"), checkout("input")
        self.assertIn("scripts/create_project.py", windows)
        self.assertEqual(windows.keys(), unix.keys())
        self.assertEqual([p for p in windows if windows[p] != unix[p]], [])

    def test_install_and_refresh_one_skill(self):
        def install(name):
            self.add("--project", "--agent", "codex", "--skill", name, "--copy", "-y")

        install(GAME)
        self.assertEqual([p.name for p in self.skills.iterdir()], [GAME])
        target = self.skills / GAME
        self.assertFalse(target.is_symlink())
        self.assertNotEqual(target.resolve(), (ROOT / "skills" / GAME).resolve())
        expected = contents(ROOT / "skills" / GAME)
        self.assertEqual(contents(target), expected)
        self.assertRegex((target / "agents/openai.yaml").read_text(encoding="utf-8"),
                         r"(?m)^policy:\n  allow_implicit_invocation: false$")
        install(DOCKER)
        self.assertEqual(contents(target), expected)
        neighbor = contents(self.skills / DOCKER)
        self.assertIn("SKILL.md", neighbor)
        install(GAME)
        self.assertEqual(contents(self.skills / DOCKER), neighbor)
        self.assertEqual(contents(target), expected)

        # A missing hidden template or ledger must fail before a project is written.
        output = self.workspace / "generated"
        command = [sys.executable, "-I", target / "scripts/create_project.py",
                   output, "--example", "--slug", "install-test"]
        template = target / "assets/local/.gitignore"
        template.unlink()
        result = subprocess.run(command, cwd=self.workspace, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b".gitignore", result.stderr)
        self.assertFalse(output.exists())
        template.write_bytes(expected["assets/local/.gitignore"])
        subprocess.run(command, cwd=self.workspace, check=True)
        self.assertEqual((output / ".gitignore").read_bytes(), template.read_bytes())


if __name__ == "__main__":
    unittest.main()
