"""No test of this folder starts a program."""

import os
import subprocess
import unittest

from tests.support.case import StartedProgram


class Guard(unittest.TestCase):
    def test_every_way_to_start_a_program_is_refused(self):
        for start in (
            lambda: subprocess.run(["true"]),
            lambda: subprocess.Popen("true", shell=True),
            lambda: os.system("true"),
            lambda: os.posix_spawn("/bin/true", ["true"], {}),
            lambda: os.fork(),
        ):
            with self.assertRaises(StartedProgram):
                start()
