"""An update of a review that Flow Review asks an agent for: its request, what the guide and `todo` tell the
agent, and what the save with it leaves as it was."""

from tests.support.case import cli, contents, ref, review_of, rewrite, text
from tests.support.reviewed import Reviewed, python, two

ID = "r-0123456789abcdef"
LATER = "r-1111111111111111"
TO = {"kind": "chat", "chat": "c"}


def steps(first, second):
    """A review with a step in `f`, one in `g` and a test."""
    made = [
        {"id": "s", "label": "In f", "refs": [first]},
        {"id": "t", "label": "In g", "refs": [second]},
    ]
    flow = {"id": "f", "name": "Flow", "steps": made}
    return review_of([], flows=[flow], tests=[{"id": "t1", "title": "Test"}])


F, G = ref("a.py", 2), ref("other.py", 1)


class Update(Reviewed):
    def setUp(self):
        super().setUp()
        self.review(python(), steps(F, G))

    def start(self, name=ID, review_id=None, **more):
        asked = {"do": "start", "id": name, "update": review_id or self.review_id, "to": TO}
        return cli(self.store, ["request"], {**asked, **more})

    def step(self, **asked):
        self.ok(self.store, ["request"], {"id": ID, **asked})

    def waiting(self):
        return self.data(self.store, ["requests", "--repo", self.repo.dir, "--json"])

    def todo(self):
        return self.ok(self.store, ["todo", self.review_id])

    def change(self):
        """Edits the code of the first step, adds a file, and leaves the second step's as it is."""
        self.repo.write("a.py", two("x = 4", "y = 5")).write("new.py", "one\ntwo\n")
        self.refresh()

    def test_todo_lists_only_what_the_later_code_changed(self):
        self.assertIn("nothing to update", self.todo())
        self.change()
        out = self.todo()
        self.assertIn("flow f, step s: a.py 2\n", out)
        self.assertNotIn("step t", out)
        self.assertNotIn("other.py", out)
        self.assertRegex(out, r"in no flow:\n  a\.py (old )?2\n")
        self.assertRegex(out, r"\n  a\.py \[modified\] 2, 6\n")
        self.assertRegex(out, r"\n  new\.py \[added\] 1-2\n")
        self.repo.write("a.py", two("x = 3")).remove("new.py")
        self.refresh()
        self.assertIn("nothing to update", self.todo())

    def test_todo_names_the_steps_of_a_changed_file_the_lines_removed_and_a_file_that_left_the_change(
        self,
    ):
        self.repo.write("a.py", two("x = 3").replace("def g():\n", "")).write("other.py", "other\n")
        self.refresh()
        out = self.todo()
        self.assertIn("a.py [modified] lines removed after 4; steps f/s are there", out)
        self.assertRegex(out, r"\n  other\.py \[no longer in the change\]")

    def test_lines_left_out_when_the_review_was_written_are_no_work_in_a_file_that_did_not_change(
        self,
    ):
        self.repo.write("lock.txt", text("a", "b"))
        self.update(steps(F, G))
        self.assertIn("nothing to update", self.todo())
        self.repo.write("a.py", two("x = 3") + "z = 1\n")
        self.refresh()
        out = self.todo()
        self.assertRegex(
            out, r"in no flow:\n  a\.py 8\n  \(1 more in files that are as they were\)"
        )
        self.assertNotIn("lock.txt", out)

    def test_the_code_the_review_was_written_for_stays_through_refreshes_and_an_update_moves_it_on(
        self,
    ):
        first = self.now()["written"]
        for value in ("x = 4", "x = 5", "x = 6"):
            self.repo.write("a.py", two(value))
            self.refresh()
        now = self.now()
        self.assertEqual(now["written"], first)
        self.assertIn(first, self.diffs())
        self.update(steps(F, G))
        after = self.now()
        self.assertEqual(after["written"], after["diff"])
        self.assertIn("nothing to update", self.todo())

    def test_the_save_with_the_request_updates_the_review_and_keeps_the_reviewers_part(self):
        self.mark("t")
        self.comment("other.py", "+changed")
        self.answer(do="test", test="t1", diff=self.now()["diff"], result="fail", note="No")
        self.change()
        before = self.now()
        self.assertEqual(self.start().code, 0)
        [asked] = self.waiting()
        self.assertEqual(
            (asked["update"], asked["root"], asked["base"]),
            (self.review_id, self.repo.dir, "HEAD"),
        )
        guide = self.ok(self.store, ["guide", "--request", ID])
        self.assertIn(f"save <file> --update {self.review_id} --request {ID}\n", guide)
        self.assertIn("## Update a review", guide)
        self.assertEqual(self.data(self.store, ["state"])["updates"], [])
        self.update(steps(F, G), "--request", ID)
        self.assertEqual(self.waiting(), [])
        done = [{"id": ID, "review": self.review_id}]
        self.assertEqual(self.data(self.store, ["state"])["updates"], done)
        after = self.now()
        self.assertEqual(after["id"], before["id"])
        self.assertEqual(after["flows"][0]["steps"][1], before["flows"][0]["steps"][1])
        for part in ("comments", "tests", "reviewed"):
            self.assertEqual(after["feedback"][part], before["feedback"][part])
        self.refused("has its review already", self.store, ["guide", "--request", ID])

    def test_feedback_that_is_malformed_stops_no_update_and_stays_as_it_is(self):
        later = '{"format": 2}'
        for body in ("{", "[]", later, {"format": 1, "comments": [{"id": "c"}]}):
            rewrite(self.store, "feedback", self.review_id, body)
            before = contents(self.store)
            self.repo.write("a.py", two(f"x = {len(str(body))}"))
            self.update({**steps(F, G), "title": f"With {body}"})
            after = contents(self.store)
            self.assertEqual(after["feedback"], before["feedback"])
            [review] = self.data(self.store, ["state"])["reviews"]
            self.assertNotEqual(review["version"], before["reviews"][0][3])
            self.refused("the feedback of review", self.store, ["feedback", self.review_id])

    def test_a_review_takes_one_update_at_a_time_and_another_after_one_that_ended(self):
        self.assertEqual(self.start().code, 0)
        self.assertRegex(self.start(LATER).err, "already updating")
        self.step(do="end")
        self.assertEqual(self.start(LATER).code, 0)
        self.assertEqual([r["id"] for r in self.waiting()], [LATER])

    def test_a_request_for_an_update_saves_nothing_else(self):
        self.start()
        save = ["save", "-", "--repo", self.repo.dir, "--request", ID]
        said = f"save it with --update {self.review_id}"
        self.refused(said, self.store, save, steps(F, G))
        other = self.save(self.store, self.repo.dir, steps(F, G))
        self.refused(said, self.store, [*save, "--update", other], steps(F, G))
        self.assertEqual(len(self.waiting()), 1)

    def test_a_wrong_update_is_refused(self):
        self.assertRegex(self.start(review_id="fr-9").err, "no review")
        self.assertRegex(self.start(root=self.repo.dir).err, "of its review")
        self.assertRegex(self.start(update=3).err, "must be the id")
        self.assertEqual(self.waiting(), [])

    def test_an_archived_review_comes_back_with_the_update_and_a_deleted_one_takes_it_along(self):
        self.start()
        self.ok(self.store, ["archive", self.review_id])
        self.assertEqual(len(self.waiting()), 1)
        out = self.ok(
            self.store,
            ["save", "-", "--update", self.review_id, "--request", ID],
            steps(F, G),
        )
        self.assertIn("is back in the list", out)
        self.start(LATER)
        self.ok(self.store, ["user-delete", self.review_id])
        self.assertEqual(self.waiting(), [])
        self.assertEqual(self.data(self.store, ["state"])["updates"], [])
        self.refused("no request", self.store, ["guide", "--request", LATER])
        args = ["save", "-", "--update", self.review_id, "--request", LATER]
        self.refused("no review", self.store, args, steps(F, G))
