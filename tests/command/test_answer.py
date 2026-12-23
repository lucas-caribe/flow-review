"""`flow-review answer`: one change at a time to what the reviewer added, checked against the review."""

from tests.support.case import Case, Repo, cli, ref, review_of, temp


def spec():
    tests = [{"id": "t1", "title": "First"}, {"id": "t2", "title": "Second"}]
    return review_of([ref("a.py", 2, 3)], tests=tests)


class Answer(Case):
    def setUp(self):
        super().setUp()
        self.repo = Repo().write("a.py", "one\ntwo\nthree\nfour\n")
        self.repo.commit()
        self.repo.write("a.py", "one\nTWO\nthree\nfour\nfive\n")
        self.store = temp()
        self.review_id = self.save(self.store, self.repo.dir, spec())
        self.diff = self.show(self.store, self.review_id)["diff"]

    def feedback(self):
        return self.show(self.store, self.review_id)["feedback"]

    def answer(self, change=None, **fields):
        return self.ok(self.store, ["answer", self.review_id], change or fields)

    def no(self, said, change=None, **fields):
        before = self.feedback()
        self.refused(
            said, self.store, ["answer", self.review_id], fields if change is None else change
        )
        self.assertEqual(self.feedback(), before)

    def comment(self, name, rows, text="Why?"):
        """A comment on the diff of a.py: one, -two, +TWO, three, four, +five."""
        about = {"do": "comment-add", "id": name, "diff": self.diff, "file": "a.py"}
        return {**about, "rows": rows, "text": text}

    def test_a_comment_stores_the_rows_it_is_on_with_their_side_and_lines(self):
        self.answer({**self.comment("mixed", [0, 3]), "flow": "f", "step": "s"})
        self.answer(self.comment("added", [5, 5]))
        self.answer(self.comment("deleted", [1, 1], "Keep\n\nthe lines.\n"))
        mixed, added, deleted = self.feedback()["comments"]
        code = [[" ", 1, 1, "one"], ["-", 2, None, "two"], ["+", None, 2, "TWO"]]
        self.assertEqual(mixed["code"], [*code, [" ", 3, 3, "three"]])
        self.assertEqual(
            (mixed["side"], mixed["lines"], mixed["context"]), ("new", [1, 3], "Flow › Step")
        )
        self.assertEqual((added["side"], added["lines"]), ("new", [5, 5]))
        self.assertNotIn("context", added)
        self.assertEqual((deleted["side"], deleted["lines"]), ("old", [2, 2]))
        self.assertEqual(deleted["text"], "Keep\n\nthe lines.")
        self.assertEqual(deleted["diff"], self.diff)
        self.assertEqual(deleted["created"], deleted["updated"])

    def test_a_comment_sent_twice_is_one_comment_which_takes_the_last_text(self):
        self.answer(self.comment("c", [0, 0]))
        self.assertEqual(self.answer(self.comment("c", [0, 0])), "nothing to change\n")
        self.answer(self.comment("c", [0, 0], "Why, again?"))
        self.assertEqual([c["text"] for c in self.feedback()["comments"]], ["Why, again?"])

    def test_comments_are_edited_and_removed_and_a_gone_one_says_so(self):
        self.answer(self.comment("a", [0, 0]))
        self.answer(self.comment("b", [1, 1]))
        self.answer(do="comment-edit", id="a", text="Edited")
        self.answer(do="comment-remove", id="b")
        left = [(c["id"], c["text"]) for c in self.feedback()["comments"]]
        self.assertEqual(left, [("a", "Edited")])
        self.no("not in the review any more", do="comment-edit", id="b", text="x")
        self.no("not in the review any more", do="comment-remove", id="b")

    def test_the_overall_note_is_set_and_a_blank_one_removes_it(self):
        self.answer(do="overall", text="Good.\n")
        self.assertEqual(self.feedback()["overall"], "Good.\n")
        self.answer(do="overall", text="  \n")
        self.assertEqual(self.feedback()["overall"], "")

    def test_a_test_takes_a_result_and_a_note_each_on_its_own_and_can_be_removed(self):
        def entry():
            got = self.feedback()["tests"]["t1"]
            return got["result"], got["note"], got["title"], got["diff"]

        note = "Nothing happened"
        self.answer(do="test", test="t1", diff=self.diff, result="fail")
        self.answer(do="test", test="t1", note=note)
        self.assertEqual(entry(), ("fail", note, "First", self.diff))
        self.answer(do="test", test="t1", diff=self.diff, result=None)
        self.assertEqual(entry()[:2], (None, note))
        self.answer(do="test", test="t1", diff=self.diff, result="pass")
        self.assertEqual(entry()[:2], ("pass", note))
        self.answer(do="test", test="t2", diff=self.diff, result="pass")
        self.answer(do="test", test="t2", diff=self.diff, result=None)
        self.assertNotIn("t2", self.feedback()["tests"])
        self.answer(do="test-remove", test="t1")
        self.assertEqual(self.feedback()["tests"], {})

    def test_a_result_of_a_test_the_review_dropped_keeps_its_note_and_can_be_removed(self):
        self.answer(do="test", test="t2", diff=self.diff, result="fail", note="Broke")
        self.save(
            self.store, self.repo.dir, review_of([ref("a.py", 2)]), "--update", self.review_id
        )
        self.no('no test "t2"', do="test", test="t2", diff=self.diff, result="pass")
        self.answer(do="test", test="t2", note="Still broke")
        entry = self.feedback()["tests"]["t2"]
        self.assertEqual((entry["note"], entry["title"]), ("Still broke", "Second"))
        self.answer(do="test-remove", test="t2")
        self.assertEqual(self.feedback()["tests"], {})

    def test_a_step_is_marked_and_unmarked(self):
        self.answer(do="mark", flow="f", step="s", diff=self.diff)
        self.assertEqual(self.feedback()["reviewed"]["f"]["s"]["diff"], self.diff)
        self.answer(do="unmark", flow="f", step="s")
        self.assertEqual(self.feedback()["reviewed"], {})

    def test_what_the_review_does_not_have_is_refused_and_nothing_changes(self):
        c, diff, none = self.comment("c", [0, 0]), self.diff, "0" * 16
        self.no('no flow "x"', do="mark", flow="x", step="s", diff=diff)
        self.no('no step "x"', do="mark", flow="f", step="x", diff=diff)
        self.no("no such diff", do="mark", flow="f", step="s", diff=none)
        self.no('no test "x"', do="test", test="x", diff=diff, result="pass")
        self.no('"result" must be', do="test", test="t1", diff=diff, result="maybe")
        self.no("no such diff", do="test", test="t1", diff="..", result="pass")
        self.no("no such diff", {**c, "diff": none})
        self.no(r"no file b\.py", {**c, "file": "b.py"})
        self.no('"rows" must be', {**c, "rows": [2, 1]})
        self.no('"rows" must be', {**c, "rows": [0, 6]})
        self.no('"rows" must be', {**c, "rows": [0, True]})
        self.no('"id" must be an id', {**c, "id": "../c"})
        self.no("needs a text", {**c, "text": " \n "})
        self.no("longer than", {**c, "text": "x" * 100_001})
        self.no('"text" must be text', {**c, "text": "\ud800"})
        self.no('"step" must be an id', {**c, "flow": "f"})
        self.no('unknown field "more"', {**c, "more": 1})
        self.no('"do" is one of', do="clear")
        self.no('"do" is one of', "[]")

    def test_an_update_keeps_everything_the_reviewer_added(self):
        self.answer(self.comment("c", [0, 0]))
        self.answer(do="overall", text="Note")
        self.answer(do="test", test="t1", diff=self.diff, result="pass")
        self.answer(do="mark", flow="f", step="s", diff=self.diff)
        before = self.feedback()
        self.repo.write("a.py", "one\nother\nthree\n")
        self.save(self.store, self.repo.dir, spec(), "--update", self.review_id)
        # The comment's line is still there; the step's code, which changed, keeps its mark as it was made.
        before["comments"][0]["diff"] = self.show(self.store, self.review_id)["diff"]
        self.assertEqual(self.feedback(), before)
        # The diff the entries name stays, so a change on it still works.
        self.answer(self.comment("late", [0, 0]))

    def test_changes_of_every_kind_after_one_another_all_stay(self):
        for i in range(8):
            self.answer(self.comment(f"c{i}", [0, 0]))
        self.answer(do="overall", text="Note")
        self.answer(do="test", test="t1", diff=self.diff, result="pass")
        self.answer(do="mark", flow="f", step="s", diff=self.diff)
        got = self.feedback()
        self.assertEqual(len(got["comments"]), 8)
        self.assertEqual(got["overall"], "Note")
        self.assertEqual(got["tests"]["t1"]["result"], "pass")
        self.assertEqual(got["reviewed"]["f"]["s"]["diff"], self.diff)

    def test_an_answer_to_a_review_that_is_not_there_is_refused(self):
        self.assertEqual(cli(self.store, ["answer", "20200101-000000"], {"do": "overall"}).code, 1)
