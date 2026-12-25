"""How the command reads a change from git: `changes`, and the diff `save` stores."""

import os

from core import gitdiff
from core.errors import Refused
from core.gitdiff import run_git
from tests.support.case import (
    WINDOWS,
    Case,
    Repo,
    contents,
    inside,
    numbered,
    ref,
    review_of,
    temp,
    text,
)
from tests.support.oddcases import Odd, Saved


class OddDiffs(Odd, Case):
    """The odd cases, as git answered them once."""

    def built(self, name):
        saved = Saved(name).load()
        self.patch(gitdiff, "run_git", saved.run_git)
        return saved.dir


class Program(Case):
    """Which git `run_git` starts."""

    def folder_with_git(self):
        folder = temp()
        path = os.path.join(folder, "git.exe" if WINDOWS else "git")
        with open(path, "w", encoding="utf-8"):
            os.chmod(path, 0o755)
        return folder, path

    def started(self, *folders):
        """The program that `run_git` starts with these folders on PATH, in a folder with a git of its own."""
        ran = []
        here, _ = self.folder_with_git()
        self.patch(gitdiff.subprocess, "run", lambda args, **_: ran.append(args[0]))
        with inside(temp(), {"PATH": os.pathsep.join(folders)}, here):
            run_git(here, "status")
        return ran

    def test_it_is_the_first_on_path_by_its_whole_path(self):
        (first, path), (second, _) = self.folder_with_git(), self.folder_with_git()
        self.assertEqual(self.started(temp(), first, second), [path])

    def test_one_in_the_current_folder_is_never_started(self):
        folder, path = self.folder_with_git()
        self.assertEqual(self.started("", ".", folder), [path])
        for on_path in ((), ("",), (".", temp())):
            with self.subTest(on_path), self.assertRaisesRegex(Refused, "^git is not on PATH$"):
                self.started(*on_path)

    def test_a_folder_named_git_is_passed_over(self):
        (folder, path), other = self.folder_with_git(), temp()
        os.mkdir(os.path.join(other, os.path.basename(path)))
        self.assertEqual(self.started(other, folder), [path])


class Diffs(Case):
    def changes(self, repo, *args):
        return self.ok(temp(), ["changes", "--repo", repo.dir, *args])

    def test_code_that_looks_like_a_diff_header_is_read_as_code(self):
        repo = Repo().write("q.sql", "-- old comment\nselect 1;\n-- b/x\nend\n")
        repo.commit()
        repo.write("q.sql", "++ added\nselect 1;\n@@ -1 +1 @@\ndiff --git a/x b/x\nend\n")
        store = temp()
        review_id = self.save(store, repo.dir, review_of([ref("q.sql", 1, 5)]))
        # Later lines keep their numbers.
        expected = [
            ["-", 1, None, "-- old comment"],
            ["+", None, 1, "++ added"],
            [" ", 2, 2, "select 1;"],
            ["-", 3, None, "-- b/x"],
            ["+", None, 3, "@@ -1 +1 @@"],
            ["+", None, 4, "diff --git a/x b/x"],
            [" ", 4, 5, "end"],
        ]
        self.assertEqual(self.rows_of(store, review_id, "q.sql"), expected)
        self.assertEqual(len(self.show(store, review_id)["files"]), 1)

    def test_a_diff_that_ends_inside_a_hunk_is_refused(self):
        repo = Repo().write("a.txt", text(*numbered(9)))
        repo.commit()
        repo.write("a.txt", text("first", *numbered(9)))
        cuts = {
            "lines missing": lambda out: out[: out.index(b" line 5")],
            "the last line missing": lambda out: out[: out.index(b" line 9")],
            "the last line cut short": lambda out: out[:-1],
        }

        def cut(folder, *args, **more):
            done = self.git(folder, *args, **more)
            if "diff" in args:
                done.stdout = cuts[where](done.stdout)
            return done

        self.patch(gitdiff, "run_git", cut)
        store = temp()
        for where in cuts:
            for args in (["changes"], ["save", "-"]):
                with self.subTest(where, command=args[0]):
                    given = review_of([ref("a.txt", 1)])
                    command = [*args, "--repo", repo.dir]
                    self.refused("it ends inside a hunk", store, command, given)
        self.assertEqual(contents(store), {})

    def test_a_blank_unchanged_line_is_read(self):
        repo = Repo().write("a.txt", "one\n\ntwo\n\n")
        repo.commit()
        repo.write("a.txt", "first\none\n\ntwo\n\n")
        store = temp()
        review_id = self.save(store, repo.dir, review_of([ref("a.txt", 1)]))
        expected = [
            ["+", None, 1, "first"],
            [" ", 1, 2, "one"],
            [" ", 2, 3, ""],
            [" ", 3, 4, "two"],
            [" ", 4, 5, ""],
        ]
        self.assertEqual(self.rows_of(store, review_id, "a.txt"), expected)

    def test_a_file_of_any_length_is_stored_whole(self):
        long = text(*numbered(7000))
        repo = Repo().write("long.txt", long)
        repo.commit()
        repo.write("long.txt", f"{long}last").write("big-new.txt", text(*numbered(6500)))
        store = temp()
        review_id = self.save(store, repo.dir, review_of([ref("long.txt", 7001)]))
        rows = self.rows_of(store, review_id, "long.txt")
        self.assertEqual((len(rows), rows[7000]), (7001, ["+", None, 7001, "last"]))
        self.assertEqual(len(self.rows_of(store, review_id, "big-new.txt")), 6500)
        files = {f["path"]: f for f in self.show(store, review_id)["files"]}
        self.assertEqual(files["long.txt"]["noFinalNewline"], ["new"])

    def test_base_compares_with_the_merge_base_and_includes_uncommitted_changes(self):
        repo = Repo().write("a.txt", "a\n")
        start = repo.commit()
        head = repo.switch("work", new=True).write("b.txt", "b\n").commit()
        repo.switch("main").write("gained.txt", "g\n").commit()
        repo.switch("work").write("c.txt", "c\n")
        out = self.changes(repo, "--base", "main")
        self.assertIn("\n2 files, +2 -0\n", out)
        self.assertNotIn("gained.txt", out)

        store = temp()
        review_id = self.save(store, repo.dir, review_of([ref("b.txt", 1)]), "--base", "main")
        stored = self.show(store, review_id)
        self.assertEqual(stored["base"], {"ref": "main", "commit": start})
        about = (stored["head"], stored["branch"], stored["root"])
        self.assertEqual(about, (head, "work", repo.dir))
        for bad in ("nope", "--all"):
            args = ["changes", "--repo", repo.dir, f"--base={bad}"]
            self.refused("no such branch, tag or commit", store, args)

    def test_a_repository_with_no_commits_and_a_detached_head_are_read(self):
        repo = Repo().write("one.txt", "s\n").write("new.txt", "n\n")
        store, spec = temp(), review_of([ref("new.txt", 1)])
        stored = self.show(store, self.save(store, repo.dir, spec))
        self.assertEqual(stored["base"], {"ref": "HEAD", "commit": None})
        about = (stored["head"], stored["branch"], len(stored["files"]))
        self.assertEqual(about, (None, "main", 2))
        repo.switch(repo.commit()).write("new.txt", "changed\n")
        self.assertIsNone(self.show(store, self.save(store, repo.dir, spec))["branch"])

    def test_nothing_to_review_and_a_folder_that_is_no_repository_are_refused(self):
        repo = Repo().write("a.txt", "a\n")
        repo.commit()
        said = r"no changes in .* against HEAD \(a committed change needs --base"
        self.refused(said, temp(), ["changes", "--repo", repo.dir])
        self.refused("not a git repository", temp(), ["changes", "--repo", temp()])
