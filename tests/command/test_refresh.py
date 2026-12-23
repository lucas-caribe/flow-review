"""`flow-review refresh`: the comments of a review are found in the present code by their own code, or
stay as outdated."""

from tests.support.case import Repo, ref, text
from tests.support.reviewed import Reviewed, python, two

BODY = [f"line number {i}" for i in range(12)]


def with_line(line, *more):
    return text(*more, *BODY[:6], line, *BODY[6:])


class Refresh(Reviewed):
    def test_a_comment_follows_its_code_when_lines_come_and_go_around_it(self):
        self.review(python())
        changed = self.comment("a.py", "+    x = 3")
        mixed = self.comment("a.py", "-    x = 1", "+    x = 3", "     return None")
        deleted = self.comment("a.py", "-    x = 1")
        first = self.comment("a.py", "     return None")
        second = self.comment("a.py", "     return None", nth=1)
        self.repo.write("a.py", f"import os\n\n{two('x = 3', 'y = 5')}")
        self.assertEqual(self.check(), "changed")
        self.refresh()
        self.assertEqual(self.at(changed), "a.py:4-4")
        self.assertEqual(self.at(mixed), "a.py:4-5")
        code = [r[0] + r[3].strip() for r in self.get(mixed)["code"]]
        self.assertEqual(code, ["-x = 1", "+x = 3", " return None"])
        self.assertEqual(self.at(deleted), "a.py:2-2")
        self.assertEqual(self.get(deleted)["side"], "old")
        self.assertEqual(self.at(first), "a.py:5-5")
        self.assertEqual(self.at(second), "a.py:9-9")
        self.assertEqual(self.check(), "same")

    def test_lines_put_right_above_and_right_below_a_comment_do_not_matter(self):
        repo = Repo().write("n.txt", text(1, 2, 3, 4, 5))
        repo.commit()
        self.review(repo.write("n.txt", text(1, 2, "three", 4, 5)))
        c = self.comment("n.txt", "+three")
        repo.write("n.txt", text(1, 2, "above", "three", "below", 4, 5))
        self.refresh()
        self.assertEqual(self.at(c), "n.txt:4-4")

    def test_removed_or_ambiguous_code_makes_a_comment_outdated_with_its_original_lines(self):
        self.review(python())
        names = [
            self.comment("a.py", "     return None"),
            self.comment("a.py", "+    x = 3"),
            self.comment("a.py", "-    x = 1", "+    x = 3"),
            self.comment("a.py", " "),
        ]
        kept = self.feedback()["comments"]
        # The first `return None`, `x = 3` and the blank line go; `g` still has a `return None`.
        gone = text("def f():", "    pass", "def g():", "    y = 2", "    return None")
        self.repo.write("a.py", gone)
        self.refresh()
        self.assertEqual([self.at(name) for name in names], ["outdated"] * 4)
        self.assertEqual(self.feedback()["comments"], kept)
        self.assertEqual(self.get(names[0])["lines"], [3, 3])
        data = self.data(self.store, ["feedback", self.review_id, "--json"])
        self.assertEqual({c["current"] for c in data["comments"]}, {False})

    def test_a_copy_of_the_commented_line_in_new_code_is_not_taken_for_it(self):
        def f(x, *rest):
            return ["def f():", f"    x = {x}", *rest]

        g = ["", "def g():", "    y = 2"]
        repo = Repo().write("a.py", "start\n")
        repo.commit()
        self.review(repo.write("a.py", text(*f(1, "    return None"), *g)))
        c = self.comment("a.py", "+    return None")
        for x in (1, 9):
            h = ["", "def h():", "    z = 3", "    return None"]
            repo.write("a.py", text(*f(x), *h, *g))
            self.refresh()
            self.assertEqual(self.at(c), "outdated")

    def test_equal_lines_side_by_side_one_of_them_gone_tie(self):
        repo = Repo().write("a.js", "start\n")
        repo.commit()
        self.review(repo.write("a.js", text("one();", "}", "}", "two();", "", "", "three();")))
        brace = self.comment("a.js", "+}")
        blank = self.comment("a.js", "+", nth=1)
        repo.write("a.js", text("one();", "}", "two();", "", "three();"))
        self.refresh()
        self.assertEqual((self.at(brace), self.at(blank)), ("outdated", "outdated"))
        # Both again, lower down: each is known by its neighbors.
        lines = ("zero();", "one();", "}", "}", "two();", "", "", "three();")
        repo.write("a.js", text(*lines))
        self.refresh()
        self.assertEqual((self.at(brace), self.at(blank)), ("a.js:3-3", "a.js:7-7"))

    def test_a_line_now_after_its_former_upper_neighbor_and_before_its_lower_one_ties(self):
        repo = Repo().write("a.js", "start\n")
        repo.commit()
        self.review(repo.write("a.js", text("one();", "call();", "two();")))
        c = self.comment("a.js", "+call();")
        repo.write("a.js", text("one();", "call();", "three();", "call();", "two();"))
        self.refresh()
        self.assertEqual(self.at(c), "outdated")

    def test_deleted_lines_are_looked_for_among_the_deleted_ones_only(self):
        self.review(python())
        c = self.comment("a.py", "-    x = 1")
        both = self.comment("a.py", "-    x = 1", "+    x = 3")
        # The old line is back, beside the new one.
        self.repo.write("a.py", two("x = 1\n    x = 3"))
        self.refresh()
        self.assertEqual((self.at(c), self.at(both)), ("outdated", "outdated"))

    def test_a_comment_whose_lines_an_unchanged_one_now_splits_is_outdated(self):
        repo = Repo().write("n.txt", text("top", "former", "middle", "end"))
        repo.commit()
        self.review(repo.write("n.txt", text("top", "three other words", "middle", "end")))
        former, new = self.comment("n.txt", "-former"), self.comment("n.txt", "+three other words")
        both = self.comment("n.txt", "-former", "+three other words")
        repo.write("n.txt", text("top", "middle", "three other words", "end"))
        self.refresh()
        self.assertEqual([r[0] for r in self.rows("n.txt")], [" ", "-", " ", "+", " "])
        self.assertEqual((self.at(former), self.at(new)), ("n.txt:2-2", "n.txt:3-3"))
        self.assertEqual(self.at(both), "outdated")

    def test_a_comment_follows_a_file_git_reports_as_renamed_also_when_it_is_renamed_again(self):
        repo = Repo().write("a.txt", with_line("old"))
        repo.commit()
        self.review(repo.write("a.txt", with_line("new")), [ref("a.txt", 7)])
        c, old = self.comment("a.txt", "+new"), self.comment("a.txt", "-old")
        repo.move("a.txt", "b.txt").write("b.txt", with_line("new", "top"))
        self.refresh()
        self.assertEqual((self.at(c), self.at(old)), ("b.txt:8-8", "b.txt:7-7"))
        [step] = self.now()["flows"][0]["steps"]
        self.assertEqual(step["refs"], [{"file": "b.txt", "side": "new", "lines": [8, 8]}])
        repo.move("b.txt", "c.txt")
        self.refresh()
        self.assertEqual((self.at(c), self.at(old)), ("c.txt:8-8", "c.txt:7-7"))
        repo.move("c.txt", "a.txt")
        self.refresh()
        self.assertEqual(self.at(c), "a.txt:8-8")

    def test_a_new_file_at_the_old_path_does_not_take_the_comments(self):
        for tracked in (True, False):
            repo = Repo().write("a.txt", with_line("old") if tracked else "x\n")
            repo.commit()
            file = "a.txt" if tracked else "n.txt"
            self.review(repo.write(file, with_line("new line of code")))
            c = self.comment(file, "+new line of code")
            repo.move(file, "moved.txt")
            lines = ("another", "file", "altogether", "new line of code", "the", "end")
            repo.write(file, text(*lines))
            self.refresh()
            self.assertEqual(self.at(c), "moved.txt:7-7")

    def test_an_untracked_file_is_followed_by_its_content_and_two_copies_tie(self):
        repo = Repo().write("x", "x\n")
        repo.commit()
        self.review(repo.write("new.txt", with_line("mine")))
        c = self.comment("new.txt", "+mine")
        repo.move("new.txt", "one.txt").write("unlike.txt", "mine\n")
        self.refresh()
        self.assertEqual(self.at(c), "one.txt:7-7")
        repo.move("one.txt", "two.txt").write("three.txt", with_line("mine"))
        self.refresh()
        self.assertEqual(self.at(c), "outdated")
        repo.remove("three.txt")
        self.refresh()
        self.assertEqual(self.at(c), "two.txt:7-7")

    def test_a_file_the_change_no_longer_touches_is_read_at_the_base_and_a_gone_one_keeps_its_comments(
        self,
    ):
        self.review(python(), [ref("a.py", 4, 5)])
        stays = self.comment("a.py", "     return None")
        gone = self.comment("a.py", "+    x = 3")
        other = self.comment("other.py", "+changed")
        self.repo.restore("a.py")
        self.repo.remove("other.py")
        self.refresh()
        where = [self.at(c) for c in (stays, gone, other)]
        self.assertEqual(where, ["a.py:3-3", "outdated", "outdated"])
        now = self.now()
        file = next(f for f in now["files"] if f["path"] == "a.py")
        self.assertEqual(file["status"], "unchanged")
        self.assertNotIn("diff", now["flows"][0]["steps"][0]["refs"][0])
        # Nothing of the code changed since, also once no comment is in the unchanged file.
        self.answer(do="comment-remove", id=stays)
        self.assertEqual(self.check(), "same")
        # With every change undone the review has an empty diff, and is still there.
        self.repo.restore("other.py")
        self.refresh()
        self.assertEqual(self.now()["coverage"]["changed"], 0)
        self.assertEqual(self.at(gone), "outdated")
