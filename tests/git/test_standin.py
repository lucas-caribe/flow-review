"""The stand-in for git answers what git does: the same repository, made by chance, read through both."""

import os
import random
import unittest
from unittest import mock

from core import gitdiff
from tests.support import realgit, standin

WORDS = [f"word {n}" for n in range(400)]
NAMES = ("a.txt", "b.py", "dir/c.txt", "dir/ñ d.txt", "deep/er/e.md", "z")


class Pair:
    """The same steps taken in a repository of the stand-in and in one of git's."""

    def __init__(self, seed):
        self.chance = random.Random(seed)
        self.repos = [standin.Repo(), realgit.Repo()]
        self.branches, self.used = ["main"], 0

    def both(self, step):
        return [step(repo) for repo in self.repos]

    def lines(self, n):
        # No line twice, so that git and the stand-in have one shortest diff to find.
        self.used += n
        return [f"{WORDS[(self.used - i) % 400]} {self.used - i}" for i in range(n)]

    def there(self):
        return [n for n in NAMES if os.path.lexists(self.repos[0].path(n))]

    def step(self):
        pick, there = self.chance.random(), self.there()
        name = self.chance.choice(NAMES)
        if pick < 0.35 or not there:
            body = "\n".join(self.lines(self.chance.randint(0, 12)))
            end = self.chance.choice(("\n", "\n", ""))
            self.both(lambda r: r.write(name, body + end if body else ""))
        elif pick < 0.7:
            name = self.chance.choice(there)
            with open(self.repos[0].path(name), encoding="utf-8") as f:
                lines = f.read().split("\n")
            at = self.chance.randrange(len(lines))
            lines[at : at + self.chance.randint(0, 2)] = self.lines(self.chance.randint(0, 2))
            self.both(lambda r: r.write(name, "\n".join(lines)))
        elif pick < 0.8:
            name = self.chance.choice(there)
            self.both(lambda r: r.remove(name))
        elif pick < 0.85:
            name = self.chance.choice(there)
            mode = self.chance.choice((0o755, 0o644))
            self.both(lambda r: os.chmod(r.path(name), mode))
        elif pick < 0.9 and name not in there:
            old = self.chance.choice(there)
            self.both(lambda r: os.makedirs(os.path.dirname(r.path(name)), exist_ok=True))
            self.both(lambda r: r.move(old, name))
        else:
            self.commit()

    def commit(self):
        self.both(lambda r: r.commit())
        if self.chance.random() < 0.3:
            branch = f"b{len(self.branches)}"
            self.branches.append(branch)
            self.both(lambda r: r.switch(branch, new=True))
        elif self.chance.random() < 0.3:
            branch = self.chance.choice(self.branches)
            self.both(lambda r: r.switch(branch))


def read(repo, run_git, branches):
    """All that the command reads of a repository, with nothing in it that names a commit."""
    with (
        mock.patch.object(gitdiff, "run_git", run_git),
        mock.patch.dict(os.environ, realgit.CONFIG),
    ):
        out = [gitdiff.branches(repo.dir)]
        for base, end in [
            ("HEAD", None),
            *((b, None) for b in branches),
            *((a, b) for a in branches for b in branches),
        ]:
            _, head, commit = gitdiff.resolve(repo.dir, base, end)
            files, nested = gitdiff.collect(repo.dir, commit, head if end else None)
            out.append((base, end, files, nested))
            if end is None:
                out.append(gitdiff.count_changed(repo.dir, base))
            out += [gitdiff.unchanged_file(repo.dir, commit, name) for name in NAMES]
        return out


class Standin(unittest.TestCase):
    maxDiff = None

    def test_the_stand_in_and_git_answer_the_same(self):
        for seed in range(12):
            pair = Pair(seed)
            pair.both(lambda r: r.write("first", "first\n"))
            pair.commit()
            for _ in range(25):
                pair.step()
            said = [
                read(repo, run_git, pair.branches)
                for repo, run_git in zip(pair.repos, (standin.run_git, realgit.run_git))
            ]
            for ours, theirs in zip(*said):
                self.assertEqual(ours, theirs, f"seed {seed}")
