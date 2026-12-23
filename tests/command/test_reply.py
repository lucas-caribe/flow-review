"""`flow-review reply`: what an agent answers to the comments and failed tests, and which one each reply
reaches."""

from tests.support.case import Case, Repo, ref, review_of, rewrite, temp

A = "s-aaaaaaaa"
B = "s-bbbbbbbb"


def fixed(n, text):
    return {"n": n, "status": "fixed", "text": text}


class Reply(Case):
    def setUp(self):
        super().setUp()
        self.repo = Repo().write("a.py", "alpha one\nbeta two\ngamma three\ndelta four\n")
        self.repo.commit()
        self.repo.write("a.py", "alpha one\nBETA TWO two\ngamma three\nDELTA FOUR four\n")
        self.store = temp()
        tests = [{"id": "t1", "title": "One"}, {"id": "t2", "title": "Two"}]
        spec = review_of([ref("a.py", 2), ref("a.py", 4)], tests=tests)
        self.review_id = self.save(self.store, self.repo.dir, spec)
        self.diff = self.show(self.store, self.review_id)["diff"]

    def feedback(self):
        return self.show(self.store, self.review_id)["feedback"]

    def answer(self, **change):
        return self.ok(self.store, ["answer", self.review_id], change)

    def comment(self, name, row):
        about = {"id": name, "diff": self.diff, "file": "a.py", "rows": [row, row]}
        self.answer(do="comment-add", **about, text=name)

    def fail_test(self, name):
        self.answer(do="test", test=name, diff=self.diff, result="fail", note="Broke")

    def send(self, send):
        key = self.data(self.store, ["send", self.review_id, "--preview"])["new"]["key"]
        to = {"kind": "chat", "chat": "one"}
        start = {"do": "start", "send": send, "scope": "new", "key": key, "to": to}
        self.assertEqual(self.ok(self.store, ["send", self.review_id], start), "saved\n")
        self.ok(
            self.store,
            ["send", self.review_id],
            {"do": "finish", "send": send, "outcome": "delivered"},
        )

    def args(self, send):
        return ["reply", self.review_id, "-", *(["--send", send] if send else [])]

    def reply(self, replies, send=None):
        return self.ok(self.store, self.args(send), replies)

    def no(self, replies, said, send=None):
        before = self.feedback()
        self.refused(said, self.store, self.args(send), replies)
        self.assertEqual(self.feedback(), before)

    def got(self):
        """The texts of the replies to each comment and test, as `feedback --json` gives them."""
        data = self.data(self.store, ["feedback", self.review_id, "--json"])
        entries = [*data["comments"], *data["failedTests"]]
        return {e["id"]: [r["text"] for r in e["replies"]] for e in entries}

    def test_replies_are_saved_read_changed_and_removed(self):
        self.comment("c2", 4)
        self.comment("c1", 1)
        self.fail_test("t2")
        self.send(A)
        said = self.reply([fixed(1, "Done"), fixed("F1", "Fixed it")], A)
        self.assertEqual(said, "saved\nno reply yet to: 2\n")
        # Numbers go by the text, which has the comments in file order.
        self.assertEqual(self.got(), {"c1": ["Done"], "c2": [], "t2": ["Fixed it"]})
        first = self.feedback()["replies"][0]
        self.assertTrue(first.pop("at"))
        of = next(c for c in self.feedback()["comments"] if c["id"] == "c1")["updated"]
        about = {"comment": "c1", "of": of, "status": "fixed", "text": "Done", "send": A}
        self.assertEqual(first, about)
        self.assertRegex(self.reply([fixed(1, "Done")], A), "^nothing to change\n")
        self.reply([{"n": "1", "status": "question", "text": "Which one?"}], A)
        self.assertEqual(self.got()["c1"], ["Which one?"])
        said = self.reply([{"n": 1, "remove": True}, fixed(2, "Too")], A)
        self.assertEqual(said, "saved\nno reply yet to: 1\n")
        self.assertEqual(self.got(), {"c1": [], "c2": ["Too"], "t2": ["Fixed it"]})
        self.assertRegex(self.reply([{"n": 1, "remove": True}], A), "^nothing to change\n")

    def test_a_number_belongs_to_its_send_so_replies_to_an_older_one_still_reach_their_comment(
        self,
    ):
        self.comment("c1", 1)
        self.comment("c2", 4)
        self.fail_test("t1")
        self.send(A)
        self.comment("c3", 5)
        self.fail_test("t2")
        self.send(B)
        # In both sends 1 and F1 are there, and stand for others.
        self.reply([fixed(1, "to c3"), fixed("F1", "to t2")], B)
        self.reply([fixed(1, "to c1"), fixed(2, "to c2"), fixed("F1", "to t1")], A)
        expected = {name: [f"to {name}"] for name in ("c1", "c2", "c3", "t1", "t2")}
        self.assertEqual(self.got(), expected)

    def test_a_reply_reaches_its_comment_after_that_was_edited_and_after_another_was_removed(self):
        self.comment("c1", 1)
        self.comment("c2", 4)
        self.send(A)
        self.answer(do="comment-remove", id="c1")
        self.answer(do="comment-edit", id="c2", text="Edited")
        said = r'reply number 1 \(to 1\): the review has no comment "c1"'
        self.no([fixed(1, "x")], said, A)
        # Nothing waits for the comment that is gone.
        self.assertEqual(self.reply([fixed(2, "to the first text")], A), "saved\n")
        now = self.feedback()
        self.assertNotEqual(now["replies"][0]["of"], now["comments"][0]["updated"])
        # The edited text goes as number 1, and has a reply of its own.
        self.send(B)
        self.reply([fixed(1, "to the edited one")], B)
        self.assertEqual(self.got(), {"c2": ["to the first text", "to the edited one"]})
        self.answer(do="comment-remove", id="c2")
        self.assertNotIn("replies", self.feedback())

    def test_replies_stay_with_a_comment_through_a_refresh_and_an_update(self):
        self.comment("c1", 2)
        self.comment("gone", 5)
        self.send(A)
        self.reply([fixed(1, "one"), fixed(2, "two")], A)
        replies = self.feedback()["replies"]
        code = "alpha one\nBETA TWO two\ngamma three\nother\n"
        self.repo.write("a.py", f"top\n{code}")
        self.ok(self.store, ["refresh", self.review_id])
        self.assertEqual(self.got(), {"c1": ["one"], "gone": ["two"]})
        self.repo.write("a.py", f"top\ntop\n{code}")
        self.save(
            self.store, self.repo.dir, review_of([ref("a.py", 4)]), "--update", self.review_id
        )
        self.assertEqual(self.feedback()["replies"], replies)
        self.assertEqual(self.feedback()["comments"][0]["lines"], [4, 4])

    def test_without_a_send_a_comment_or_a_failed_test_is_named_by_its_id(self):
        self.comment("c1", 1)
        self.fail_test("t1")
        self.reply(
            [
                {"comment": "c1", "status": "replied", "text": "As it should be"},
                {"test": "t1", "status": "fixed", "text": "Works"},
            ]
        )
        self.assertEqual(self.got(), {"c1": ["As it should be"], "t1": ["Works"]})
        self.assertNotIn("send", self.feedback()["replies"][0])
        # A click that clears the result and sets it again keeps the reply.
        self.answer(do="test", test="t1", diff=self.diff, result=None, note="")
        self.assertEqual(self.feedback()["tests"], {})
        self.fail_test("t1")
        self.assertEqual(self.got()["t1"], ["Works"])
        self.reply([{"test": "t1", "remove": True}])
        self.assertEqual(self.got()["t1"], [])

    def test_a_reply_that_names_nothing_is_refused_with_the_reason_and_none_of_the_list_is_saved(
        self,
    ):
        self.comment("c1", 1)
        self.fail_test("t1")
        self.send(A)
        good = fixed(1, "x")

        def by(**key):
            return [{**key, "status": "fixed", "text": "x"}]

        lost = r"reply number 2 \(to 2\): s-aaaaaaaa has no such number \(it has 1, F1\)"
        self.no([good, fixed(2, "x")], lost, A)
        self.no([fixed("F2", "x")], "no such number", A)
        self.no([good], "a number means nothing without the send it is from")
        self.no([good], "has no send s-bbbbbbbb", B)
        self.no([good], "must be a send id", "x")
        self.no(by(comment="c9"), 'no comment "c9"')
        self.no(by(test="t9"), 'no test "t9"')
        self.no(by(test="t2"), 'the test "t2" has not failed')
        self.no(by(test="t2"), 's-aaaaaaaa does not hold the test "t2"', A)
        self.no(by(), "name what it answers with one of: n, comment, test")
        self.no(by(n=1, comment="c1"), "name what it answers", A)
        again = {"comment": "c1", "status": "fixed", "text": "y"}
        self.no([good, again], "second one to the comment c1", A)
        self.no([{**good, "status": "done"}], '"status" must be one of', A)
        self.no([{**good, "text": " "}], 'needs a "text"', A)
        self.no([{**good, "text": "a\nb"}], "must be one line", A)
        self.no([{**good, "remove": True}], '"remove" is true, and goes without', A)
        self.no([{**good, "more": 1}], 'unknown field "more"', A)
        self.no([1], "must be an object", A)
        self.no([], "a list that holds at least one", A)
        rewrite(self.store, "feedback", self.review_id, {"format": 1, "replies": [{"text": "x"}]})
        self.refused("reply number 1 is malformed", self.store, ["feedback", self.review_id])

    def test_replies_and_marks_after_one_another_all_stay(self):
        for i in range(4):
            self.comment(f"c{i}", 1)
        self.send(A)
        [step] = self.data(self.store, ["ranges", self.review_id])["flows"][0]["steps"]
        self.assertEqual(len(step["ranges"]), 2)
        for n in (1, 2, 3, 4):
            self.reply([fixed(n, f"r{n}")], A)
        for found in step["ranges"]:
            self.answer(do="range-mark", diff=self.diff, file=found["file"], rows=found["rows"])
        self.comment("late", 0)
        self.answer(do="test", test="t1", diff=self.diff, result="pass")
        now = self.feedback()
        self.assertEqual(sorted(r["text"] for r in now["replies"]), ["r1", "r2", "r3", "r4"])
        self.assertEqual(len(now["ranges"]), 2)
        # The second mark found the first, and marked the step.
        self.assertEqual(now["reviewed"]["f"]["s"]["diff"], self.diff)
        self.assertEqual(len(now["comments"]), 5)
        self.assertEqual(now["tests"]["t1"]["result"], "pass")
