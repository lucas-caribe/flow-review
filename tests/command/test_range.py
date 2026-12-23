"""`--head`: a review of a range of commits, read from git alone."""

from tests.support.case import Case, Repo, ref, review_of, temp

TWO = ref("a.txt", 2)
FEATURE = ("--base", "main", "--head", "feature")


class Range(Case):
    def setUp(self):
        """`main` went on after `feature` left it; `main` is checked out, with an edit and a new file."""
        super().setUp()
        self.repo = Repo().write("a.txt", "1\n2\n").write("same.txt", "base\n")
        self.base = self.repo.commit()
        self.repo.switch("feature", new=True)
        self.head = self.repo.write("a.txt", "1\ntwo\n").commit()
        self.repo.switch("main").write("main.txt", "main only\n").commit()
        self.repo.write("a.txt", "edited\n").write("untracked.txt", "x\n")
        self.store = temp()

    def check(self, review_id):
        return self.ok(self.store, ["refresh", review_id, "--check"]).strip()

    def test_a_range_holds_the_commits_of_its_end_since_it_left_the_base(self):
        out = self.ok(self.store, ["changes", "--repo", self.repo.dir, *FEATURE])
        self.assertRegex(out, r"(?m)^a\.txt \[modified, \+1 -1\] 2$")
        self.assertRegex(out, "(?m)^1 file, ")
        spec = review_of([TWO, ref("same.txt", 1)])
        review_id = self.save(self.store, self.repo.dir, spec, *FEATURE)
        now = self.show(self.store, review_id)
        self.assertEqual((now["branch"], now["head"]), ("feature", self.head))
        self.assertEqual(now["headRef"], "feature")
        self.assertEqual(now["base"], {"ref": "main", "commit": self.base})
        self.assertEqual([f["path"] for f in now["files"]], ["a.txt", "same.txt"])
        self.assertEqual(self.rows_of(self.store, review_id, "a.txt")[2], ["+", None, 2, "two"])

    def test_a_refresh_and_an_update_follow_its_end_whatever_is_checked_out(self):
        review_id = self.save(self.store, self.repo.dir, review_of([TWO]), *FEATURE)
        self.assertEqual(self.check(review_id), "same")
        self.repo.write("a.txt", "edited again\n")
        self.assertEqual(self.check(review_id), "same")
        self.repo.remove("untracked.txt")
        self.repo.switch("feature").write("a.txt", "0\n1\ntwo\n").commit()
        self.repo.switch("main")
        self.assertEqual(self.check(review_id), "changed")
        self.ok(self.store, ["refresh", review_id])
        [step] = self.show(self.store, review_id)["flows"][0]["steps"]
        self.assertEqual(step["refs"][0]["lines"], [3, 3])
        self.save(self.store, self.repo.dir, review_of([ref("a.txt", 3)]), "--update", review_id)
        self.assertEqual(self.show(self.store, review_id)["headRef"], "feature")
        self.assertEqual(self.check(review_id), "same")

    def test_the_prompt_says_what_it_is_of_and_gives_its_commands_the_same_range(self):
        review_id = self.save(self.store, self.repo.dir, review_of([TWO]), *FEATURE)
        self.ok(self.store, ["answer", review_id], {"do": "overall", "text": "Fine."})
        out = self.ok(self.store, ["feedback", review_id])
        self.assertIn("the commits of `feature` against `main`", out)
        self.assertIn(f"--base {self.base} --head feature", out)

    def test_a_range_needs_a_base_and_refs_that_exist(self):
        for said, args in (
            ("--head needs --base", ["--head", "feature"]),
            ("--head gone: no such", ["--base", "main", "--head", "gone"]),
            ("--base gone: no such", ["--base", "gone", "--head", "feature"]),
            ("--head --all: no such", ["--base", "main", "--head=--all"]),
            ("no changes in .* up to feature", ["--base", "feature", "--head", "feature"]),
        ):
            self.refused(said, self.store, ["changes", "--repo", self.repo.dir, *args])
