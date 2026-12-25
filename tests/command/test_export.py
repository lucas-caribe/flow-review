"""`flow-review export`: where a page goes and what is in it. What its script does with it is tested in
tests/page-*.test.ts."""

import json
import os
import re
import stat
import tempfile

from frontends.html import page
from store import storage
from tests.support.case import Case, Repo, no_modes, numbered, ref, review_of, temp, text

# The attribute keeps the script out of Rocket Loader.
SCRIPT = '<script data-cfasync="false">'


def data_of(html):
    return json.loads(re.search(r"^const D = (.*);$", html, re.M).group(1))


def long():
    """A file of 60 lines with its lines 10, 14 and 40 changed, and one of 40 with none."""
    repo = Repo().write("a.txt", text(*numbered(60))).write("b.txt", text(*numbered(40)))
    repo.commit()
    lines = [f"changed {n}" if n in (10, 14, 40) else f"line {n}" for n in range(1, 61)]
    return repo.write("a.txt", text(*lines))


class Export(Case):
    def setUp(self):
        super().setUp()
        self.store = temp()

    def exported(self, review_id):
        out = os.path.join(temp(), "page.html")
        self.said = self.ok(self.store, ["export", review_id, "--out", out])
        with open(out, encoding="utf-8") as f:
            return f.read()

    def written(self, repo, *refs, **extra):
        self.review_id = self.save(self.store, repo.dir, review_of(list(refs), **extra))
        return data_of(self.exported(self.review_id))

    def test_the_page_holds_the_review_and_the_changed_code_with_the_lines_around_it(self):
        need = {"id": "R1", "title": "It works", "status": "covered"}
        extra = {
            "summary": "Lines.",
            "tests": [{"id": "t", "title": "Test", "flow": "f"}],
            "overview": {"source": "user", "requirements": [need]},
        }
        data = self.written(long(), ref("a.txt", 10, 14), **extra)
        review = self.show(self.store, self.review_id)
        self.assertEqual((data["id"], data["diff"]), (self.review_id, review["diff"]))
        about = (data["title"], data["summary"], data["branch"], data["prior"])
        self.assertEqual(about, ("A change", "Lines.", "main", None))
        self.assertEqual(data["overview"], review["overview"])
        self.assertEqual(data["tests"], review["tests"])
        self.assertEqual(data["flows"][0]["steps"][0]["label"], "Step")
        [file] = data["files"]
        counts = (file["path"], file["status"], file["add"], file["del"])
        self.assertEqual(counts, ("a.txt", "M", 3, 3))
        # Lines 6 to 18, and 36 to 44, each row with its sign and numbered as it is stored.
        rows = self.rows_of(self.store, self.review_id, "a.txt")
        found = [(s["r"], s["o"], s["n"], len(s["l"])) for s in file["segs"]]
        self.assertEqual(found, [(5, 6, 6, 15), (37, 36, 36, 10)])
        for s in file["segs"]:
            own = rows[s["r"] : s["r"] + len(s["l"])]
            self.assertEqual(s["l"], [r[0] + r[3] for r in own])

    def test_unchanged_code_is_in_the_page_when_a_step_points_at_it(self):
        data = self.written(long(), ref("a.txt", 10, 14), ref("b.txt", 20, 21))
        [file] = [f for f in data["files"] if f["path"] == "b.txt"]
        [segment] = file["segs"]
        self.assertEqual((segment["l"][0], segment["l"][-1]), (" line 16", " line 25"))

    def test_changes_far_apart_in_the_lines_of_a_step_are_ranges_of_their_own(self):
        data = self.written(long(), ref("a.txt", 1, 60))
        self.assertEqual(len(data["flows"][0]["steps"][0]["spans"]), 2)
        [step] = self.data(self.store, ["ranges", self.review_id])["flows"][0]["steps"]
        self.assertEqual(len(step["ranges"]), 2)

    def test_added_deleted_renamed_and_binary_files_and_a_commit_range(self):
        repo = Repo().write("gone.txt", "gone\n").write("old.txt", text(*numbered(20)))
        base = repo.write("pic.bin", b"\0\1\2").commit()
        repo.remove("gone.txt").move("old.txt", "new.txt")
        repo.write("new.txt", text(*numbered(20), "more")).write("added.txt", "added\n")
        head = repo.write("pic.bin", b"\0\t\t").commit()
        repo.write("added.txt", "not in the range\n")
        review, ends = review_of([ref("added.txt", 1)]), ("--base", base, "--head", head)
        html = self.exported(self.save(self.store, repo.dir, review, *ends))
        data = data_of(html)
        self.assertEqual((data["base"], data["head"]), (base, head))
        expected = [
            ("added.txt", "A", "added.txt", False),
            ("gone.txt", "D", "gone.txt", False),
            ("new.txt", "R", "old.txt", False),
            ("pic.bin", "M", "pic.bin", True),
        ]
        found = [(f["path"], f["status"], f["old"], f["binary"]) for f in data["files"]]
        self.assertEqual(found, expected)
        self.assertEqual(data["files"][0]["segs"][0]["l"], ["+added"])

    def test_no_text_ends_the_script_or_opens_another(self):
        hostile = "</script><script>window.X=1</script><!-- <img src=x onerror=alert(1)>"
        repo = Repo().write("a.txt", "old\n")
        repo.commit()
        repo.write("a.txt", f"{hostile}\n")
        review = review_of([ref("a.txt", 1)], title=hostile, summary=hostile)
        html = self.exported(self.save(self.store, repo.dir, review))
        data = data_of(html)
        self.assertEqual((data["title"], data["summary"]), (hostile, hostile))
        self.assertIn(f"+{hostile}", data["files"][0]["segs"][0]["l"])
        self.assertEqual(re.findall(r"(?i)</?script[^>]*>", html), [SCRIPT, "</script>"])
        self.assertNotIn("<img src=x", html)

    def test_the_emoji_of_a_flow_is_on_the_page_and_one_that_is_no_short_text_is_refused(self):
        repo, review = long(), review_of([])
        [flow] = review["flows"]
        flow["emoji"] = "💳"
        html = self.exported(self.save(self.store, repo.dir, review))
        self.assertEqual(data_of(html)["flows"][0]["emoji"], "💳")
        for flow["emoji"] in (5, "far too long for an emoji"):
            self.refused("emoji", self.store, ["save", "-", "--repo", repo.dir], review)

    def test_code_that_changed_since_the_review_was_written_is_named_and_its_reference_left_out(
        self,
    ):
        repo = long()
        self.written(repo, ref("a.txt", 10))
        repo.write("a.txt", text("all", "new"))
        self.ok(self.store, ["refresh", self.review_id])
        self.exported(self.review_id)
        self.assertIn("left out, references to code that changed since", self.said)
        self.assertIn("f/s", self.said)

    def test_a_page_goes_to_a_new_file_in_the_chat_folder_and_out_takes_any_other(self):
        self.written(long())
        chat = os.path.join(temp(), "chat")
        env = {"ORCA_CHAT_SCRATCH_DIR": chat}
        out = self.ok(self.store, ["export", self.review_id], env=env)
        [name] = os.listdir(chat)
        self.assertTrue(out.startswith(f"wrote {os.path.join(chat, name)} ("), out)
        self.assertRegex(name, r"^flow-review-[\w-]+-main-[0-9a-f]+\.html$")
        self.assertIn("changed lines in a flow: 0/6", out)
        place = os.path.join(temp(), "new folder", "x.html")
        self.ok(self.store, ["export", self.review_id, "--out", place])
        self.assertTrue(os.path.exists(place))

    def folders(self):
        """The new folders that two pages went to with no place given."""
        self.written(long())
        top, folders = temp(), []
        self.patch(tempfile, "tempdir", top)
        for _ in range(2):
            out = self.ok(self.store, ["export", self.review_id])
            folder = os.path.dirname(re.match(r"wrote (.+) \(\d+ KB\)\n", out).group(1))
            self.assertEqual(os.path.dirname(folder), top)
            folders.append(folder)
        return folders

    def test_with_no_place_given_each_page_goes_to_a_new_folder(self):
        self.assertEqual(len(set(self.folders())), 2)

    @no_modes
    def test_the_new_folder_of_a_page_is_one_that_only_the_user_can_open(self):
        for folder in self.folders():
            self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    def test_the_class_diagram_which_runs_git_is_worked_out_while_others_can_write(self):
        self.written(long())
        build, seen = page.classes.build, []

        def watched(*args):
            seen.append(storage.connect().in_transaction)
            return build(*args)

        self.patch(page.classes, "build", watched)
        self.exported(self.review_id)
        self.assertEqual(seen, [False])

    def test_a_review_that_is_not_there_is_refused_and_nothing_is_written(self):
        out = os.path.join(temp(), "x.html")
        self.refused("no review", self.store, ["export", "nope", "--out", out])
        self.assertFalse(os.path.exists(out))
