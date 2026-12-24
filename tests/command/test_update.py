"""An update of a review that Flow Review asks an agent for: its request, what the guide and `todo` tell the
agent, and what the save with it leaves as it was."""

import json
import re
from unittest import mock

from cli.main import main
from store import refresh
from tests.support.case import Repo, cli, contents, numbered, ref, review_of, rewrite, text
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


def in_no_flow(out):
    """What a command says of the lines in no flow: the files it lists, with their ranges, and the number
    of the others."""
    listed = re.search(r"in no flow \(each .*\):\n((?:  .*\n)*)", out)
    others = re.search(r"^(\d+) other changed lines? in no flow", out, re.M)
    files = dict(line.strip().split(": ") for line in listed[1].splitlines()) if listed else {}
    return files, int(others[1]) if others else 0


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
        self.assertRegex(out, r"in no flow .*:\n  a\.py: 2, old 6, 6\n  new\.py: 1-2\n\n")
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
        self.assertRegex(out, r"in no flow .*:\n  a\.py: 8\n\n2 other changed lines in no flow")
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
        self.assertIn(f"save <file> --update {self.review_id} --part --request {ID}\n", guide)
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

    def test_the_guide_of_an_update_holds_only_its_parts_and_names_no_other(self):
        self.start()
        for frontend in ("orca", "html"):
            whole = self.ok(self.store, ["guide", "--for", frontend])
            out = self.ok(self.store, ["guide", "--for", frontend, "--request", ID])
            asked, heading, rest = out.partition("## Update a review\n")
            alone = self.ok(self.store, ["guide", "--for", frontend, "--update"])
            self.assertEqual(alone, heading + rest)
            self.assertIn("What Flow Review asks for", asked)
            titles = re.findall(r"^##+ (.*)$", whole, re.M)
            self.assertEqual(re.findall(r"^##+ (.*)$", rest, re.M), ["The text", "The format"])
            for title in {*titles} - {"Update a review", "The text", "The format"}:
                self.assertNotIn(title, out)
            self.assertNotIn("new review", rest)
            for part in re.split(r"^##+ ", rest, flags=re.M):
                self.assertIn(part.strip(), whole)
            self.assertLess(len(out), len(whole))


class LeftOut(Reviewed):
    """Which lines in no flow `todo` and `save --update` list, and which they count."""

    def setUp(self):
        super().setUp()
        self.lines = numbered(40)
        repo = Repo().write("a.txt", text(*self.lines)).write("b.txt", text(*self.lines))
        repo.commit()
        self.edit(4, "left out")
        self.edit(5, "left out too")
        self.edit(30, "in the flow")
        self.review(repo.write("a.txt", text(*self.lines)), [ref("a.txt", 30)])

    def edit(self, number, *lines):
        self.lines[number - 1 : number] = lines

    def both(self):
        """What `todo` says, which the save after it has to say as well."""
        self.repo.write("a.txt", text(*self.lines))
        self.refresh()
        found = in_no_flow(self.ok(self.store, ["todo", self.review_id]))
        given = {"flows": self.now()["flows"]}
        saved = self.ok(self.store, ["save", "-", "--update", self.review_id], given)
        self.assertEqual(in_no_flow(saved), found)
        return found

    def test_the_first_save_lists_every_line_and_todo_lists_them_all_when_asked(self):
        whole = {"a.txt": "old 4-5, 4-5"}
        save = ["save", "-", "--repo", self.repo.dir]
        out = self.ok(self.store, save, review_of([ref("a.txt", 30)]))
        self.assertEqual(in_no_flow(out), (whole, 0))
        todo = ["todo", self.review_id]
        out = self.ok(self.store, todo)
        self.assertIn("nothing to update", out)
        self.assertEqual(in_no_flow(out), ({}, 0))
        self.assertEqual(in_no_flow(self.ok(self.store, [*todo, "--all"])), (whole, 0))
        self.update(review_of([ref("a.txt", 1, 40)]))
        self.assertIn("no changed line is in no flow", self.ok(self.store, [*todo, "--all"]))

    def test_lines_left_out_are_counted_and_a_range_is_cut_to_what_is_new(self):
        self.edit(5, "left out too", "new")
        self.edit(20, "edited")
        self.assertEqual(self.both(), ({"a.txt": "6, old 19, 20"}, 4))
        # The next save has nothing new to say.
        out = self.ok(self.store, ["save", "-", "--update", self.review_id, "--part"], {})
        self.assertEqual(in_no_flow(out), ({}, 7))
        self.assertIn(f"todo {self.review_id} --all`", out)

    def test_a_line_edited_again_is_listed_and_the_line_it_replaced_is_not(self):
        self.edit(4, "other")
        self.assertEqual(self.both(), ({"a.txt": "4"}, 3))

    def test_a_deleted_line_is_listed_by_its_old_number(self):
        del self.lines[19:21]
        self.assertEqual(self.both(), ({"a.txt": "old 20-21"}, 4))

    def test_lines_that_only_moved_are_not_new(self):
        self.edit(1, "top", "line 1")
        self.assertEqual(self.both(), ({"a.txt": "1"}, 4))

    def test_a_file_new_to_the_change_is_listed_whole(self):
        self.repo.write("b.txt", text(*numbered(39))).write("c.txt", "one\ntwo\n")
        self.assertEqual(self.both(), ({"b.txt": "old 40", "c.txt": "1-2"}, 4))

    def test_a_renamed_file_is_compared_with_what_it_was(self):
        self.edit(20, "edited")
        self.repo.remove("a.txt").write("moved.txt", text(*self.lines))
        self.refresh()
        out = self.ok(self.store, ["todo", self.review_id])
        self.assertEqual(in_no_flow(out), ({"moved.txt": "old 20, 20"}, 4))

    def test_lines_between_edits_are_known_also_in_a_large_file_that_repeats_them(self):
        """Where the search passes over lines that are there often."""
        block = ["{", "}", ""]
        lines = [line for n in range(500) for line in (f"head {n}", *block)]
        self.repo.write("large.txt", text(*lines))
        self.update({"flows": self.now()["flows"]})
        for n in (100, 101, 102, 300):
            lines[4 * n] = f"edited {n}"
        self.repo.write("large.txt", text(*lines))
        found, others = self.both()
        self.assertEqual(found, {"large.txt": "401, 405, 409, 1201"})
        self.assertEqual(others, 4 + 2000 - 4)

    def test_a_line_that_an_update_takes_out_of_its_flow_is_counted(self):
        out = self.ok(
            self.store, ["save", "-", "--update", self.review_id], review_of([ref("b.txt", 1)])
        )
        self.assertEqual(in_no_flow(out), ({}, 6))


class Part(Reviewed):
    """`save --update --part`."""

    def setUp(self):
        super().setUp()
        g = {"id": "g", "name": "G", "why": "Why  g.", "steps": [{"id": "t", "label": "T"}]}
        g["steps"][0]["refs"] = [G]
        first = steps(F, G)
        flows = [*first["flows"], g]
        needs = [
            {"id": "A", "title": "Need", "status": "partial", "flows": ["g"]},
            {"id": "B", "title": "Other", "status": "later"},
        ]
        overview = {"source": "story", "built": ["One"], "requirements": needs}
        tests = [{"id": "t1", "title": "Test", "flow": "f"}, {"id": "t2", "title": "Two"}]
        given = {"title": "Whole", "summary": "Sum", "overview": overview}
        self.review(python(), {**given, "flows": flows, "tests": tests})

    def source(self, *more):
        return self.data(self.store, ["show", self.review_id, "--source", *more])

    def part(self, given):
        args = ["save", "-", "--update", self.review_id, "--part"]
        return self.ok(self.store, args, given)

    def test_what_the_file_holds_is_replaced_or_added_and_the_rest_stays_as_it_is(self):
        was = self.source()
        flow = self.source("--flow", "g")["flows"][0]
        flow["name"] = "Changed"
        new = {**flow, "id": "h"}
        need = {"id": "A", "title": "Need", "status": "covered", "flows": ["g", "h"]}
        test = {"id": "t3", "title": "Three", "flow": "h", "covers": ["A"]}
        overview = {"requirements": [need], "built": ["Two"]}
        self.part({"summary": "New", "overview": overview, "flows": [flow, new], "tests": [test]})
        now = self.source()
        self.assertEqual((now["title"], now["summary"]), ("Whole", "New"))
        self.assertEqual(now["flows"], [was["flows"][0], flow, new])
        self.assertEqual(now["tests"][:2], was["tests"])
        self.assertEqual([t["id"] for t in now["tests"]], ["t1", "t2", "t3"])
        about, before = now["overview"], was["overview"]
        self.assertEqual((about["source"], about["built"]), ("story", ["Two"]))
        self.assertEqual(about["requirements"][0]["status"], "covered")
        self.assertEqual(about["requirements"][1], before["requirements"][1])

    def test_an_empty_part_says_that_the_review_fits_the_code_whose_lines_moved(self):
        was = self.source()
        self.repo.write("a.py", f"import os\n{two('x = 3')}")
        self.refresh()
        self.assertNotIn("nothing to update", self.ok(self.store, ["todo", self.review_id]))
        # The code moves once more after the refresh.
        self.repo.write("a.py", f"import os\nimport sys\n{two('x = 3')}")
        self.part({})
        now = self.now()
        self.assertEqual(now["written"], now["diff"])
        self.assertIn("nothing to update", self.ok(self.store, ["todo", self.review_id]))
        [moved] = now["flows"][0]["steps"][0]["refs"]
        self.assertEqual(moved["lines"], [4, 4])
        moved["lines"] = [2, 2]
        self.assertEqual({k: now[k] for k in was}, was)

    def test_marks_comments_and_results_stay(self):
        self.mark("t")
        self.comment("other.py", "+changed")
        self.answer(do="test", test="t1", diff=self.now()["diff"], result="fail", note="No")
        before = self.feedback()
        self.part({"flows": [{**self.source("--flow", "g")["flows"][0], "why": "New."}]})
        self.assertEqual(self.feedback(), before)
        # The first step's code changes, and its flow is saved again.
        self.repo.write("a.py", two("x = 4"))
        self.refresh()
        flow = self.source("--flow", "f")["flows"][0]
        flow["steps"][0]["refs"] = [F]
        self.part({"flows": [flow]})
        after, diff = self.feedback(), self.now()["diff"]
        self.assertEqual(after["reviewed"]["f"]["t"]["diff"], diff)
        self.assertEqual((self.at("c0"), after["tests"]), ("other.py:1-1", before["tests"]))

    def test_a_part_that_does_not_fit_the_whole_is_refused_and_nothing_is_saved(self):
        flow = self.source("--flow", "g")["flows"][0]
        self.repo.write("a.py", two("x = 4"))
        self.refresh()
        fixed = {**self.source("--flow", "f")["flows"][0]}
        fixed["steps"] = [{**fixed["steps"][0], "refs": [F]}, fixed["steps"][1]]
        before = contents(self.store)
        args = ["save", "-", "--update", self.review_id, "--part"]
        for given, said in (
            ({}, "1 problem:\n  flow f, step s: a ref to a.py is outdated"),
            ({"flows": [flow]}, "flow f, step s: a ref to a.py is outdated"),
            ({"flows": [fixed, flow, flow]}, "flow g: this id is used twice"),
            ({"flows": [{**fixed, "edges": [["s", "z"]]}]}, 'unknown step "z"'),
            ({"flows": [fixed], "tests": [{"id": "t2", "title": "T", "flow": "z"}]}, "test t2"),
            ({"flows": [{**fixed, "steps": []}]}, "at least one"),
            ({"flows": [fixed, {"name": "No id"}]}, '"id" is missing'),
            ({"flows": [fixed, 3]}, "must be an object"),
            ({"flows": 3}, '"flows" must be a list'),
            ({"flows": [fixed], "overview": []}, "overview: must be an object"),
            ({"flows": [fixed], "other": 1}, 'unknown field "other"'),
            ([], "review: must be an object"),
        ):
            with self.subTest(said):
                self.refused(said, self.store, args, given)
        self.assertEqual(contents(self.store), before)
        self.assertEqual(cli(self.store, ["save", "-", "--part"], {}).code, 2)

    def test_a_review_that_changes_while_a_part_is_saved_keeps_both_changes(self):
        real, done = refresh.joined, []
        g = {**self.source("--flow", "g")["flows"][0], "name": "Meanwhile"}
        f = {**self.source("--flow", "f")["flows"][0], "name": "Mine"}
        self.repo.write("new.txt", "new\n")

        def slow(*args):
            got = real(*args)
            if not done:
                done.append(1)
                path = f"{self.repo.dir}/.git/part.json"
                with open(path, "w", encoding="utf-8") as file:
                    json.dump({"flows": [g]}, file)
                main(["save", path, "--update", self.review_id, "--part"])
            return got

        with mock.patch.object(refresh, "joined", slow):
            out = self.part({"flows": [f]})
        names = [flow["name"] for flow in self.source()["flows"]]
        self.assertEqual(names, ["Mine", "Meanwhile"])
        # The other save knew the new file, so only its own answer lists it.
        first, second = out.split("updated review")[1:]
        self.assertEqual(in_no_flow(first)[0], {"new.txt": "1"})
        self.assertEqual(in_no_flow(second), ({}, 1))
