"""The commands printed for an agent, typed into each shell of Windows."""

import json
import os
import re
import subprocess
import unittest

from core import gitdiff, shell
from tests.support.case import CLI, WINDOWS, temp
from tests.support.realgit import Repo

SPEC = (
    '{"title": "T", "flows": [{"id": "f", "name": "F", "steps": [{"id": "s", "label": "S",'
    ' "refs": [{"file": "a.txt", "lines": [1, 1]}]}]}]}'
)
# Each character that goes in a command, where a shell would have a use for it.
FOLDER = "@it's (a), b #1 ~x"
BRANCH = "it's-(a),#1@x"
ID = "r-0123456789abcdef"


def shells():
    """How each shell runs a line: a program with its arguments, or a text as Windows takes it."""
    bash = os.path.join(os.path.dirname(os.path.dirname(gitdiff.git_program())), "bin", "bash.exe")
    return {
        "PowerShell 5.1": lambda line: ["powershell", "-NoProfile", "-Command", exits(line)],
        "PowerShell 7": lambda line: ["pwsh", "-NoProfile", "-Command", exits(line)],
        # CMD takes what follows /s /c as typed, less the outer quotes.
        "CMD": lambda line: f'cmd /d /s /c "{line}"',
        "Git Bash": lambda line: [bash, "-c", line],
    }


def exits(line):
    return f"{line}; exit $LASTEXITCODE"


@unittest.skipUnless(WINDOWS, "only Windows has these shells")
class Shells(unittest.TestCase):
    def setUp(self):
        self.folder = os.path.join(temp(), FOLDER)
        self.repo = Repo(os.path.join(self.folder, "repo")).write("a.txt", "one\n")
        self.repo.commit()
        self.repo.switch(BRANCH, new=True).write("a.txt", "two\n").commit()
        self.file = os.path.join(self.folder, "review.json")
        with open(self.file, "w", encoding="utf-8") as f:
            f.write(SPEC)

    def typed(self, start, line, store):
        env = {**os.environ, "FLOW_REVIEW_HOME": store}
        return subprocess.run(start(line), cwd=self.folder, env=env, capture_output=True)

    def test_what_the_guide_prints_runs_as_it_is_printed(self):
        about = {"root": self.repo.dir, "base": "main", "head": BRANCH, "to": {"kind": "chat"}}
        asked = json.dumps({"do": "start", "id": ID, **about}).encode()
        for name, start in shells().items():
            with self.subTest(name):
                store = os.path.join(temp(), "my store")
                own = ["python", "-I", CLI]
                env = {**os.environ, "FLOW_REVIEW_HOME": store}
                subprocess.run([*own, "request"], input=asked, env=env, check=True)
                # The launcher, in a folder with a space.
                os.mkdir(os.path.join(store, "bin"))
                with open(os.path.join(store, "bin", "flow-review.py"), "w", encoding="utf-8") as f:
                    f.write(f'import runpy\n\nPYTHON = "python"\nCLI = {CLI!r}\n')
                    f.write('runpy.run_path(CLI, run_name="__main__")\n')
                done = subprocess.run(
                    [*own, "guide", "--request", ID], env=env, check=True, capture_output=True
                )
                guide = done.stdout.decode()
                changes, save = re.findall(r"^    (python .*)$", guide, re.M)[:2]
                self.assertIn("my store/bin/flow-review.py", changes)
                for line, said in ((changes, "a.txt [modified"), (save, "saved review fr-1")):
                    done = self.typed(start, line, store)
                    self.assertEqual(done.returncode, 0, (line, done.stdout, done.stderr))
                    self.assertIn(said, done.stdout.decode(), line)
                [show] = re.findall(r"`(git -C .*):<file>(\"?)`", guide)
                line = f"{show[0]}:a.txt{show[1]}"
                done = self.typed(start, line, store)
                self.assertEqual((done.returncode, done.stdout.strip()), (0, b"two"), line)
                # The exit code of a command that is refused.
                line = f"{changes.split(' changes ')[0]} show fr-9"
                self.assertEqual(self.typed(start, line, store).returncode, 1, line)

    def test_each_word_arrives_as_the_value_it_stands_for(self):
        echo = os.path.join(self.folder, "echo.py")
        with open(echo, "w", encoding="utf-8") as f:
            f.write("import json, sys\nprint(json.dumps(sys.argv[1:]))\n")
        values = ["it's", "fix#12", "a,b", "(x)", "a b", "1e5", "0123", "@", "@x", "HEAD~2", "a+b"]
        line = f"python -I {shell.path_word(echo)} {' '.join(map(shell.word, values))}"
        for name, start in shells().items():
            with self.subTest(name):
                done = self.typed(start, line, temp())
                self.assertEqual(done.returncode, 0, (line, done.stderr))
                self.assertEqual(json.loads(done.stdout), values, line)
