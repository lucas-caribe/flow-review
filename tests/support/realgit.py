"""Repositories of git itself, with the methods of the stand-in's `Repo` (tests/support/standin.py), so that a
test of the command runs on either. Nothing of the user's git settings is read."""

import os
import subprocess
from unittest import mock

from core import gitdiff

from . import standin
from .case import Case
from .standin import temp

run_git = gitdiff.run_git

CONFIG = {
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_AUTHOR_NAME": "Test",
    "GIT_AUTHOR_EMAIL": "test@example.com",
    "GIT_COMMITTER_NAME": "Test",
    "GIT_COMMITTER_EMAIL": "test@example.com",
}


class Repo:
    def __init__(self, folder=None):
        self.dir = folder or temp()
        self.time = 1_700_000_000
        os.makedirs(self.dir, exist_ok=True)
        self.git("init", "-q", "-b", "main")

    path = standin.Repo.path
    write = standin.Repo.write
    remove = standin.Repo.remove
    move = standin.Repo.move

    def git(self, *args, code=0):
        when = {name: f"{self.time} +0000" for name in ("GIT_AUTHOR_DATE", "GIT_COMMITTER_DATE")}
        env = {**os.environ, **CONFIG, **when}
        done = subprocess.run(["git", "-C", self.dir, *args], capture_output=True, env=env)
        if done.returncode != code:
            raise AssertionError(f"git {args}: {done.stdout}{done.stderr}")
        return done.stdout.decode().strip()

    def commit(self, *merged):
        self.time += 1
        self.git("add", "-A")
        found = subprocess.run(
            ["git", "-C", self.dir, "rev-parse", "-q", "--verify", "HEAD"], capture_output=True
        )
        heads = [found.stdout.decode().strip()] if not found.returncode else []
        parents = [a for ref in (*heads, *merged) for a in ("-p", self.git("rev-parse", ref))]
        commit = self.git("commit-tree", *parents, "-m", "change", self.git("write-tree"))
        self.git("update-ref", "HEAD", commit)
        return commit

    def branch(self, name, at="HEAD"):
        self.git("update-ref", f"refs/heads/{name}", self.git("rev-parse", at))
        return self

    def remote(self, name, at="HEAD"):
        self.git("update-ref", f"refs/remotes/{name}", self.git("rev-parse", at))
        return self

    @property
    def remote_head(self):
        return self.git("symbolic-ref", "refs/remotes/origin/HEAD")

    @remote_head.setter
    def remote_head(self, target):
        self.git("symbolic-ref", "refs/remotes/origin/HEAD", target)

    def drop_branch(self, name):
        self.git("update-ref", "-d", f"refs/heads/{name}")
        return self

    def switch(self, name, new=False):
        self.git("checkout", "-q", "-b" if new else "-f", name)
        return self

    def restore(self, path, commit="HEAD"):
        self.git("checkout", "-q", commit, "--", path)


class RealGit(Case):
    """Runs the tests of the class it is mixed into over git itself."""

    git = staticmethod(run_git)

    def setUp(self):
        for patch in (
            mock.patch.dict(os.environ, CONFIG),
            *(
                mock.patch.object(module, "Repo", Repo)
                for module in self.modules
                if hasattr(module, "Repo")
            ),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        super().setUp()
