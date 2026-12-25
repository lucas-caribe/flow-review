"""How the command reads a change from git itself. With RECORD_FIXTURES set, what git answers in the odd
cases is saved for the tests that start no program."""

import json
import os

from core import gitdiff
from tests.command import test_diff
from tests.support import oddcases
from tests.support.case import WINDOWS, ref, review_of, temp
from tests.support.realgit import RealGit, Repo, run_git
from tests.support.standin import slashed

# The cases that cannot be built there. tests/command reads them on Windows too, from git's saved answers.
NOT_ON_WINDOWS = {
    "every_kind": "Windows keeps no executable bit for git to find",
    "odd_names": "Windows takes no \" or tab in a file's name",
}


class OddDiffs(oddcases.Odd, RealGit):
    modules = ()

    def built(self, name):
        if WINDOWS and name in NOT_ON_WINDOWS:
            self.skipTest(NOT_ON_WINDOWS[name])
        repo, saved = Repo(), oddcases.Saved(name)
        oddcases.BUILT[name](repo)
        before = repo.git("status", "--porcelain")

        def noted(folder, *args, env=None, data=b""):
            done = run_git(folder, *args, env=env, data=data)
            told = [
                os.fsdecode(raw).replace(slashed(repo.dir), "{root}")
                for raw in (done.stdout, done.stderr)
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


class Names(RealGit):
    modules = ()

    def test_a_renamed_file_whose_name_is_not_utf_8_is_listed_and_has_its_text_where_git_takes_the_name(
        self,
    ):
        repo = Repo()
        who = b"committer t <t@example.com> 1700000000 +0000\ndata 0\n"
        given = [b"commit refs/heads/main\n", who, b"M 100644 inline \xe9.txt\ndata 4\none\n\n"]
        given += [b"commit refs/heads/next\n", who, b"from refs/heads/main\nR \xe9.txt \xe8.txt\n"]
        done = run_git(repo.dir, "fast-import", "--quiet", data=b"".join(given))
        self.assertEqual(done.returncode, 0, done.stderr)
        ends, store = ("--repo", repo.dir, "--base", "main", "--head", "next"), temp()
        listed = r"\xe8.txt [renamed from \xe9.txt, no changed lines]"
        self.assertIn(listed, self.ok(store, ["changes", *ends]))
        review = review_of([ref(r"\xe8.txt", 1)])
        if WINDOWS:
            self.refused(r"xe8\.txt", store, ["save", "-", *ends], review)
        else:
            self.ok(store, ["save", "-", *ends], review)


class Programs(RealGit):
    modules = ()

    def test_no_program_of_the_repository_starts(self):
        repo = Repo()
        repo.write("a.txt", "one\n")
        repo.commit()
        ran = os.path.join(repo.dir, ".git", "ran")
        for name in ("monitor", "post-index-change"):
            program = os.path.join(repo.dir, ".git", "hooks", name)
            os.makedirs(os.path.dirname(program), exist_ok=True)
            with open(program, "w", encoding="utf-8") as f:
                f.write(f"#!/bin/sh\necho {name} >> '{ran}'\n")
            os.chmod(program, 0o755)
        monitor = os.path.join(repo.dir, ".git", "hooks", "monitor")
        repo.git("config", "core.fsmonitor", monitor)
        for name in ("diff.external", "diff.x.command", "diff.x.textconv"):
            repo.git("config", name, f"echo {name} >> '{ran}'; true")
        repo.write(".gitattributes", "*.txt diff=x\n")
        repo.write("a.txt", "two\n")
        repo.write("new.txt", "new\n")
        if os.path.exists(ran):
            os.unlink(ran)
        _, head, commit = gitdiff.resolve(repo.dir, "HEAD")
        files, _ = gitdiff.collect(repo.dir, commit)
        self.assertEqual(sorted(files), [".gitattributes", "a.txt", "new.txt"])
        gitdiff.branches(repo.dir)
        self.assertEqual(gitdiff.count_changed(repo.dir, "HEAD"), 3)
        self.assertFalse(os.path.exists(ran), "a program of the repository ran")
