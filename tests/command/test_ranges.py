"""The marks on the ranges of a step: `flow-review answer` with "range-mark" and "range-unmark", what
`flow-review ranges` prints, how they go with the marks on steps, and where a refresh and an update take
them."""

from tests.support.case import Repo, cli, ref, review_of, rewrite, text
from tests.support.reviewed import Reviewed

LINES = [f"line {i} of the file" for i in range(1, 13)]
CODE = {2: "second changed", 6: "sixth changed", 10: "tenth changed"}


def file(changed):
    return text(*(changed.get(i, line) for i, line in enumerate(LINES, 1)))


def at(first, last=None, name="a.txt"):
    return ref(name, first, last)


def flows(steps):
    own = [{"id": name, "label": name, "refs": refs} for name, refs in steps.items()]
    return {"flows": [{"id": "f", "name": "F", "steps": own}]}


class Ranges(Reviewed):
    def ranged(self, **steps):
        """Lines 2, 6 and 10 of a.txt changed. Step `one` has the first two, `two` the second with more
        code around it, and `three` the last."""
        repo = Repo().write("a.txt", file({}))
        repo.commit()
        default = {"one": [at(2), at(6)], "two": [at(5, 7)], "three": [at(10)]}
        self.review(repo.write("a.txt", file(CODE)), flows(steps or default))

    def steps(self):
        return self.ranges()["flows"][0]["steps"]

    def of(self, step):
        return next(s for s in self.steps() if s["id"] == step)["ranges"]

    def change(self, what, step, n=0):
        found = self.of(step)[n]
        diff = self.now()["diff"]
        self.answer(do=f"range-{what}", diff=diff, file=found["file"], rows=found["rows"])

    def state(self):
        """Each step with its ranges' marks, and + when it counts as reviewed by them."""
        return " ".join(
            s["id"]
            + ("+" if s["reviewed"] else "-")
            + "".join("x" if r["reviewed"] else "." for r in s["ranges"])
            for s in self.steps()
        )

    def marked(self):
        """The steps with a mark of their own on the present diff."""
        now = self.now()
        steps = now["feedback"]["reviewed"].get("f", {})
        return sorted(s for s, m in steps.items() if m["diff"] == now["diff"])

    def unmarked(self):
        feedback = self.feedback()
        self.assertNotIn("ranges", feedback)
        self.assertEqual(feedback["reviewed"], {})

    def test_a_range_is_marked_and_unmarked_and_shared_by_the_steps_that_show_the_same_change(self):
        self.ranged()
        self.assertEqual(self.state(), "one-.. two-. three-.")
        first, second = self.of("one")
        found = (first["file"], first["lines"], second["lines"])
        self.assertEqual(found, ("a.txt", [2, 2], [6, 6]))
        # The wider range of `two` has other rows and the same core.
        [wide] = self.of("two")
        self.assertEqual((wide["lines"], wide["core"]), ([5, 7], second["core"]))
        self.assertNotEqual(wide["rows"], second["rows"])

        self.change("mark", "two")
        self.assertEqual(self.state(), "one-.x two+x three-.")
        self.assertEqual(self.marked(), ["two"])
        # The last range of a step marks the step.
        self.change("mark", "one")
        self.assertEqual(self.state(), "one+xx two+x three-.")
        self.assertEqual(self.marked(), ["one", "two"])
        diff = self.now()["diff"]
        again = self.answer(do="range-mark", diff=diff, file="a.txt", rows=first["rows"])
        self.assertEqual(again, "nothing to change\n")

        # Taken from one step, it is taken from each that has it.
        self.change("unmark", "one", 1)
        self.assertEqual(self.state(), "one-x. two-. three-.")
        self.assertEqual(self.marked(), [])
        self.change("unmark", "one", 0)
        self.unmarked()

    def test_several_ranges_are_marked_in_one_change_or_none_is(self):
        self.ranged()
        diff = self.now()["diff"]
        first, second = ({k: r[k] for k in ("file", "rows")} for r in self.of("one"))
        last = {"file": "a.txt", "rows": self.of("three")[0]["core"]}
        nowhere = {"file": "a.txt", "rows": [0, 0]}
        for what in ("mark", "unmark"):
            bad = nowhere if what == "mark" else {**nowhere, "rows": [0, 999]}
            for said, ranges in (
                ("no step has a range|must be", [first, bad]),
                ("one or more", []),
                ("one or more", "a.txt"),
                ("an object with", [{**first, "at": "now"}]),
            ):
                before = self.feedback()
                asked = {"do": f"range-{what}", "diff": diff, "ranges": ranges}
                self.refused(said, self.store, ["answer", self.review_id], asked)
                self.assertEqual(self.feedback(), before)
            both = {"do": f"range-{what}", "diff": diff, "ranges": [first], **second}
            self.refused(
                'takes "file" and "rows", or "ranges"',
                self.store,
                ["answer", self.review_id],
                both,
            )
            self.answer(do=f"range-{what}", diff=diff, ranges=[first, second, last])
            if what == "mark":
                self.assertEqual(self.state(), "one+xx two+x three+x")
                # Each step whose ranges are all marked has a mark of its own.
                self.assertEqual(self.marked(), ["one", "three", "two"])
        self.unmarked()

    def test_several_ranges_marked_on_an_earlier_diff_go_each_where_its_code_is(self):
        self.ranged()
        diff, ranges = self.now()["diff"], []
        for r in self.of("one"):
            ranges.append({"file": r["file"], "rows": r["rows"]})
        self.repo.write("a.txt", f"top\n{file({**CODE, 6: 'sixth again'})}")
        self.refresh()
        self.answer(do="range-mark", diff=diff, ranges=ranges)
        on = {m["diff"] for m in self.feedback()["ranges"]}
        self.assertEqual(on, {self.now()["diff"], diff})
        self.answer(do="range-unmark", diff=diff, ranges=ranges)
        self.assertNotIn("ranges", self.feedback())

    def test_the_feedback_a_page_reads_has_the_ranges_of_each_step(self):
        self.ranged(one=[at(2), at(6)], none=[])
        self.change("mark", "one")
        read = self.data(self.store, ["show", self.review_id, "--feedback"])
        steps = read.pop("steps")
        self.assertEqual(read, self.feedback())
        ranges = self.ranges()
        self.assertEqual(steps, {k: ranges[k] for k in ("diff", "flows")})
        [one, none] = steps["flows"][0]["steps"]
        self.assertEqual((one["alone"], none["alone"]), (False, True))
        # A step with code that is gone goes by its own mark.
        self.repo.write("a.txt", file({**CODE, 6: "sixth again"}))
        self.refresh()
        self.assertTrue(self.steps()[0]["alone"])

    def test_marking_a_step_marks_its_ranges_and_changes_no_other_step(self):
        self.ranged()
        self.mark("one")
        self.assertEqual(self.marked(), ["one"])
        # `two` has no range left, for a page that counts by ranges.
        self.assertEqual(self.state(), "one+xx two+x three-.")
        self.mark("two")
        # `two` is still marked, so the range it shares stays.
        self.answer(do="unmark", flow="f", step="one")
        self.assertEqual(self.marked(), ["two"])
        self.assertEqual(self.state(), "one-.x two+x three-.")
        self.answer(do="unmark", flow="f", step="two")
        self.unmarked()

    def test_a_step_with_no_range_or_with_an_outdated_one_counts_by_its_own_mark(self):
        self.ranged(none=[], both=[at(2), at(6)])
        self.assertEqual(self.state(), "none- both-..")
        self.mark("none")
        self.assertEqual(self.state(), "none+ both-..")
        self.repo.write("a.txt", file({**CODE, 6: "sixth again"}))
        self.refresh()
        self.assertEqual(self.state(), "none+ both-.")
        self.change("mark", "both")
        self.assertEqual(self.state(), "none+ both-x")
        self.assertEqual(self.marked(), ["none"])

    def test_a_mark_follows_its_code_and_one_whose_code_changed_does_not_count(self):
        # An update has the agent's references for the new code; a refresh leaves the old one out.
        for how, states in (
            ("refresh", ["one-x two- three+x", "one+xx two+x three+x"]),
            ("update", ["one-x. two-. three+x", "one+xx two+x three+x"]),
        ):
            self.ranged()
            first = self.now()["diff"]
            for step, n in (("one", 0), ("one", 1), ("three", 0)):
                self.change("mark", step, n)
            self.assertEqual(self.state(), "one+xx two+x three+x")

            def bring(sixth, how=how):
                """A line above, and this line 6."""
                self.repo.write("a.txt", f"a new first line\n{file({**CODE, 6: sixth})}")
                now = {"one": [at(3), at(7)], "two": [at(6, 8)], "three": [at(11)]}
                self.refresh() if how == "refresh" else self.update(flows(now))

            bring("sixth again")
            self.assertEqual(self.state(), states[0], how)
            self.assertEqual(self.of("one")[0]["lines"], [3, 3])
            self.assertEqual(self.marked(), ["three"])
            [m] = self.ranges()["earlier"]
            earlier = (m["diff"], m["file"], m["side"], m["lines"])
            self.assertEqual(earlier, (first, "a.txt", "new", [6, 6]))
            self.assertIn(first, self.diffs())
            # Undone, the code is the one that was reviewed.
            bring(CODE[6])
            self.assertEqual(self.state(), states[1], how)
            self.assertEqual(self.ranges()["earlier"], [])

    def test_new_lines_inside_or_at_the_edge_of_a_range_take_its_mark(self):
        code = {2: "second changed", 3: "third changed"}
        for lines in (
            [LINES[0], code[2], "third", "and one more", *LINES[3:]],
            # Deleted right below: the range now takes the deleted line too.
            [LINES[0], code[2], code[3], *LINES[4:]],
        ):
            repo = Repo().write("b.txt", file({}))
            repo.commit()
            self.review(repo.write("b.txt", file(code)), [at(2, 3, "b.txt")])
            diff, [found] = self.now()["diff"], self.of("s")
            self.answer(do="range-mark", diff=diff, file="b.txt", rows=found["rows"])
            self.assertTrue(self.steps()[0]["reviewed"])
            repo.write("b.txt", text(*lines))
            self.refresh()
            self.assertFalse(self.steps()[0]["reviewed"], lines)

    def test_the_ranges_of_a_step_keep_their_marks_when_its_lines_are_no_changes_any_more(self):
        repo = Repo().write("a.txt", file({})).write("b.txt", "b\n")
        repo.commit()
        added = file({6: f"one line more\n{LINES[5]}"})
        repo.switch("work", new=True)
        repo.write("a.txt", added).write("b.txt", "mine\n").commit()
        self.review(repo, [at(5, 7)], "--base", "main")
        self.mark()
        repo.switch("main").write("a.txt", added).commit()
        repo.switch("work").commit("main")
        self.refresh()
        [step] = self.steps()
        self.assertEqual((step["reviewed"], step["ranges"][0]["lines"]), (True, [5, 7]))
        self.assertEqual(self.marked(), ["s"])

    def test_a_range_that_an_update_adds_to_a_marked_step_is_not_reviewed(self):
        self.ranged(one=[at(2)])
        self.mark("one")
        self.update(flows({"one": [at(2), at(6)]}))
        self.assertEqual(self.state(), "one-x.")
        self.repo.write("a.txt", f"top\n{file(CODE)}")
        self.refresh()
        self.assertEqual(self.state(), "one-x.")
        # The mark on the step itself stays.
        self.assertEqual(self.marked(), ["one"])

    def test_a_mark_made_on_an_earlier_diff_goes_where_its_code_is_or_stays_on_that_diff(self):
        self.ranged()
        diff = self.now()["diff"]
        first, second = (r["rows"] for r in self.of("one"))
        self.repo.write("a.txt", f"top\n{file({**CODE, 6: 'sixth again'})}")
        self.refresh()
        for rows in (first, second):
            self.answer(do="range-mark", diff=diff, file="a.txt", rows=rows)
        on = [m["diff"] for m in self.feedback()["ranges"]]
        self.assertEqual(on, [self.now()["diff"], diff])
        for rows in (second, first):
            self.answer(do="range-unmark", diff=diff, file="a.txt", rows=rows)
        self.assertNotIn("ranges", self.feedback())

    def test_marks_on_earlier_code_go_once_all_ranges_of_the_file_are_marked_on_the_present_one(
        self,
    ):
        both = {"one": [at(2), at(6)]}
        self.ranged(**both)
        self.mark("one")
        self.repo.write("a.txt", file({**CODE, 2: "second again"}))
        self.update(flows(both))
        self.assertEqual(len(self.feedback()["ranges"]), 2)
        self.assertEqual(len(self.ranges()["earlier"]), 1)
        self.change("mark", "one", 0)
        self.assertEqual(self.state(), "one+xx")
        self.assertEqual(self.ranges()["earlier"], [])

    def test_a_mark_that_lost_its_step_brings_no_file_into_the_diff(self):
        repo = Repo().write("a.txt", file({})).write("same.txt", file({}))
        repo.commit()
        same = [at(3, 4, "same.txt")]
        self.review(repo.write("a.txt", file({2: "x"})), same)
        self.mark()
        self.update(review_of([at(2)]))
        self.assertEqual([f["path"] for f in self.now()["files"]], ["a.txt"])
        self.assertEqual(len(self.feedback()["ranges"]), 1)
        self.update(review_of(same))
        self.assertTrue(self.steps()[0]["reviewed"])

    def test_rows_that_are_no_range_of_a_step_are_refused_and_malformed_marks_are_named(self):
        self.ranged()
        diff, count = self.now()["diff"], len(self.rows("a.txt"))
        for said, change in (
            (r"no step has a range at rows \[0, 0\] of a\.txt", {}),
            ('"rows" must be', {"rows": [0, count]}),
            (r"no file b\.txt", {"file": "b.txt"}),
            ("no such diff", {"diff": "0" * 16}),
            ('unknown field "step"', {"step": "one"}),
        ):
            before = self.feedback()
            asked = {"do": "range-mark", "diff": diff, "file": "a.txt", "rows": [0, 0], **change}
            self.refused(said, self.store, ["answer", self.review_id], asked)
            self.assertEqual(self.feedback(), before)
        bad = [{"diff": diff, "file": "a.txt", "rows": [1]}]
        rewrite(self.store, "feedback", self.review_id, {"format": 1, "ranges": bad})
        self.assertRegex(
            cli(self.store, ["ranges", self.review_id]).err, "range mark number 1 is malformed"
        )
