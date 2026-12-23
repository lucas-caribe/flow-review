"""A review of a repository's uncommitted changes, and what the tests of `flow-review refresh` and of the
marks ask of it."""

from .case import Case, Repo, diffs_of, review_of, temp, text


def two(f="x = 1", g="y = 2"):
    rest = "    return None"
    return text("def f():", f"    {f}", rest, "", "def g():", f"    {g}", rest)


def python():
    repo = Repo().write("a.py", two()).write("other.py", "other\n")
    repo.commit()
    return repo.write("a.py", two("x = 3")).write("other.py", "changed\n")


class Reviewed(Case):
    def review(self, repo, refs=(), *args):
        """Saves a review of `repo` with one step that holds `refs`, or the review given."""
        self.repo, self.store, self.made = repo, temp(), 0
        spec = refs if isinstance(refs, dict) else review_of(list(refs))
        self.review_id = self.save(self.store, repo.dir, spec, *args)
        return self

    def now(self):
        return self.show(self.store, self.review_id)

    def feedback(self):
        return self.now()["feedback"]

    def diffs(self):
        return diffs_of(self.store, self.review_id)

    def answer(self, **change):
        return self.ok(self.store, ["answer", self.review_id], change)

    def mark(self, step="s", diff=None):
        self.answer(do="mark", flow="f", step=step, diff=diff or self.now()["diff"])

    def refresh(self):
        return self.ok(self.store, ["refresh", self.review_id])

    def check(self):
        return self.ok(self.store, ["refresh", self.review_id, "--check"]).strip()

    def update(self, review, *args):
        return self.save(self.store, self.repo.dir, review, "--update", self.review_id, *args)

    def rows(self, path):
        return self.rows_of(self.store, self.review_id, path)

    def comment(self, file, *texts, nth=0):
        """Comments on the rows whose sign and text are `texts`, the `nth` time they are in the file."""
        rows, size = [r[0] + r[3] for r in self.rows(file)], len(texts)
        found = [i for i in range(len(rows)) if rows[i : i + size] == list(texts)]
        name, at = f"c{self.made}", found[nth]
        self.made += 1
        about = {"id": name, "diff": self.now()["diff"], "file": file, "text": name}
        self.answer(do="comment-add", **about, rows=[at, at + size - 1])
        return name

    def get(self, name):
        return next(c for c in self.feedback()["comments"] if c["id"] == name)

    def at(self, name):
        """Where a comment is, as `file:first-last`, or `outdated`."""
        c = self.get(name)
        if c["diff"] != self.now()["diff"]:
            return "outdated"
        return f"{c['file']}:{c['lines'][0]}-{c['lines'][1]}"

    def ranges(self):
        return self.data(self.store, ["ranges", self.review_id])
