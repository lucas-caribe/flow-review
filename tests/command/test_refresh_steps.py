"""`flow-review refresh`: the steps and marks of a review, the commit it compares with, an update, and a
refresh that is cut short or overtaken."""

import json
from unittest import mock

from cli.main import main
from store import answers, refresh
from tests.support.case import Repo, cli, contents, ref, review_of, rewrite, text
from tests.support.reviewed import Reviewed, python, two


class RefreshSteps(Reviewed):
    def refs(self, step=0):
        return self.now()["flows"][0]["steps"][step]["refs"]

    def marked(self, step="s"):
        return self.feedback()["reviewed"]["f"][step]["diff"]

    def test_the_steps_whose_code_changed_are_outdated_or_lose_their_mark_and_the_others_keep_it(
        self,
    ):
        def step(name, *refs):
            return {"id": name, "label": name, "refs": list(refs)}

        steps = [
            step("edited", ref("a.py", 5, 6), ref("a.py", 2)),
            step("moved", ref("a.py", 5, 7)),
            step("deleted", ref("a.py", 2, side="old")),
            step("beside", ref("a.py", 7)),
            step("none"),
        ]
        self.review(python(), {"flows": [{"id": "f", "name": "F", "steps": steps}]})
        for s in steps:
            self.mark(s["id"])
        first = self.now()["diff"]
        self.repo.write("a.py", f"import os\n{two('x = 4')}end\n")
        self.assertRegex(self.refresh(), r"1 step outdated\n {2}flow f, step edited\n")
        now = self.now()
        edited, moved, deleted = (s["refs"] for s in now["flows"][0]["steps"][:3])
        outdated = {"file": "a.py", "side": "new", "lines": [2, 2], "diff": first}
        self.assertEqual(edited, [{"file": "a.py", "side": "new", "lines": [6, 7]}, outdated])
        self.assertEqual(moved[0]["lines"], [6, 8])
        self.assertEqual(deleted[0], {"file": "a.py", "side": "old", "lines": [2, 2]})
        self.assertEqual(self.marked("edited"), first)
        for name in ("moved", "deleted", "beside", "none"):
            self.assertEqual(self.marked(name), now["diff"], name)
        # The outdated reference takes no line into its flow.
        left = [(r["file"], r["side"], r["lines"]) for r in now["coverage"]["leftOut"]]
        new = [("a.py", "new", [n, n]) for n in (1, 3, 9)]
        other = [("other.py", side, [1, 1]) for side in ("old", "new")]
        self.assertEqual(left, new + other)
        # Its diff stays while only the reference names it, and an update clears it.
        self.answer(do="unmark", flow="f", step="edited")
        for x in (5, 6):
            self.repo.write("a.py", two(f"x = {x}"))
            self.refresh()
        self.assertIn(first, self.diffs())
        again = [{k: f[k] for k in ("id", "name", "steps")} for f in self.now()["flows"]]
        self.update({"flows": again})
        self.assertNotIn('"diff"', json.dumps(self.now()["flows"]))

    def test_a_diff_that_only_an_outdated_step_names_is_kept(self):
        self.review(python(), [ref("a.py", 2)])
        for x, top in ((3, "import os\n"), (4, ""), (5, ""), (6, "")):
            self.repo.write("a.py", top + two(f"x = {x}"))
            self.refresh()
            if top:
                named = self.now()["diff"]
        now = self.now()
        self.assertEqual(self.refs()[0]["diff"], named)
        others = [now["diff"], now["previous"], now["written"]]
        self.assertNotIn(named, others)
        self.assertEqual(self.diffs(), sorted([named, *others]))
        self.assertIn("a.py 3", self.ok(self.store, ["todo", self.review_id]))

    def test_a_line_deleted_inside_a_step_takes_its_mark_though_its_lines_are_all_found(self):
        repo = Repo().write("a.txt", text(1, 2, 3, 4))
        repo.commit()
        self.review(repo.write("a.txt", text(1, 2, 3, 4, 5)), [ref("a.txt", 1)])
        diff = self.now()["diff"]
        self.mark()
        repo.write("a.txt", text(1, 3, 4, 5))
        self.refresh()
        self.assertEqual(self.refs(), [{"file": "a.txt", "side": "new", "lines": [1, 1]}])
        self.assertEqual(self.marked(), diff)

    def test_a_second_refresh_changes_nothing_and_undoing_an_edit_brings_everything_back(self):
        self.review(python(), [ref("a.py", 2)])
        c, blank = self.comment("a.py", "+    x = 3"), self.comment("a.py", " ")
        self.mark()
        before = self.now()
        self.repo.write("a.py", two("x = 4").replace("\n\n", "\n"))
        self.refresh()
        self.assertEqual((self.at(c), self.at(blank)), ("outdated", "outdated"))
        stored = contents(self.store)
        self.assertRegex(self.refresh(), "^nothing changed in review")
        self.assertEqual(contents(self.store), stored)
        # Undone beside another edit, so that the diff is a third one.
        self.repo.write("a.py", two("x = 3")).write("other.py", "more\n")
        self.refresh()
        self.assertEqual((self.at(c), self.at(blank)), ("a.py:2-2", "a.py:4-4"))
        self.assertNotIn("diff", self.refs()[0])
        self.repo.write("other.py", "changed\n")
        self.refresh()
        now = self.now()
        self.assertEqual(now["feedback"]["comments"], before["feedback"]["comments"])
        self.assertEqual((now["flows"], now["diff"]), (before["flows"], before["diff"]))

    def test_uncommitted_changes_keep_their_commit_after_the_user_commits_also_in_an_update(self):
        self.review(python(), [ref("a.py", 2)])
        c = self.comment("a.py", "+    x = 3")
        base, diff = self.now()["base"], self.now()["diff"]
        head = self.repo.commit()
        self.assertEqual(self.check(), "same")
        self.refresh()
        now = self.now()
        self.assertEqual((now["base"], now["diff"], self.at(c)), (base, diff, "a.py:2-2"))
        self.repo.write("a.py", f"import os\n{two('x = 3')}")
        self.refresh()
        self.assertEqual((self.now()["base"], self.at(c)), (base, "a.py:3-3"))
        self.repo.write("a.py", f"import os\nimport sys\n{two('x = 3')}")
        self.update(review_of([ref("a.py", 4)]))
        self.assertEqual((self.now()["base"], self.at(c)), (base, "a.py:4-4"))
        # Asked for, the base is HEAD as it is now.
        self.update(review_of([]), "--base", "HEAD")
        self.assertEqual(self.now()["base"]["commit"], head)
        self.assertEqual(self.at(c), "a.py:4-4")

    def test_a_review_against_a_branch_works_out_where_it_left_it_again(self):
        repo = Repo().write("a.txt", text(1, 2, 3)).write("b.txt", "b\n")
        repo.commit()
        repo.switch("work", new=True).write("a.txt", text(1, 2, 3, "mine")).commit()
        self.review(repo, [ref("a.txt", 4)], "--base", "main")
        c = self.comment("a.txt", "+mine")
        main_ = repo.switch("main").write("a.txt", text(0, 1, 2, 3)).commit()
        repo.switch("work").write("a.txt", text(0, 1, 2, 3, "mine")).commit("main")
        self.refresh()
        self.assertEqual(self.now()["base"]["commit"], main_)
        self.assertEqual(self.at(c), "a.txt:5-5")
        self.assertEqual(self.now()["coverage"]["changed"], 1)

    def test_a_missing_commit_or_repository_refuses_the_refresh_and_changes_nothing(self):
        self.review(python())
        self.comment("a.py", "+    x = 3")
        good = {k: v for k, v in self.now().items() if k not in ("files", "feedback")}

        def refused(said):
            before = contents(self.store)
            for args in ([], ["--check"]):
                self.refused(said, self.store, ["refresh", self.review_id, *args])
            self.assertEqual(contents(self.store), before)

        gone = {**good, "base": {"ref": "HEAD", "commit": "1" * 40}}
        rewrite(self.store, "reviews", self.review_id, gone)
        refused("the commit review .* compares with, 111111111111, is not in .* any more")
        rewrite(self.store, "reviews", self.review_id, good)
        self.repo.move(".git", "git")
        refused("is not a repository any more")

    def test_a_comment_made_on_the_diff_before_a_refresh_is_placed_as_it_is_added(self):
        self.review(python())
        diff = self.now()["diff"]
        rows = [r[0] + r[3] for r in self.rows("a.py")]

        def at(line):
            return {"diff": diff, "file": "a.py", "rows": [rows.index(line)] * 2}

        self.repo.write("a.py", f"import os\n{two('x = 3').replace('def g', 'def k')}")
        self.refresh()
        self.answer(do="comment-add", id="found", **at("+    x = 3"), text="found")
        self.answer(do="comment-add", id="lost", **at(" def g():"), text="lost")
        self.assertEqual((self.at("found"), self.at("lost")), ("a.py:3-3", "outdated"))
        self.assertEqual(self.get("lost")["lines"], [5, 5])

        def place(line):
            return self.data(self.store, ["place", self.review_id], at(line))

        self.assertIsNone(place(" def g():"))
        found = place("+    x = 3")
        self.assertEqual(self.rows("a.py")[found["rows"][0]], ["+", None, 3, "    x = 3"])
        self.assertEqual((found["diff"], found["file"]), (self.now()["diff"], "a.py"))

    def test_save_update_moves_comments_and_marks_as_a_refresh_does(self):
        self.review(python(), [ref("a.py", 2)])
        c, lost = self.comment("a.py", "+    x = 3"), self.comment("other.py", "+changed")
        self.mark()
        self.repo.write("a.py", f"import os\n{two('x = 3')}").write("other.py", "again\n")
        self.update(review_of([ref("a.py", 3)]))
        self.assertEqual((self.at(c), self.at(lost)), ("a.py:3-3", "outdated"))
        second = self.now()["diff"]
        self.assertEqual(self.marked(), second)
        # The same step on other code was not reviewed.
        self.repo.write("a.py", f"import os\n\n{two('x = 3')}")
        self.update(review_of([ref("a.py", 3)]))
        self.assertEqual(self.marked(), second)

    def test_a_review_that_changes_while_git_is_read_is_read_again(self):
        for updated in (False, True):
            self.review(python())
            self.comment("a.py", "+    x = 3")
            self.repo.write("a.py", f"import os\n{two('x = 3')}")
            real, done = refresh.read_code, []

            def slow(review, stored, updated=updated, real=real, done=done):
                """After git was read, an agent's update or a comment git was not asked about comes in."""
                got = real(review, stored)
                if not done:
                    done.append(1)
                    if updated:
                        path = f"{self.repo.dir}/.git/update.json"
                        with open(path, "w", encoding="utf-8") as f:
                            json.dump(review_of([], title="Updated meanwhile"), f)
                        main(["save", path, "--update", self.review_id, "--repo", review["root"]])
                    late = {"id": "late", "file": "a.py", "rows": [3, 3], "text": "late"}
                    change = {"do": "comment-add", "diff": review["diff"], **late}
                    answers.apply(self.review_id, change)
                return got

            with mock.patch.object(refresh, "read_code", slow):
                ran = cli(self.store, ["refresh", self.review_id])
            self.assertEqual(ran.code, 0, ran.err)
            self.assertEqual((self.at("c0"), self.at("late")), ("a.py:3-3", "a.py:4-4"))
            if updated:
                self.assertEqual(self.now()["title"], "Updated meanwhile")
