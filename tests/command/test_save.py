"""`flow-review save`, `list` and `show`: what is checked, stored and kept."""

import json
import os
import re

from store import storage
from tests.support.case import (
    HOME,
    ROOT,
    Case,
    Repo,
    cli,
    contents,
    diffs_of,
    inside,
    ref,
    review_of,
    rewrite,
    temp,
    text,
)

THIRD = ref("a.txt", 3)
SPEC = review_of([THIRD])


def small():
    """A repository whose a.txt has lines 1 to 5, the third of them changed."""
    repo = Repo().write("a.txt", "1\n2\n3\n4\n5\n").write("same.txt", "x\ny\n")
    repo.commit()
    return repo.write("a.txt", "1\n2\nthree\n4\n5\n")


def demo():
    """The repository that example/make-demo.sh makes, read from the script."""
    with open(os.path.join(ROOT, "example", "make-demo.sh"), encoding="utf-8") as f:
        script = f.read()
    repo = Repo()
    for part in script.split("git add -A && git commit"):
        if repo.found()[0]:
            repo.commit()
        for path, body in re.findall(r"^cat > (\S+) <<'EOF'\n(.*?)^EOF$", part, re.S | re.M):
            repo.write(path, body)
    return repo


class Save(Case):
    def setUp(self):
        super().setUp()
        self.store = os.path.join(temp(), "store")

    def saved(self, repo, review=SPEC, *args):
        return self.save(self.store, repo.dir, review, *args)

    def shown(self, review_id):
        return self.show(self.store, review_id)

    def ids(self, *args):
        return [r["id"] for r in self.data(self.store, ["list", "--json", *args])]

    def test_the_demo_is_stored_with_its_coverage(self):
        repo = demo()
        with open(os.path.join(ROOT, "example", "flows.example.json"), encoding="utf-8") as f:
            raw = f.read()
        out = self.ok(self.store, ["save", "-", "--repo", repo.dir], raw)
        self.assertIn("changed lines in a flow: 93/93", out)
        self.assertNotIn("in no flow", out)
        # A folder of the repository stands for all of it.
        [listed] = self.data(self.store, ["list", "--json"], cwd=repo.path("app"))
        self.assertEqual(listed["inFlows"], 93)
        stored, example = self.shown(listed["id"]), json.loads(raw)
        self.assertEqual(stored["overview"]["built"], example["overview"]["built"])
        self.assertEqual(stored["flows"][0]["name"], example["flows"][0]["name"])
        self.assertEqual(stored["flows"][0]["emoji"], "💳")
        # An unchanged file a step points at is stored with its text.
        rows = self.rows_of(self.store, listed["id"], "app/orders/service.py")
        self.assertEqual(len(rows), 4)
        # The database is all there is.
        self.assertEqual(os.listdir(self.store), ["reviews.db"])

    def test_a_bad_reference_refuses_the_save_with_every_problem_and_its_flow_and_step_named(self):
        repo = small().write("bin", b"\0\1").write("old.txt", "o\n")

        def of(lines, **more):
            return {"file": "a.txt", "lines": lines, **more}

        cases = (
            (ref("gone.txt", 1), r"gone\.txt is neither in the diff nor in the base"),
            (of([4, 90]), r"a\.txt lines 4-90 are not there: .* ends at line 5"),
            (ref("old.txt", 1, side="old"), r"old\.txt has no lines on the old side"),
            (ref("bin", 1), "bin is binary"),
            (ref("../x", 1), r'"\.\./x" must be a plain path'),
            (ref("/etc/passwd", 1), "must be a plain path"),
            (ref("b/../../x", 1), "must be a plain path"),
            (of([3]), r'"lines" must be \[first, last\]'),
            (of(3), '"lines" must be'),
            (of([5, 2]), '"lines" must be'),
            (of([0, 2]), '"lines" must be'),
            (of([True, 2]), '"lines" must be'),
            (of([1, 2], side="left"), '"side" must be one of new, old'),
        )
        review = review_of([bad for bad, _ in cases])
        said = f"nothing was saved, {len(cases)} problems:"
        err = self.refused(said, self.store, ["save", "-", "--repo", repo.dir], review)
        for _, message in cases:
            self.assertRegex(err, message)
        self.assertEqual(err.count("flow f, step s"), len(cases))
        self.assertFalse(os.path.exists(self.store))

    def test_a_malformed_review_is_refused_by_name(self):
        repo = small()
        step = {"id": "s", "label": "Step", "refs": [THIRD]}
        flow = {"id": "f", "name": "Flow", "steps": [step]}
        test = {"id": "t", "title": "T"}
        bad = {"id": "A", "title": "T", "status": "no"}

        def flows(**more):
            return {"flows": [{**flow, **more}]}

        def steps(**more):
            return flows(steps=[{**step, **more}])

        for review, message in (
            ('{"flows": [', "is not valid JSON: .*line 1"),
            ("[]", "review: must be an object"),
            ("{}", 'review: "flows" must hold at least one'),
            ({"flows": "x"}, '"flows" must be a list'),
            ({"flows": [None]}, "flow number 1: must be an object"),
            ({"flows": [{"name": "F", "steps": [step]}]}, 'flow number 1: "id" is missing'),
            (flows(id="a/b"), 'flow a/b: "id" must be 1 to 64 letters'),
            ({"flows": [flow, flow]}, "flow f: this id is used twice"),
            (flows(steps=[step, step]), "flow f, step s: this id is used twice"),
            (flows(steps=[]), 'flow f: "steps" must hold at least one'),
            (steps(id=7), 'flow f, step number 1: "id" must'),
            (steps(kind=["x"]), '"kind" must be one of'),
            (steps(ref=[]), 'unknown field "ref"'),
            (steps(note=5), '"note" must be text'),
            (flows(name="\ud800"), '"name" must be text'),
            (flows(edges=[["s", "z"]]), 'flow f, edge .*: unknown step "z"'),
            (flows(edges=["s"]), 'edge "s" must be'),
            (review_of([], tests=[test, test]), "test t: .*twice"),
            (review_of([], tests=[{**test, "flow": "z"}]), 'test t: unknown flow "z"'),
            (
                review_of([], tests=[{**test, "covers": ["A"]}]),
                'test t: unknown requirement "A"',
            ),
            (
                review_of([], overview={"requirements": [bad]}),
                'requirement A: "status" must be one of',
            ),
        ):
            with self.subTest(message):
                self.refused(message, self.store, ["save", "-", "--repo", repo.dir], review)
        self.assertFalse(os.path.exists(self.store))

    def test_changed_lines_in_no_flow_are_reported_as_refs_and_do_not_refuse_the_save(self):
        repo = small().write("new.txt", "a\nb\n").write("empty.txt", "")
        review = review_of([ref("same.txt", 1)])
        out = self.ok(self.store, ["save", "-", "--repo", repo.dir], review)
        self.assertIn("changed lines in a flow: 0/4", out)
        self.assertRegex(out, r"in no flow.*\n {2}a\.txt old 3\n {2}a\.txt 3\n {2}new\.txt 1-2\n")
        self.assertRegex(out, r"no lines to reference:\n {2}empty\.txt \[added\]")
        [review_id] = self.ids("--all")
        left_out = self.shown(review_id)["coverage"]["leftOut"]
        expected = [ref("a.txt", 3, side="old"), ref("a.txt", 3, side="new")]
        self.assertEqual(left_out, [*expected, ref("new.txt", 1, 2, side="new")])
        # Those refs, given back, cover everything.
        self.saved(repo, review_of(left_out), "--update", review_id)
        self.assertEqual(self.shown(review_id)["coverage"]["inFlows"], 4)

    def test_every_range_changes_prints_covers_its_changes(self):
        lines = [str(n) for n in range(1, 41)]
        repo = Repo().write("a.txt", text(*lines))
        repo.commit()
        edited = [line for line in lines if line not in ("1", "10", "26", "40")]
        repo.write("a.txt", text(*edited[:11], "new", *edited[11:]))
        out = self.ok(self.store, ["changes", "--repo", repo.dir])
        refs = []
        for given in re.search(r"a\.txt \[.*?\] (.*)", out).group(1).split(", "):
            first, _, last = given.replace("old ", "").partition("-")
            side = {"side": "old"} if given.startswith("old") else {}
            refs.append(ref("a.txt", int(first), int(last or first), **side))
        self.assertGreater(len(refs), 2)
        covered = self.shown(self.saved(repo, review_of(refs)))["coverage"]
        self.assertEqual(covered, {"changed": 5, "inFlows": 5, "leftOut": []})

    def test_an_update_replaces_the_agents_part_and_keeps_the_reviewers(self):
        repo = small()
        tests = [{"id": "t1", "title": "Check it"}]
        review_id = self.saved(repo, review_of([THIRD], tests=tests))
        first = self.shown(review_id)
        comment = {"id": "c1", "diff": first["diff"], "file": "a.txt", "side": "new"}
        comment.update(lines=[3, 3], code=[["+", None, 3, "three"]], text="Why?")
        result = {"result": "fail", "note": "broke", "title": "Check it", "diff": first["diff"]}
        was = {
            "format": 1,
            "overall": "Nearly there",
            "comments": [comment],
            "tests": {"t1": result},
            "reviewed": {"f": {"s": {"diff": first["diff"]}}},
        }
        rewrite(self.store, "feedback", review_id, was)

        repo.write("a.txt", "0\n1\n2\nthree\n4\n5\n")
        step = {"id": "x", "label": "X", "refs": [THIRD]}
        dropped = {"title": "Second", "flows": [{"id": "g", "name": "G", "steps": [step]}]}
        self.assertEqual(self.saved(repo, dropped, "--update", review_id), review_id)
        second = self.shown(review_id)
        # The comment follows its line; the test's result and the step the review dropped stay.
        comment.update(diff=second["diff"], lines=[4, 4], code=[["+", None, 4, "three"]])
        self.assertEqual(second["feedback"], {"overallUpdated": "", "sends": [], **was})
        self.assertEqual((second["title"], second["created"]), ("Second", first["created"]))
        self.assertGreater(second["updated"], first["updated"])
        self.assertNotEqual(second["diff"], first["diff"])
        both = sorted([first["diff"], second["diff"]])
        self.assertEqual(diffs_of(self.store, review_id), both)
        self.assertEqual(len(contents(self.store)["reviews"]), 1)

    def test_a_diff_that_nothing_names_goes_and_the_one_before_the_update_stays(self):
        repo = small()
        review_id = self.saved(repo)
        first, nine = self.shown(review_id)["diff"], review_of([ref("a.txt", 1)])
        self.saved(repo.write("a.txt", "9\n"), nine, "--update", review_id)
        ninth = self.shown(review_id)["diff"]
        # What is being written may be on the diff before the update.
        self.saved(repo.write("a.txt", "8\n"), nine, "--update", review_id)
        self.assertIn(ninth, diffs_of(self.store, review_id))
        self.saved(repo.write("a.txt", "7\n"), nine, "--update", review_id)
        self.assertNotIn(ninth, diffs_of(self.store, review_id))
        # The same code is the same diff.
        self.saved(repo.write("a.txt", "1\n2\nthree\n4\n5\n"), SPEC, "--update", review_id)
        self.assertEqual(self.shown(review_id)["diff"], first)

    def test_a_refused_update_leaves_the_review_as_it_was(self):
        review_id = self.saved(small())
        before = contents(self.store)
        args = ["save", "-", "--update", review_id]
        self.refused("lines 80-90", self.store, args, review_of([ref("a.txt", 80, 90)]))
        self.assertEqual(contents(self.store), before)

    def test_an_update_names_its_review_and_keeps_to_its_repository_and_base(self):
        repo = small()
        repo.commit()
        review_id = self.saved(repo, SPEC, "--base", "HEAD~1")
        self.ok(self.store, ["save", "-", "--update", review_id], SPEC, temp())
        self.assertEqual(self.shown(review_id)["base"]["ref"], "HEAD~1")
        # The same title without --update is another review.
        self.assertNotEqual(self.saved(repo, SPEC, "--base", "HEAD~1"), review_id)
        args = ["save", "-", "--update", review_id, "--repo", small().dir]
        self.refused("is of .*, not of", self.store, args, SPEC)
        for name in ("fr-404", "fr-0", "fr-01", "../reviews", ""):
            self.refused('no review "', self.store, ["save", "-", "--update", name], SPEC)

    def test_reviews_of_one_moment_are_listed_last_saved_first(self):
        repo = small()
        self.patch(storage, "now", lambda: "2026-01-01T00:00:00.000Z")
        saved = [self.saved(repo) for _ in range(11)]
        self.assertEqual(saved[-2:], ["fr-10", "fr-11"])
        self.assertEqual(self.ids("--repo", repo.dir), saved[::-1])

    def test_list_answers_the_reviews_of_one_repository_last_updated_first(self):
        a, b = small(), small()
        self.assertEqual(self.ids("--repo", a.dir), [])
        self.assertFalse(os.path.exists(self.store), "reading makes no store")
        # The times a review is ordered by count milliseconds.
        ticks = (f"2026-01-01T00:00:00.{n:03d}Z" for n in range(100))
        self.patch(storage, "now", lambda: next(ticks))
        one, two, three = self.saved(a), self.saved(a), self.saved(b)
        self.assertEqual(self.ids("--repo", a.dir), [two, one])
        self.saved(a, SPEC, "--update", one)
        self.assertEqual(self.ids("--repo", a.dir), [one, two])
        self.assertEqual(self.ids("--all"), [one, three, two])
        self.assertEqual(self.ids("--repo", "/no/such/folder"), [])
        out = self.ok(self.store, ["list", "--repo", a.dir])
        self.assertIn("A change  (0 comments, 0 failed tests)", out)

        # One unreadable review is named, and the others are still listed.
        rewrite(self.store, "reviews", one, "{")
        done = cli(self.store, ["list", "--json", "--all"])
        self.assertEqual((done.code, len(json.loads(done.out))), (0, 2))
        self.assertRegex(done.err, f"cannot read .*{one}")

    def test_with_no_place_named_the_store_is_in_the_users_home(self):
        folder = os.path.join(HOME, ".local", "share", "flow-review")
        self.assertFalse(os.path.exists(folder))
        self.save("", small().dir, SPEC)
        self.assertEqual(os.listdir(folder), ["reviews.db"])

    def test_a_relative_flow_review_home_and_a_later_format_are_refused(self):
        self.refused("must be an absolute path", "relative", ["list"])
        repo = small()
        review_id = self.saved(repo)
        before = contents(self.store)
        with inside(self.store):
            storage.connect().execute("PRAGMA user_version = 3")
        for args, given in (
            (["show", review_id], ""),
            (["list", "--all"], ""),
            (["state"], ""),
            (["requests", "--repo", repo.dir], ""),
            (["save", "-", "--repo", repo.dir], SPEC),
            (["save", "-", "--update", review_id], SPEC),
            (["answer", review_id], {"do": "overall", "text": "x"}),
            (["user-delete", review_id], ""),
        ):
            said = r"later format \(3\); update the plugin\n$"
            self.refused(said, self.store, args, given)
        with inside(self.store):
            db = storage.sqlite3.connect(storage.database())
            db.execute("PRAGMA user_version = 2")
            db.close()
        self.assertEqual(contents(self.store), before)

    def test_a_file_that_is_no_database_is_named(self):
        os.mkdir(self.store)
        with open(os.path.join(self.store, "reviews.db"), "w", encoding="utf-8") as f:
            f.write("not a database, but long enough to be read as one")
        said = r"^flow-review: cannot use \S+reviews\.db: .*not a database"
        self.refused(said, self.store, ["list", "--all"])

    def test_the_help_names_the_commands_and_the_format(self):
        out = self.ok(self.store, ["-h"])
        for word in ("changes", "save", "list", "show", "feedback", "guide", '"refs"'):
            self.assertIn(word, out)
