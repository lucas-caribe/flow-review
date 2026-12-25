"""No test of this folder starts a program."""

import os
import subprocess
import unittest

from tests.support.case import WINDOWS, StartedProgram


class Guard(unittest.TestCase):
    def test_every_way_to_start_a_program_is_refused(self):
        starts = [
            lambda: subprocess.run(["true"]),
            lambda: subprocess.Popen("true", shell=True),
            lambda: os.system("true"),
        ]
        if WINDOWS:
            starts += [
                lambda: os.spawnv(os.P_WAIT, "C:\\true.exe", ["true"]),
                lambda: os.startfile("true"),
            ]
        else:
            starts += [
                lambda: os.posix_spawn("/bin/true", ["true"], {}),
                lambda: os.fork(),
            ]
        for start in starts:
            with self.assertRaises(StartedProgram):
                start()
