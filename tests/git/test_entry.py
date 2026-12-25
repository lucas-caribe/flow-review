"""The command as a process of its own: what it writes to a pipe, whatever the system's code page and line
ending are."""

import json
import os
import subprocess
import sys
import unittest

from tests.support.case import CLI, HOME, ROOT, WINDOWS, temp
from tests.support.realgit import Repo

TITLE = "caf\u00e9 \u65e5\u672c\u8a9e \u2713"
SPEC = (
    f'{{"title": "{TITLE}", "flows": [{{"id": "f", "name": "F", "steps": [{{"id": "s", "label": "S",'
    ' "refs": [{"file": "a.txt", "lines": [1, 1]}]}]}]}'
)


class Entry(unittest.TestCase):
    def setUp(self):
        self.env = {**os.environ, "FLOW_REVIEW_HOME": temp()}

    def run_command(self, *args, **more):
        command = [sys.executable, "-I", CLI, *args]
        more = {"stdout": subprocess.PIPE, "stderr": subprocess.PIPE, **more}
        return subprocess.run(command, cwd=HOME, env=self.env, **more)

    def test_text_goes_to_a_pipe_as_utf_8_with_lf_only(self):
        repo = Repo().write("a.txt", "one\n")
        saved = self.run_command("save", "-", "--repo", repo.dir, input=SPEC.encode())
        self.assertEqual((saved.returncode, saved.stderr), (0, b""))
        self.assertTrue(saved.stdout.startswith(f"saved review fr-1: {TITLE}\n".encode()))
        for args in (["list", "--all"], ["show", "fr-1"], ["show", "fr-1", "--rows"], ["guide"]):
            done = self.run_command(*args)
            self.assertEqual((done.returncode, done.stderr), (0, b""), args)
            self.assertNotIn(b"\r", done.stdout, args)
            self.assertIn(b"\n", done.stdout, args)
            if args != ["guide"]:
                self.assertIn(TITLE.encode(), done.stdout, args)
        refused = self.run_command("show", "caf\u00e9")
        self.assertEqual((refused.returncode, refused.stdout), (1, b""))
        self.assertIn("caf\u00e9".encode(), refused.stderr)
        self.assertNotIn(b"\r", refused.stderr)

    def test_a_reader_that_is_gone_ends_the_command_with_no_word(self):
        for args in (["guide"], ["list", "--all"], ["show", "-h"]):
            reads, writes = os.pipe()
            os.close(reads)
            try:
                done = self.run_command(*args, stdout=writes)
            finally:
                os.close(writes)
            self.assertEqual((done.returncode, done.stderr), (1, b""), args)


# Prints how it was run. Its own folder has a name that a shell or a Python literal would change.
ECHO = """import json, os, sys
print(json.dumps([sys.argv, sys.flags.isolated, os.environ.get("FLOW_REVIEW_HOME"), __name__]))
sys.exit(7)
"""


class Launcher(unittest.TestCase):
    """The launcher of Windows, which runs on any system. frontends/orca/src/tests/launcher.test.ts holds the
    plugin to the text of the file."""

    def setUp(self):
        self.store = temp()
        self.file = os.path.join(self.store, "bin", "flow-review.py")
        os.mkdir(os.path.dirname(self.file))

    def write(self, cli):
        with open(os.path.join(ROOT, "tests", "windows", "launcher.txt"), encoding="utf-8") as f:
            text = f.read()
        values = {"{cli}": cli, "{python}": "python", "{store}": self.store}
        for name, value in values.items():
            text = text.replace(f'"{name}"', json.dumps(value, ensure_ascii=False))
        with open(self.file, "w", encoding="utf-8") as f:
            f.write(text)

    def run_launcher(self, *args, **env):
        command = [sys.executable, "-I", self.file, *args]
        env = {**{k: v for k, v in os.environ.items() if k != "FLOW_REVIEW_HOME"}, **env}
        return subprocess.run(command, cwd=HOME, env=env, capture_output=True)

    def test_it_runs_the_command_with_its_arguments_its_store_and_its_exit_code(self):
        folder = os.path.join(temp(), "b's $(id) %OS% \u00e9")
        os.mkdir(folder)
        cli = os.path.join(folder, "flow-review")
        with open(cli, "w", encoding="utf-8") as f:
            f.write(ECHO)
        self.write(cli)
        args = ["one\ntwo\n", "%OS% !x! $(id) `id`", "\"double\" 'single'", "a\\", "", "-h"]
        done = self.run_launcher(*args)
        self.assertEqual((done.returncode, done.stderr), (7, b""))
        self.assertEqual(json.loads(done.stdout), [[cli, *args], 1, self.store, "__main__"])
        done = self.run_launcher(FLOW_REVIEW_HOME=HOME)
        self.assertEqual(json.loads(done.stdout)[2], HOME)
        os.remove(cli)
        done = self.run_launcher("list")
        self.assertEqual((done.returncode, done.stdout), (1, b""))
        self.assertIn("Flow Review's CLI is missing at ", done.stderr.decode())

    def test_the_guide_names_the_launcher_it_was_run_by(self):
        self.write(CLI)
        done = self.run_launcher("guide")
        self.assertEqual((done.returncode, done.stderr), (0, b""))
        if WINDOWS:
            named = self.file.replace("\\", "/")
            self.assertIn(f"`python -I {named} save <file>`".encode(), done.stdout)
