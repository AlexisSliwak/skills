"""Exercise the real Docker CLI against an isolated, read-only Engine fixture."""

import json
import os
import socketserver
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

SKILL = Path(__file__).resolve().parents[1] / "skills" / "docker-lifecycle"
OWNER = "agent-" + "a" * 32
LABELS = {
    "dev.agent.thread": OWNER,
    "dev.agent.managed": "true",
    "dev.agent.disposable": "true",
}


class Engine(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, value, status=200):
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Api-Version", "1.52")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def do_HEAD(self):
        self.reply({})

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path.split("/", 2)[-1]
        query = parse_qs(url.query)
        if path == self.server.fail:
            return self.reply({"message": "test failure"}, 500)
        if path == "_ping":
            return self.reply({})
        if path == "info":
            return self.reply({"ID": self.server.engine_id})

        filters = json.loads(query.get("filters", ["{}"])[0])
        # The Engine accepts lists and maps of enabled filter values.
        filters = {key: list(values) for key, values in filters.items()}
        if path == "containers/json" and query.get("all") == ["1"]:
            if filters == {"volume": ["scratch"]}:
                return self.reply([{"Id": "b" * 64, "Names": ["/other"], "State": "exited"}])
            if filters == {"label": ["dev.agent.thread=" + OWNER]}:
                return self.reply([{"Id": "c" * 64, "Names": ["/job"], "State": "running", "Labels": LABELS}])
        elif filters == {"label": ["dev.agent.thread=" + OWNER]}:
            if path == "networks":
                return self.reply([{"Id": "d" * 64, "Name": "test-net", "Labels": LABELS}])
            if path == "images/json":
                return self.reply([{"Id": "sha256:" + "e" * 64, "RepoTags": ["test:job"]}])
            if path == "volumes":
                return self.reply({"Volumes": [{"Name": "scratch", "Labels": LABELS}]})
        self.reply({"message": "unexpected request or scope"}, 400)


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        socket = str(self.root / "engine.sock")
        self.env = {"HOME": temp.name, "PATH": os.environ["PATH"], "DOCKER_HOST": "unix://" + socket}
        self.engine = socketserver.UnixStreamServer(socket, Engine)
        self.engine.fail = None
        self.engine.engine_id = "fixture"
        self.addCleanup(self.engine.server_close)
        threading.Thread(target=self.engine.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(self.engine.shutdown)

    def run_cli(self, *args, **env):
        return subprocess.run(
            args, cwd=self.root, env={**self.env, **env}, timeout=20,
            capture_output=True, text=True,
        )

    def inventory(self, *args):
        return self.run_cli("bash", SKILL / "scripts/inventory.sh", *args)

    def test_scope_and_stopped_holder(self):
        result = self.inventory(OWNER)
        self.assertEqual(result.returncode, 0, result.stderr)
        for value in ("Engine fixture", "job running", "test-net", "test:job",
                      "volume scratch managed=true disposable=true", "other exited"):
            self.assertIn(value, result.stdout)

    def test_invalid_owners(self):
        for args in ((), ("",), ("*",), (OWNER[:-1],), (OWNER + "0",), (OWNER, OWNER)):
            with self.subTest(args=args):
                self.assertEqual(self.inventory(*args).returncode, 2)

    def test_incomplete_inventory(self):
        for path in ("info", "networks", "images/json", "volumes"):
            with self.subTest(path=path):
                self.engine.fail = path
                self.assertNotEqual(self.inventory(OWNER).returncode, 0)
        self.engine.fail = None
        self.engine.engine_id = ""
        self.assertNotEqual(self.inventory(OWNER).returncode, 0)

    def test_compose_example(self):
        text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        example = text.split("```yaml\n", 1)[1].split("```", 1)[0]
        (self.root / "base.yaml").write_text("services:\n  test:\n    image: example.invalid/job\n")
        (self.root / "override.yaml").write_text(example)
        config = ["-f", "base.yaml", "-f", "override.yaml", "config", "--format", "json"]
        self.assertNotEqual(self.run_cli("docker", "compose", "-p", "missing", *config).returncode, 0)
        for owner in (OWNER, "agent-" + "b" * 32):
            result = self.run_cli("docker", "compose", "-p", owner, *config, DOCKER_TASK=owner)
            self.assertEqual(result.returncode, 0, result.stderr)
            model = json.loads(result.stdout)
            for group, key in (("services", "test"), ("volumes", "scratch"), ("networks", "default")):
                resource = model[group][key]
                self.assertEqual(resource["labels"], {**LABELS, "dev.agent.thread": owner})
                if group != "services":
                    self.assertEqual(resource["name"], owner + "_" + key)


if __name__ == "__main__":
    unittest.main()
