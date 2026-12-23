"""`flow-review feedback`: the reviewer's comments and failed tests, from feedback in the format
docs/store.md describes."""

from tests.support.case import Case, Repo, ref, review_of, rewrite, temp


class Feedback(Case):
    def setUp(self):
        super().setUp()
        self.repo = Repo().write("a.py", "one\ntwo\nthree\n")
        self.repo.commit()
        self.repo.write("a.py", "one\nTWO\nthree\n")
        self.store = temp()
        needs = [{"id": "AC1", "title": "It works", "status": "covered"}]
        fails = {"covers": ["AC1"], "steps": ["Do it"], "expect": "a result"}
        tests = [
            {"id": "t1", "title": "Passes", "expect": "ok"},
            {"id": "t2", "title": "Fails", **fails},
        ]
        spec = review_of([ref("a.py", 2)], overview={"requirements": needs}, tests=tests)
        self.review_id = self.save(self.store, self.repo.dir, spec)
        self.diff = self.show(self.store, self.review_id)["diff"]

    def write(self, **feedback):
        rewrite(self.store, "feedback", self.review_id, {"format": 1, **feedback})

    def test_a_review_with_no_feedback_says_so(self):
        out = self.ok(self.store, ["feedback", self.review_id])
        self.assertEqual(out, f"review {self.review_id} has no comments and no failed tests\n")

    def test_comments_and_failed_tests_print_as_a_prompt_in_file_order_with_their_code(self):
        old = "0" * 16
        second = {"id": "c2", "side": "old", "lines": [2, 2], "code": [["-", 2, None, "```"]]}
        code = [[" ", 1, 1, "one"], ["-", 2, None, "two"], ["+", None, 2, "TWO"]]
        first = {"id": "c1", "side": "new", "lines": [1, 2], "code": code, "context": "Flow › Step"}
        self.write(
            overall="Good start.",
            comments=[
                {**second, "file": "a.py", "diff": self.diff, "text": "B"},
                {**first, "file": "a.py", "diff": old, "text": "Why upper case?"},
            ],
            tests={
                "t1": {"result": "pass", "diff": self.diff},
                "t2": {"result": "fail", "note": "Nothing happened", "diff": self.diff},
                "gone": {"result": "fail", "title": "An older check", "note": "", "diff": old},
                "cleared": {"result": None, "note": "x", "diff": self.diff},
            },
        )
        out = self.ok(self.store, ["feedback", self.review_id])
        self.assertRegex(out, "^Please work through my code review of the uncommitted changes in `")
        for part in (
            "**Overall:** Good start.",
            "### 1. `a.py` L1-2 (with removed lines)\n_Flow: Flow › Step_\n"
            "_Written on an earlier diff: find the lines by their code._\n\n"
            "```python\n    1   one\n    2 - two\n    2 + TWO\n```\n\n**Comment:** Why upper case?\n",
            "### 2. `a.py` old L2\n\n````python\n    2 - ```\n````\n",
            "**F1. Fails** (AC1)\n1. Do it\n- Expected: a result\n- What happened: Nothing happened\n",
            "**F2. An older check**\n- This check is not in the review any more.\n",
        ):
            self.assertIn(part, out)
        self.assertNotIn("F3", out)

        data = self.data(self.store, ["feedback", self.review_id, "--json"])
        current = [(c["id"], c["current"]) for c in data["comments"]]
        self.assertEqual(current, [("c1", False), ("c2", True)])
        failed = [(t["id"], t["inReview"], t["current"]) for t in data["failedTests"]]
        self.assertEqual(failed, [("t2", True, True), ("gone", False, False)])
        [listed] = self.data(self.store, ["list", "--json", "--repo", self.repo.dir])
        self.assertEqual((listed["comments"], listed["failedTests"]), (2, 2))

    def test_a_comment_on_many_lines_arrives_whole(self):
        code = [["+", None, i + 1, f"x{i}"] for i in range(400)]
        about = {"id": "c", "diff": self.diff, "file": "a.py", "side": "new", "lines": [1, 400]}
        self.write(comments=[{**about, "code": code, "text": "T"}])
        out = self.ok(self.store, ["feedback", self.review_id])
        for _, _, line, text in code:
            self.assertIn(f"{line:>5} + {text}\n", out)
        self.assertIn("\nBelow: 1 comment.\n", out)

    def test_malformed_feedback_is_named_and_an_update_still_leaves_it_alone(self):
        self.write(comments=[{"id": "c"}])
        said = r"the feedback of review \S+: comment number 1 is malformed"
        self.refused(said, self.store, ["feedback", self.review_id])
        self.repo.write("a.py", "changed\n")
        self.save(
            self.store, self.repo.dir, review_of([ref("a.py", 1)]), "--update", self.review_id
        )
        self.refused(said, self.store, ["feedback", self.review_id])
