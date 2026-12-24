"""`flow-review finish` and `reopen`, finished reviews in `list`, what an update and a refresh do to a
finished review, and the worker's step that deletes one."""

import json
import re

from store import refresh
from tests.support.case import Case, Repo, cli, contents, ref, review_of, temp

SMALL = review_of([ref("a.txt", 1)], tests=[{"id": "t1", "title": "T"}])
DELETE = "user-delete"


class Finish(Case):
    def setUp(self):
        """Two reviews of one repository; the first has a comment, a test result and a mark."""
        super().setUp()
        self.store = temp()
        self.repo = Repo().write("a.txt", "one\n")
        self.repo.commit()
        self.repo.write("a.txt", "two\n")
        self.review_id = self.save(self.store, self.repo.dir, SMALL)
        self.other = self.save(self.store, self.repo.dir, {**SMALL, "title": "Other"})
        diff = self.show(self.store, self.review_id)["diff"]
        about = {"id": "c1", "diff": diff, "file": "a.txt", "rows": [0, 1], "text": "Why?"}
        self.run_ok(["answer", self.review_id], {"do": "comment-add", **about})
        result = {"test": "t1", "diff": diff, "result": "fail", "note": "No"}
        self.run_ok(["answer", self.review_id], {"do": "test", **result})
        self.run_ok(
            ["answer", self.review_id], {"do": "mark", "flow": "f", "step": "s", "diff": diff}
        )

    def run_ok(self, args, given=""):
        return self.ok(self.store, args, given, self.repo.dir)

    def rows(self, *args):
        return json.loads(self.run_ok(["list", "--json", *args]))

    def listed(self, *args):
        return [r["id"] for r in self.rows(*args)]

    def marks(self):
        """(whether the review is new, whether it is finished)."""
        row = next(r for r in self.rows("--finished") if r["id"] == self.review_id)
        return row["new"], row.get("finished", False)

    def test_a_finished_review_leaves_the_list_keeps_every_part_and_comes_back_as_it_was(self):
        self.run_ok(["seen", self.review_id])
        before = contents(self.store, self.review_id)
        self.assertEqual(
            self.run_ok(["finish", self.review_id]), f"finished review {self.review_id}\n"
        )
        self.assertRegex(self.run_ok(["finish", self.review_id]), "finished already")
        self.assertEqual(self.marks(), (False, True))
        now = contents(self.store, self.review_id)
        self.assertEqual({**now, "reviews": []}, {**before, "reviews": []})
        self.assertEqual(self.listed(), [self.other])
        self.assertEqual(
            {r["id"]: r.get("finished") for r in self.rows("--finished")},
            {
                self.review_id: True,
                self.other: None,
            },
        )
        self.assertTrue(
            self.run_ok(["list"]).endswith("\n1 finished, not listed (--finished lists them too)\n")
        )
        self.assertRegex(self.run_ok(["list", "--finished"]), r"1 failed test, finished\)")
        self.assertEqual(
            self.run_ok(["reopen", self.review_id]), f"reopened review {self.review_id}\n"
        )
        self.assertRegex(self.run_ok(["reopen", self.review_id]), "is not finished")
        self.assertEqual(contents(self.store, self.review_id), before)
        self.assertEqual(len(self.listed()), 2)
        self.refused("no review", self.store, ["finish", "fr-404"])
        self.refused("no review", self.store, ["finish", "../x"])

    def test_a_finished_review_keeps_its_code_until_it_is_reopened(self):
        self.run_ok(["finish", self.review_id])
        before = contents(self.store, self.review_id)
        self.repo.write("b.txt", "new\n")
        self.assertEqual(self.run_ok(["refresh", self.review_id, "--check"]), "same\n")
        self.refused(
            f"is finished.*flow-review reopen {self.review_id}",
            self.store,
            ["refresh", self.review_id],
        )
        self.assertEqual(contents(self.store, self.review_id), before)
        self.run_ok(["reopen", self.review_id])
        self.assertEqual(self.run_ok(["refresh", self.review_id, "--check"]), "changed\n")
        self.assertRegex(self.run_ok(["refresh", self.review_id]), "^refreshed review")

    def test_a_review_finished_while_a_refresh_reads_the_code_keeps_what_it_had(self):
        self.repo.write("b.txt", "new\n")
        read, kept = refresh.read_code, []

        def finishing(*args):
            found = read(*args)
            self.run_ok(["finish", self.review_id])
            kept.append(contents(self.store, self.review_id))
            return found

        self.patch(refresh, "read_code", finishing)
        self.refused("is finished", self.store, ["refresh", self.review_id])
        self.assertEqual(len(kept), 1)
        self.assertEqual(contents(self.store, self.review_id), kept[0])

    def test_an_update_opens_a_finished_review_again_as_new(self):
        self.run_ok(["seen", self.review_id])
        self.run_ok(["finish", self.review_id])
        self.repo.write("b.txt", "new\n")
        done = self.run_ok(["save", "-", "--update", self.review_id], {**SMALL, "title": "Again"})
        self.assertRegex(done, "it was finished, and is open again")
        self.assertEqual(self.marks(), (True, False))
        now = self.show(self.store, self.review_id)
        self.assertEqual(now["title"], "Again")
        self.assertEqual(now["feedback"]["comments"][0]["text"], "Why?")
        self.assertEqual(now["feedback"]["tests"]["t1"]["result"], "fail")
        self.assertEqual(now["feedback"]["reviewed"]["f"]["s"]["diff"], now["diff"])
        # An update of one that is not finished does not make it new.
        self.run_ok(["seen", self.review_id])
        self.assertNotIn("finished", self.run_ok(["save", "-", "--update", self.review_id], SMALL))
        self.assertEqual(self.marks(), (False, False))

    def test_deleting_removes_only_that_review_and_leaves_nothing_of_it_in_the_store(self):
        word = "SECRET{}word".format
        secret = {**SMALL, "title": word(1), "summary": word(2) * 3000}
        self.repo.write("b.txt", "".join(f"{word(3)} {i}\n" for i in range(4000)))
        self.repo.write("c.txt", f"{word(3)}\n")
        self.run_ok(["save", "-", "--update", self.review_id], secret)
        self.run_ok(["answer", self.review_id], {"do": "overall", "text": word(4)})
        key = json.loads(self.run_ok(["send", self.review_id, "--preview"]))["all"]["key"]
        send = {"do": "start", "send": "s-aaaaaaaa", "scope": "all", "key": key}
        self.run_ok(["send", self.review_id], {**send, "to": {"kind": "chat", "chat": "c"}})
        # Written over and removed again before the deletion.
        self.run_ok(["answer", self.review_id], {"do": "overall", "text": word(5)})
        self.run_ok(["answer", self.review_id], {"do": "overall", "text": ""})
        self.repo.write("b.txt", "nothing\n").write("c.txt", "nothing\n")
        self.run_ok(["refresh", self.review_id])
        self.assertIn("SECRET", repr(contents(self.store)))
        self.assertIn(self.review_id, repr(contents(self.store)))
        kept = contents(self.store, self.other)
        self.assertEqual(self.run_ok([DELETE, self.review_id]), "")
        left = repr(contents(self.store))
        self.assertNotIn("SECRET", left)
        self.assertNotIn(self.review_id, left)
        self.assertEqual(contents(self.store, self.other), kept)
        self.assertEqual(self.listed(), [self.other])
        for command in (DELETE, "show", "finish", "feedback"):
            self.refused("no review", self.store, [command, self.review_id])
        self.refused("no review", self.store, ["save", "-", "--update", self.review_id], SMALL)
        for name in ("..", ".", "", f"{self.other}/", f"{self.other}\n", "%", "--all"):
            self.refused("no review", self.store, [DELETE, name])
        self.assertEqual(self.listed(), [self.other])

    def test_no_agent_can_delete_and_nothing_an_agent_reads_names_the_step(self):
        for env in ({"ORCA_AGENT_SESSION_ID": "a"}, {"ORCA_TERMINAL_HANDLE": "t"}):
            self.refused("only the user", self.store, [DELETE, self.review_id], env=env)
        self.assertEqual(self.show(self.store, self.review_id)["id"], self.review_id)
        for args in (
            ["-h"],
            ["finish", "-h"],
            ["guide"],
            ["delete", self.review_id],
            [DELETE],
            [DELETE, "-h", "x"],
        ):
            out, err, code = cli(self.store, args)
            # The error repeats what was typed, and lists the commands there are.
            self.assertNotIn(DELETE, out + re.sub("invalid choice: '[^']*'", "", err))
            self.assertEqual(code, 2 if args[0] in ("delete", DELETE) else 0)
        self.assertEqual(self.show(self.store, self.review_id)["id"], self.review_id)
