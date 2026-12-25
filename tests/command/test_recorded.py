"""What the tests in TypeScript take for the command's answers (tests/fixtures/command) is what the command
answers."""

import json
import os
import re

from tests.support.case import ROOT, WINDOWS, Case
from tests.support.player import Player

FOLDER = os.path.join(ROOT, "tests", "fixtures", "command")


def whole(told, texts):
    """An answer with its texts, which are kept apart since many answers have the same."""
    if isinstance(told, dict) and "code" in told:
        return {k: v if k == "code" else texts[v] for k, v in told.items()}
    return told


def is_refused(step):
    """Whether a step writes a file whose name Windows does not take."""
    asked = step.get("do", {})
    return asked.get("do") == "write" and re.search(r'[<>:"|?*\\\0-\x1f]', asked["args"][0])


class Recorded(Case):
    def test_the_saved_answers_are_the_commands(self):
        for name in sorted(os.listdir(FOLDER)):
            with open(os.path.join(FOLDER, name), encoding="utf-8") as f:
                saved = json.load(f)
            for title, steps in saved["tests"].items():
                with self.subTest(file=name, test=title), Player() as player:
                    self.follow(player, steps, saved["texts"])

    def follow(self, player, steps, texts):
        marks = {}
        if WINDOWS and any(map(is_refused, steps)):
            self.skipTest("Windows takes no file with such a name")
        for step in steps:
            if "do" in step:
                got = player.run(step["do"])
                self.assertEqual(got, whole(step.get("got"), texts), step["do"])
                marks.update(step.get("marks", {}))
                self.assertEqual(player.marks(), marks)
            for asked, told in step.get("reads", []):
                self.assertEqual(player.run(asked), whole(told, texts), asked)
