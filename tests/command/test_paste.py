"""`flow-review paste`: how what comes back from the HTML page is read and checked. What the page itself writes,
and the rounds of a review, are tested in tests/page-paste.test.ts."""

import json
import os

from tests.support.case import Case, Repo, contents, ref, review_of, temp

FENCE = "```flow-review-state"


def prompt_of(block):
    return f"{FENCE}\n{json.dumps(block)}\n```\n"


class Paste(Case):
    def setUp(self):
        super().setUp()
        repo = Repo().write("a.txt", "one\n")
        repo.commit()
        repo.write("a.txt", "two\n")
        self.store = temp()
        tests = [{"id": "t1", "title": "T"}, {"id": "t2", "title": "T"}]
        self.review_id = self.save(self.store, repo.dir, review_of([ref("a.txt", 1)], tests=tests))
        self.block = {
            "v": 2,
            "review": self.review_id,
            "created": self.show(self.store, self.review_id)["created"],
            "diff": self.show(self.store, self.review_id)["diff"],
            "at": 1_800_000_000_000,
            "round": 1,
            "sent": True,
            "steps": {"f/s": "x"},
            "reviewed": ["f/s"],
            "unreviewed": [],
            "ranges": [["a.txt", 0, 1]],
            "unranged": [],
            "tests": {
                "t1": {"result": "pass", "note": "", "fp": ""},
                "t2": {"result": "fail", "note": "It broke.", "fp": ""},
            },
            "comments": [
                {
                    "id": "c1",
                    "file": "a.txt",
                    "rows": [1, 1],
                    "ctx": "",
                    "text": "Why?",
                    "code": [["+", None, 1, "two"]],
                }
            ],
            "removed": [],
            "failed": [{"id": "t2", "title": "T"}],
            "overall": "Nearly there.",
        }

    def test_a_page_of_another_review_with_the_same_id_is_refused_and_changes_nothing(self):
        other = {**self.block, "created": "2020-01-01T00:00:00.000Z"}
        before = contents(self.store)
        said = f'this page is of another review, not of the {self.review_id} .*"A change".* Nothing was'
        self.refused(said, self.store, ["paste", "-"], prompt_of(other))
        for wrong in ("", "yesterday", "2020-01-01T00:00:00.000Z\n", 5):
            given = prompt_of({**self.block, "created": wrong})
            self.refused('"created" is', self.store, ["paste", "-"], given)
        self.assertEqual(contents(self.store), before)
        self.ok(self.store, ["paste", "-"], prompt_of(self.block))

    def test_a_file_with_a_byte_order_mark_is_read_and_one_that_is_not_text_or_not_there_is_refused(
        self,
    ):
        file = os.path.join(temp(), "prompt.md")

        def write(raw):
            with open(file, "wb") as f:
                f.write(raw)

        write(b"\xff\xfe\0")
        self.refused("is not UTF-8 text", self.store, ["paste", file])
        self.refused("cannot read", self.store, ["paste", os.path.join(temp(), "none")])
        write(f"\ufeff{prompt_of(self.block)}".encode())
        out = self.ok(self.store, ["paste", file])
        self.assertIn(f"read: round 1 of review {self.review_id}", out)
        feedback = self.show(self.store, self.review_id)["feedback"]
        self.assertEqual(feedback["comments"][0]["text"], "Why?")
        self.assertEqual(feedback["tests"]["t2"]["note"], "It broke.")
        self.assertEqual(feedback["overall"], "Nearly there.")

    def test_a_paste_that_is_no_page_prompt_or_a_changed_one_stores_nothing(self):
        before, block = contents(self.store), self.block
        [comment] = block["comments"]
        whole = prompt_of(block)

        def having(**part):
            return prompt_of({**block, **part})

        def of(**part):
            return having(comments=[{**comment, **part}])

        cases = [
            ("", "no flow-review-state block"),
            ("Please fix it", "no flow-review-state block"),
            (f"{FENCE}\nnot json\n```", "JSON"),
            (whole[: whole.rindex('"failed"')], "JSON"),
            (prompt_of([]), "not an object"),
            (having(v=1), "earlier flow-review"),
            (having(v=3), "version"),
            (having(v="2"), "version"),
            (having(review="../../etc"), '"review"'),
            (having(diff="x' OR 1"), '"diff"'),
            (having(round=0), '"round"'),
            (having(round=1e99), '"round"'),
            (having(sent="yes"), '"sent"'),
            (having(steps={"a": 1}), '"steps"'),
            (having(reviewed=[1]), '"reviewed"'),
            (having(ranges=[["a.txt", -1, 2]]), '"ranges"'),
            (having(ranges=[["a.txt", 1]]), '"ranges"'),
            (having(comments=["x"]), "comment"),
            (of(id="../x"), "comment"),
            (having(comments=[comment, comment]), "one id"),
            (of(text=" "), "no text"),
            (of(text="\ud800"), "no text"),
            (of(code=[]), '"code"'),
            (of(code=[["*", 1, 1, "x"]]), '"code"'),
            (of(rows=[1]), '"rows"'),
            (of(rows=[0, 10**8]), "."),
            (of(rows=[5, 2]), "."),
            (having(ranges=[["a.txt", 0, 10**8]]), "."),
            (having(tests={"t1": {"result": "maybe", "note": "", "fp": ""}}), '"result"'),
            (having(failed=[{"id": "t1", "title": "x"}]), "not failed"),
            (having(removed=[5]), '"removed"'),
            (having(overall=5), '"overall"'),
        ]
        for key in ("steps", "comments", "tests", "failed", "removed"):
            cases.append((prompt_of({k: v for k, v in block.items() if k != key}), f'"{key}"'))
        for given, said in cases:
            with self.subTest(said, given=given[-300:]):
                self.refused(said, self.store, ["paste", "-"], given)
        self.assertEqual(contents(self.store), before)
