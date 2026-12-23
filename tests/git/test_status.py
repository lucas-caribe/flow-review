"""The folder the plugin writes in a workspace (frontends/orca/src/worker.ts) does not show as a change."""

import unittest

from tests.support.realgit import Repo


class Status(unittest.TestCase):
    def test_the_placeholder_is_invisible_to_git_status(self):
        repo = Repo().write(".flow-review/.gitignore", "*\n")
        repo.write(".flow-review/Flow Review", "{}\n")
        self.assertEqual(repo.git("status", "--porcelain", "--untracked-files=all"), "")
