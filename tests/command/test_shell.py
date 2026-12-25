"""The words an agent types on Windows (core/shell.py), which any system can work out."""

import json
import os
import shlex

from core import shell
from core.errors import Refused
from tests.support.case import ROOT, Case


class Words(Case):
    def test_a_value_is_one_word_of_every_shell_or_refused(self):
        with open(os.path.join(ROOT, "tests", "windows", "words.json"), encoding="utf-8") as f:
            cases = json.load(f)
        for kind, word in (("paths", shell.windows_path), ("words", shell.windows_word)):
            for value, want in cases[kind]:
                with self.subTest(kind, value=value):
                    if want is None:
                        self.assertRaises(Refused, word, value)
                    else:
                        self.assertEqual(word(value), want)

    def test_elsewhere_every_value_is_quoted_for_a_unix_shell(self):
        self.patch(shell, "WINDOWS", False)
        for value in ("/a b/it's", "$(id)", "main"):
            for word in (shell.word, shell.path_word):
                self.assertEqual(word(value), shlex.quote(value))
