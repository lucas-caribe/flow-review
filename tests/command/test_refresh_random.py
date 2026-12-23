"""`flow-review refresh` over many random edits, and over a long file."""

import os
import random
import time

from tests.support.case import Repo, rewrite, text
from tests.support.reviewed import Reviewed


def sides(code):
    now = [c[3] for c in code if c[2] is not None]
    return now, [c[3] for c in code if c[2] is None]


class RefreshRandom(Reviewed):
    def every_comment(self):
        """A comment for every selection of one to three rows there can be."""
        now, out = self.now(), []
        for path in (f["path"] for f in now["files"]):
            rows = self.rows(path)
            for i in range(len(rows)):
                for n in (1, 2, 3):
                    code = rows[i : i + n]
                    if len(code) < n:
                        continue
                    new = [c[2] for c in code if c[2] is not None]
                    on = new or [c[1] for c in code]
                    about = {"id": f"{path}-{i}-{n}", "diff": now["diff"], "file": path}
                    side = {"side": "new" if new else "old", "lines": [on[0], on[-1]]}
                    out.append({**about, **side, "code": code, "text": "t"})
        return out

    def test_through_many_random_edits_no_comment_is_lost_and_each_one_placed_has_its_text_there(
        self,
    ):
        placed = outdated = 0
        for seed in (1, 2, 3, 4):
            roll = random.Random(seed).randrange

            def line(roll=roll):
                kinds = ["", "}", "return None", f"x = {roll(6)}", f"call_{roll(500)}()"]
                return kinds[roll(5)]

            files = {name: [line() for _ in range(30)] for name in ("a.txt", "b.txt")}
            repo = Repo()

            def write(repo=repo, files=files):
                repo.remove(*(n for n in os.listdir(repo.dir) if n != ".git"))
                for name, lines in files.items():
                    repo.write(name, text(*lines))

            def edit(files=files, roll=roll, line=line):
                for lines in files.values():
                    for _ in range(roll(4)):
                        at = roll(len(lines) + 1)
                        lines[at : at + roll(3)] = [line() for _ in range(roll(3))]

            write()
            repo.commit()
            edit()
            files["new.txt"] = [line() for _ in range(30)]
            write()
            self.review(repo)
            comments = self.every_comment()
            rewrite(self.store, "feedback", self.review_id, {"format": 1, "comments": comments})
            for round_ in range(8):
                edit()
                if round_ == 2:
                    files["moved.txt"] = files.pop("new.txt")
                if round_ == 5:
                    repo.commit()
                write()
                before = {c["id"]: c for c in self.feedback()["comments"]}
                self.refresh()
                now = self.now()
                got = now["feedback"]["comments"]
                self.assertEqual([c["id"] for c in got], [c["id"] for c in comments])
                rows = {f["path"]: self.rows(f["path"]) for f in now["files"]}
                there = {path: {repr(r) for r in found} for path, found in rows.items()}
                for c, original in zip(got, comments):
                    self.assertEqual(sides(c["code"]), sides(original["code"]))
                    if c["diff"] != now["diff"]:
                        self.assertEqual(c, before[c["id"]])
                        outdated += 1
                        continue
                    placed += 1
                    self.assertTrue(all(repr(x) in there[c["file"]] for x in c["code"]))
                    if c["side"] == "new":
                        lines = files.get(c["file"], [])[c["lines"][0] - 1 : c["lines"][1]]
                        self.assertEqual(lines, sides(original["code"])[0])
        # Both happen often, or the test shows nothing.
        self.assertGreater(placed, 1000)
        self.assertGreater(outdated, 1000)

    def test_a_long_file_with_many_comments_is_placed_in_little_time(self):
        lines = [["", "}", "return None", f"x{i}"][i % 4] for i in range(50_000)]
        repo = Repo().write("big.txt", "start\n")
        repo.commit()
        self.review(repo.write("big.txt", text(*lines)))
        rows = [r for r in self.rows("big.txt") if r[2] is not None]
        diff, comments = self.now()["diff"], []
        for i in range(1000):
            code = rows[i * 50 : i * 50 + 2]
            about = {"id": f"c{i}", "diff": diff, "file": "big.txt", "side": "new", "text": "t"}
            comments.append({**about, "lines": [code[0][2], code[1][2]], "code": code})
        rewrite(self.store, "feedback", self.review_id, {"format": 1, "comments": comments})
        repo.write("big.txt", text("top", *lines))
        start = time.monotonic()
        self.refresh()
        self.assertLess(time.monotonic() - start, 15)
        self.assertEqual(self.get("c999")["lines"], [49_952, 49_953])
