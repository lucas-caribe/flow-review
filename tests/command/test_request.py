"""The command's part of a new review: the branches and files it offers, a request from its start to the
review saved with it, and the mark of a review no page has shown."""

import os
import re

from core import shell
from store import requests, storage
from tests.support.case import Case, Repo, cli, inside, ref, review_of, temp

ID = "r-0123456789abcdef"
LATER = "r-1111111111111111"
# A branch as the command prints it for an agent.
ITS = '"it\'s"' if shell.WINDOWS else """'it'"'"'s'"""
SMALL = review_of([ref("a.txt", 1)])


def changed():
    repo = Repo().write("a.txt", "one\n")
    repo.commit()
    return repo.write("a.txt", "two\n")


class Request(Case):
    def setUp(self):
        super().setUp()
        self.store, self.repo = temp(), changed()

    def listed(self, what, repo=None):
        return self.data(self.store, [what, "--repo", (repo or self.repo).dir, "--json"])

    def start(self, repo=None, base="HEAD", name=ID):
        about = {"root": (repo or self.repo).dir, "base": base, "to": {"kind": "chat", "chat": "c"}}
        return cli(self.store, ["request"], {"do": "start", "id": name, **about})

    def step(self, **asked):
        self.ok(self.store, ["request"], {"id": ID, **asked})

    def test_a_new_review_is_new_until_a_page_showed_it_and_an_update_does_not_bring_the_mark_back(
        self,
    ):
        review_id = self.save(self.store, self.repo.dir, SMALL)
        self.assertTrue(self.listed("list")[0]["new"])
        self.ok(self.store, ["seen", review_id])
        self.save(self.store, self.repo.dir, SMALL, "--update", review_id)
        self.assertFalse(self.listed("list")[0]["new"])

    def test_the_default_branch_comes_first_and_the_files_that_differ_are_counted(self):
        def at(*args):
            return self.data(self.store, [*args, "--repo", self.repo.dir])

        self.repo.commit()
        self.repo.switch("feature/x", new=True).write("b.txt", "new\n")
        names = ["main", "feature/x"]
        expected = {"current": "feature/x", "default": "main", "branches": names}
        self.assertEqual(at("branches"), expected)
        self.assertEqual(at("compare"), {"files": 1})
        self.repo.commit()
        self.assertEqual(at("compare"), {"files": 0})
        self.assertEqual(at("compare", "--base", "main"), {"files": 1})

    def test_a_branch_and_its_remote_one_are_both_there_while_they_differ(self):
        """The up-to-date one is the default."""
        repo = Repo().write("a.py", "1\n")
        first = repo.commit()
        second = repo.write("a.py", "2\n").commit()
        repo.branch("aside", first).switch("aside")
        aside = repo.write("b.py", "3\n").commit()
        repo.branch("work", second).switch("work").drop_branch("aside")
        both = ["main", "origin/main"]
        for local, remote, default, names in (
            (first, second, "origin/main", both),
            (second, first, "main", both),
            (aside, second, "origin/main", both),
            (second, second, "main", ["main"]),
            (None, second, "origin/main", ["origin/main"]),
        ):
            repo.branch("main", local) if local else repo.drop_branch("main")
            repo.remote("origin/main", remote).remote_head = "refs/remotes/origin/main"
            got = self.data(self.store, ["branches", "--repo", repo.dir, "--json"])
            self.assertEqual(got["default"], default)
            self.assertEqual(sorted(b for b in got["branches"] if b.endswith("main")), names)

    def test_the_guide_says_what_a_request_asks_for_and_the_save_with_it_takes_it_away(self):
        self.repo.branch("it's")
        self.assertEqual(self.start(base="it's").code, 0)
        guide = self.ok(self.store, ["guide", "--request", ID])
        self.assertRegex(guide, rf"changes --repo \S+ --base {re.escape(ITS)}\n")
        self.assertRegex(guide, rf"save review\.json .* --request {ID}\n")
        self.assertIn(
            f"in the repository {shell.path_word(self.repo.dir)}, which need not be", guide
        )
        self.assertEqual(len(self.listed("requests")), 1)
        self.save(self.store, self.repo.dir, SMALL, "--request", ID)
        self.assertEqual(self.listed("requests"), [])
        self.refused("has its review already", self.store, ["guide", "--request", ID])

    def ranged(self):
        """Both branches have a commit of their own, and the working tree has an edit of none."""
        repo = Repo().write("a.txt", "one\n")
        repo.commit()
        repo.switch("it's", new=True).write("a.txt", "two\n").commit()
        repo.switch("main").write("b.txt", "main only\n").commit()
        return repo.write("a.txt", "edited\n").write("c.txt", "new\n")

    def test_a_request_of_a_range_quotes_its_end_on_both_commands_and_so_does_its_update(self):
        repo = self.ranged()
        about = {"root": repo.dir, "base": "main", "head": "it's", "to": {"kind": "chat"}}
        self.step(do="start", **about)
        self.assertEqual(self.listed("requests", repo)[0]["head"], "it's")
        guide = self.ok(self.store, ["guide", "--request", ID])
        end = f"--base main --head {re.escape(ITS)}"
        self.assertRegex(guide, rf"changes --repo \S+ {end}\n")
        self.assertRegex(guide, rf"save review\.json --repo \S+ {end} --request {ID}\n")
        self.assertRegex(
            guide, r"git -C \S+ show " + (r"\"it's:<file>\"`" if shell.WINDOWS else "'it'")
        )
        spec = review_of([ref("a.txt", 1)])
        given = ("--base", "main", "--head", "it's", "--request", ID)
        review_id = self.save(self.store, repo.dir, spec, *given)
        self.ok(
            self.store,
            ["request"],
            {"id": LATER, "do": "start", "update": review_id, "to": {"kind": "chat"}},
        )
        [asked] = self.listed("requests", repo)
        self.assertEqual((asked["base"], asked["head"]), ("main", "it's"))

    def test_the_files_of_a_range_are_counted_from_its_commits_alone(self):
        at = ("compare", "--repo", self.ranged().dir, "--base")
        self.assertEqual(self.data(self.store, [*at, "main", "--head", "it's"]), {"files": 1})
        self.assertEqual(self.data(self.store, [*at, "it's", "--head", "it's"]), {"files": 0})
        self.refused("--head gone: no such", self.store, [*at, "main", "--head", "gone"])

    def test_a_request_of_a_ref_that_git_would_read_as_an_option_is_refused(self):
        for said, refs in (
            ('"base" must be HEAD, a branch or', {"base": "--all"}),
            ('"head" must be a branch or', {"base": "main", "head": "-x"}),
            ('"head" must be a branch or', {"base": "main", "head": ""}),
            ('"head" must be a branch or', {"base": "main", "head": "a\nb"}),
            ('"base" must be a branch or', {"base": "HEAD", "head": "main"}),
        ):
            about = {"id": ID, "do": "start", "root": self.repo.dir, "to": {"kind": "chat"}}
            self.refused(said, self.store, ["request"], {**about, **refs})
        self.assertEqual(self.listed("requests"), [])

    def test_a_request_that_no_shell_of_windows_could_be_given_is_refused_before_it_is_stored(self):
        self.patch(shell, "WINDOWS", True)
        # Where the test runs, a path need not be one of Windows.
        self.patch(shell, "windows_path", lambda path: path)
        for name in ("a&b", "$(id)", "%OS%"):
            for refs in ({"base": name}, {"base": "main", "head": name}):
                about = {"id": ID, "do": "start", "root": self.repo.dir, "to": {"kind": "chat"}}
                self.refused("cannot go in a command", self.store, ["request"], {**about, **refs})
        self.assertEqual(self.listed("requests"), [])

    def test_the_requests_and_reviews_of_a_repository_are_found_by_any_spelling_of_its_path(self):
        self.start()
        self.save(self.store, self.repo.dir, SMALL)
        spelled = [f"{self.repo.dir}{os.sep}", os.path.join(self.repo.dir, ".")]
        if shell.WINDOWS:
            spelled += [self.repo.dir.replace("\\", "/"), self.repo.dir.lower()]
        for path in spelled:
            for what in ("list", "requests"):
                found = self.data(self.store, [what, "--root", path, "--json"])
                self.assertEqual([x["root"] for x in found], [self.repo.dir], path)

    def test_a_wrong_or_used_request_keeps_the_review_and_warns(self):
        other = changed()
        self.start(other)
        for request in (ID, "r-ffffffffffffffff", "nonsense"):
            args = ["save", "-", "--repo", self.repo.dir, "--request", request]
            done = cli(self.store, args, SMALL)
            self.assertEqual(done.code, 0, done.err)
            self.assertRegex(done.out + done.err, "warning:")
        self.assertEqual(len(self.listed("list")), 3)
        self.assertEqual(len(self.listed("requests", other)), 1)

    def test_a_request_is_dismissed_removed_when_it_failed_and_pruned_after_a_week(self):
        self.start()
        self.assertRegex(self.start().err, "sent already")
        self.step(do="end")
        self.assertTrue(self.listed("requests")[0]["ended"])
        self.step(do="finish", failed=True)
        self.assertEqual(self.listed("requests"), [])
        self.start()
        self.step(do="dismiss")
        self.assertEqual(self.listed("requests"), [])
        self.start()
        with inside(self.store), storage.writing():
            requests.write({**requests.read(ID), "at": "2020-01-01T00:00:00.000Z"})
        self.start(name=LATER)
        self.assertEqual([r["id"] for r in self.listed("requests")], [LATER])
