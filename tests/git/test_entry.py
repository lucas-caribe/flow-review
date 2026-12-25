"""The command as a process of its own: what it writes to a pipe, whatever the system's code page and line
ending are."""

import os
import subprocess
import sys
import unittest

from tests.support.case import CLI, HOME, temp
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
