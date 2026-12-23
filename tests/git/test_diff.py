"""How the command reads a change from git itself. With RECORD_FIXTURES set, what git answers in the odd
cases is saved for the tests that start no program."""

import json
import os

from core import gitdiff
from tests.command import test_diff
from tests.support import oddcases
from tests.support.realgit import RealGit, Repo, run_git


class OddDiffs(oddcases.Odd, RealGit):
    modules = ()

    def built(self, name):
        repo, saved = Repo(), oddcases.Saved(name)
        oddcases.BUILT[name](repo)
        before = repo.git("status", "--porcelain")

        def noted(folder, *args, env=None, data=b""):
            done = run_git(folder, *args, env=env, data=data)
            told = [
                os.fsdecode(raw).replace(repo.dir, "{root}") for raw in (done.stdout, done.stderr)
            ]
            saved.answers[oddcases.key_of(args, data)] = [done.returncode, *told]
            return done

        def finish():
            self.assertEqual(repo.git("status", "--porcelain"), before, "the index is as it was")
            if os.environ.get("RECORD_FIXTURES"):
                os.makedirs(oddcases.SAVED, exist_ok=True)
                with open(saved.file, "w", encoding="utf-8") as f:
                    json.dump(saved.answers, f, indent=1, sort_keys=True)
                    f.write("\n")
            with open(saved.file, encoding="utf-8") as f:
                self.assertEqual(json.load(f), saved.answers, "run `npm run fixtures`")

        self.patch(gitdiff, "run_git", noted)
        self.addCleanup(finish)
        return repo.dir


class Diffs(RealGit, test_diff.Diffs):
    modules = (test_diff,)
