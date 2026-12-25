"""`flow-review send` and `feedback --send`: what a send holds, what it is kept as, and what counts as
sent. And the session `save` records, by which the chat that wrote a review is found."""

from core import feedback, shell
from tests.support.case import (
    CLI,
    Case,
    Repo,
    contents,
    ref,
    review_of,
    rewrite,
    temp,
    typed,
)

TYPED = typed(CLI)
A = "s-aaaaaaaa"
B = "s-bbbbbbbb"
CODE = "alpha one\nBETA TWO two\ngamma three\n"


def held(view):
    return view["comments"], view["tests"], view["note"]


class Send(Case):
    def setUp(self):
        super().setUp()
        self.repo = Repo().write("a.py", "alpha one\nbeta two\ngamma three\ndelta four\n")
        self.repo.commit()
        self.repo.write("a.py", f"{CODE}DELTA FOUR four\n")
        self.store = temp()
        fails = {"id": "t1", "title": "Fails", "steps": ["Do it"], "expect": "a result"}
        spec = review_of([ref("a.py", 2)], tests=[fails, {"id": "t2", "title": "Passes"}])
        self.review_id = self.save(self.store, self.repo.dir, spec)
        self.diff = self.show(self.store, self.review_id)["diff"]

    def on(self, *args, given=""):
        command, *rest = args
        return self.ok(self.store, [command, self.review_id, *rest], given)

    def answer(self, **change):
        self.on("answer", given=change)

    def comment(self, name, rows, text):
        about = {"id": name, "diff": self.diff, "file": "a.py", "rows": rows}
        self.answer(do="comment-add", **about, text=text)

    def fail_test(self, note):
        self.answer(do="test", test="t1", diff=self.diff, result="fail", note=note)

    def preview(self, *options):
        return self.data(self.store, ["send", self.review_id, "--preview", *options])

    def start(self, send, scope, key):
        to = {"kind": "chat", "chat": "one"}
        about = {"send": send, "scope": scope, "key": key, "to": to}
        return self.on("send", given={"do": "start", **about})

    def finish(self, send, outcome, **more):
        self.on("send", given={"do": "finish", "send": send, "outcome": outcome, **more})

    def sends(self):
        return self.show(self.store, self.review_id)["feedback"]["sends"]

    def test_comments_on_a_repository_no_windows_command_can_name_still_print(self):
        self.patch(shell, "WINDOWS", True)
        for root, named in (
            (r"C:\work\my app", '"C:/work/my app"'),
            (r"C:\work\Projects [old]\app", r"`C:\work\Projects [old]\app`"),
        ):
            note = feedback.update_note({"id": "fr-1", "root": root}, "flow-review")
            self.assertIn(f"The repository of this review is {named}, which", note)

    def test_a_send_prints_what_its_preview_held_whatever_changed_since(self):
        self.comment("c1", [1, 2], "Why $(touch /tmp/x) upper case?")
        self.comment("c2", [4, 5], "And here?")
        self.fail_test("Nothing happened")
        self.answer(do="overall", text="Good start.")
        seen = self.preview("--send", A)
        self.assertEqual(held(seen["all"]), (2, 1, True))
        self.assertEqual(seen["new"], seen["all"])
        text = seen["all"]["text"]
        self.assertIn(f"{TYPED} reply {self.review_id} <file> --send {A}`", text)
        self.assertIn("Why $(touch /tmp/x) upper case?", text)
        self.assertIn(f"The repository of this review is {shell.path_word(self.repo.dir)},", text)
        self.assertIn(f"update review {self.review_id}: `{TYPED} guide --update`", text)
        self.assertEqual(self.start(A, "new", seen["new"]["key"]), "saved\n")
        self.finish(A, "delivered")

        self.answer(do="comment-edit", id="c1", text="Edited")
        self.answer(do="comment-remove", id="c2")
        self.answer(do="test-remove", test="t1")
        self.repo.write("a.py", f"zero new line\n{CODE}other\n")
        self.on("refresh")
        self.assertNotEqual(self.preview()["all"]["text"], text)
        self.assertEqual(self.on("feedback", "--send", A), text)

    def test_a_text_asks_for_the_replies_by_its_send_or_by_id_and_its_key_is_the_same(self):
        self.fail_test("Nothing happened")
        plain, named = self.preview()["all"], self.preview("--send", A)["all"]
        self.assertEqual(plain["text"], self.on("feedback"))
        self.assertIn(f"{TYPED} reply {self.review_id} <file>`", plain["text"])
        self.assertNotIn("--send", plain["text"])
        self.assertEqual(plain["key"], named["key"])
        self.answer(do="test-remove", test="t1")
        self.answer(do="overall", text="Good start.")
        self.assertNotIn(f" reply {self.review_id}", self.preview("--send", A)["all"]["text"])
        on = ["send", self.review_id, "--send"]
        self.refused("--send needs --preview", self.store, [*on, A], code=2)
        self.refused('"send" must be', self.store, [*on, "s-1; ls", "--preview"])

    def test_new_holds_what_no_send_that_went_has_as_it_is_now_and_all_holds_everything(self):
        self.comment("c1", [1, 2], "First")
        self.comment("c2", [4, 5], "Second")
        self.fail_test("It broke")
        self.answer(do="overall", text="Note")
        self.start(A, "all", self.preview()["all"]["key"])
        self.finish(A, "pending")
        nothing = {"key": "", "text": "", "comments": 0, "tests": 0, "note": False}
        self.assertEqual(self.preview()["new"], nothing)

        self.answer(do="comment-edit", id="c2", text="Second, again")
        self.comment("c3", [1, 1], "Third")
        got = self.preview()
        self.assertEqual(held(got["new"]), (2, 0, False))
        self.assertIn("Second, again", got["new"]["text"])
        self.assertIn("Third", got["new"]["text"])
        self.assertNotIn("First", got["new"]["text"])
        self.assertEqual(held(got["all"]), (3, 1, True))

        # Moving a comment is no edit of it.
        self.start(B, "new", got["new"]["key"])
        self.finish(B, "delivered")
        self.repo.write("a.py", f"zero new line\n{CODE}DELTA FOUR four\n")
        self.on("refresh")
        self.assertEqual(self.preview()["new"]["comments"], 0)

        self.fail_test("It broke again")
        self.answer(do="overall", text="Another note")
        self.assertEqual(held(self.preview()["new"]), (0, 1, True))

    def test_a_send_that_failed_leaves_nothing_and_one_of_unknown_outcome_marks_nothing_as_sent(
        self,
    ):
        self.comment("c1", [1, 2], "First")
        key = self.preview()["new"]["key"]
        self.start(A, "new", key)
        self.assertEqual(self.sends()[0]["outcome"], "sending")
        self.assertEqual(self.preview()["new"]["comments"], 1)
        self.finish(A, "failed")
        self.assertEqual(self.sends(), [])
        self.assertEqual(contents(self.store)["sends"], [])
        self.refused("has no send", self.store, ["feedback", self.review_id, "--send", A])

        to = {"kind": "terminal", "terminal": "t", "started": True}
        for send, outcome in ((A, "unknown"), (B, "unconfirmed")):
            self.start(send, "new", key)
            self.finish(send, outcome, to=to)
            self.assertEqual(self.preview()["new"]["comments"], 1, outcome)
        self.assertEqual(self.sends()[0]["to"], to)
        # The agent may have it: its text stays readable.
        self.assertIn("First", self.on("feedback", "--send", A))

    def test_a_send_of_another_preview_stores_nothing(self):
        self.assertEqual(self.start(A, "all", ""), "changed\n")
        self.comment("c1", [1, 2], "First")
        key = self.preview()["new"]["key"]
        self.answer(do="comment-edit", id="c1", text="Edited")
        self.assertEqual(self.start(A, "new", key), "changed\n")
        self.assertEqual(self.sends(), [])
        self.assertEqual(contents(self.store)["sends"], [])

    def test_malformed_steps_and_sends_are_refused_and_name_what_is_wrong(self):
        self.comment("c1", [1, 2], "First")
        key = self.preview()["new"]["key"]
        to = {"kind": "chat", "chat": "x"}
        start = {"do": "start", "send": A, "scope": "new", "key": key, "to": to}
        for said, step in (
            ('"do" is one of: start, finish', {"do": "go"}),
            ('"send" must be a send id', {**start, "send": "../x"}),
            ('"scope" must be', {**start, "scope": "some"}),
            ('"kind" is "chat" or "terminal"', {**start, "to": {"kind": "mail"}}),
            ('"other" in "to"', {**start, "to": {**to, "other": "x"}}),
            ('unknown field "extra"', {**start, "extra": 1}),
            ('"outcome" must be one of', {"do": "finish", "send": A, "outcome": "lost"}),
            ("has no send s-aaaaaaaa", {"do": "finish", "send": A, "outcome": "delivered"}),
        ):
            self.refused(said, self.store, ["send", self.review_id], step)
        self.start(A, "new", key)
        self.refused("was sent already", self.store, ["send", self.review_id], start)
        self.refused(
            "must be a send id", self.store, ["feedback", self.review_id, "--send", "../../x"]
        )
        rewrite(self.store, "feedback", self.review_id, {"format": 1, "sends": [{}]})
        self.refused("send number 1 is malformed", self.store, ["feedback", self.review_id])

    def test_save_records_the_orca_session_it_runs_in_and_an_update_outside_one_keeps_it(self):
        source = self.data(self.store, ["show", self.review_id, "--source"])
        self.assertNotIn("session", self.show(self.store, self.review_id))

        def update(**env):
            args = ["save", "-", "--update", self.review_id]
            self.ok(self.store, args, source, self.repo.dir, env)
            return self.show(self.store, self.review_id)["session"]

        chat = {"kind": "chat", "chat": "session-1"}
        self.assertEqual(update(ORCA_AGENT_SESSION_ID="session-1"), chat)
        self.assertEqual(update(), chat)
        self.repo.write("a.py", "alpha one\nBETA TWO two\nother\n")
        self.on("refresh")
        self.assertEqual(self.show(self.store, self.review_id)["session"], chat)
        self.assertNotIn("session", self.data(self.store, ["show", self.review_id, "--source"]))
        terminal = {"ORCA_TERMINAL_HANDLE": "term-1", "ORCA_PANE_KEY": "pane"}
        got = update(**terminal, ORCA_WORKSPACE_ID="w1", ORCA_AGENT_SESSION_ID="x")
        expected = {"kind": "terminal", "terminal": "term-1", "pane": "pane", "worktree": "w1"}
        self.assertEqual(got, expected)
