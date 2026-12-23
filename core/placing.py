"""Finds a review's comments, references and reviewed steps in another diff of the same change, by
their code. docs/store.md, "Finding the code again", has the rules."""

from . import coverage, gitdiff, matching, ranges

# A file is another one's later version when at least this much of the two is the same.
LIKE = 0.5


class Again(Exception):
    """Something has to be read from git that was not read before the store was locked."""


class Text:
    """The lines of one side of a file, and the row each of them is."""

    def __init__(self, rows, col):
        self.at = [i for i, r in enumerate(rows) if r[col] is not None]
        self.lines = [rows[i][3] for i in self.at]
        self._tally = None

    @property
    def tally(self):
        if self._tally is None:
            self._tally = matching.tally(self.lines)
        return self._tally


class Diff:
    """A diff to look in: its files by path, and their rows. One that is kept has an `id`."""

    id = None

    def __init__(self, files):
        self.files = files
        self.texts = {}
        self.anchors = {}

    def rows(self, path):
        return self.files[path]["rows"]

    def text(self, path, side):
        key = path, side
        if key not in self.texts:
            self.texts[key] = Text(self.rows(path), 1 if side == "old" else 2)
        return self.texts[key]

    def hits(self, ref):
        """The rows a reference takes, as numbers."""
        path = ref["file"]
        if path not in self.anchors:
            self.anchors[path] = coverage.anchors(self.rows(path))
        return coverage.hits(self.rows(path), self.anchors[path], ref)


class Fresh(Diff):
    """The workspace's change as git gives it now. A file it does not touch, or touches without
    changing a line, has its text at the base once something of the review is found in it."""

    def __init__(self, root, commit, files):
        super().__init__(files)
        self.root, self.commit = root, commit
        self.added = {}
        self.filled = {}
        self.locked = False

    def ask(self, known, path, read):
        if path not in known:
            if self.locked:
                raise Again
            known[path] = read()
        return known[path]

    def unchanged(self, path):
        """The file at the base, when it is there and the change does not hold it."""
        return self.ask(
            self.added, path, lambda: gitdiff.unchanged_file(self.root, self.commit, path)
        )

    def rows(self, path):
        f = self.files.get(path) or self.added[path]
        if f["rows"] or f["binary"]:
            return f["rows"]

        def fill():
            copy = dict(f)
            gitdiff.fill_unchanged(self.root, self.commit, copy)
            return copy

        return self.ask(self.filled, path, fill)["rows"]

    def with_text(self, used):
        """The files, with those of `used` that hold no changed line and their text."""
        out = dict(self.files)
        for path in used:
            f = self.files.get(path) or self.added[path]
            out[path] = f if f["rows"] else self.filled.get(path, f)
        return out


class Finder:
    """Finds places of a review's earlier diffs in the diff `now`. `open_diff` answers the diff of an
    id, or None when it is not kept. `used` names the files something was found in."""

    def __init__(self, open_diff, now):
        self.open_diff, self.now = open_diff, now
        self.used = set()
        self.diffs, self.targets, self.matches = {}, {}, {}
        # The files of `now` by their path at the base.
        self.sources = {
            f["old"] or path: path for path, f in now.files.items() if f["status"] != "added"
        }

    def diff(self, diff_id):
        """An earlier diff, or None when it is not kept."""
        if diff_id not in self.diffs:
            self.diffs[diff_id] = self.open_diff(diff_id)
        return self.diffs[diff_id]

    def home(self, then, path):
        """The same file by its path: git's renames are followed from the path at the base, and a file
        the change no longer touches is the one at the base."""
        f = then.files[path]
        source = path if f["status"] == "added" else f["old"] or path
        if source in self.sources:
            return self.sources[source]
        if self.now.files.get(path, {}).get("status") == "added":
            return path
        return source if self.now.unchanged(source) else None

    def target(self, then, path, side):
        """The path in `now` of the file `path` of `then`. Deleted lines belong to the file at the
        base. The new side is where the text went: when the file at that path is mostly another text,
        a new file that holds this one is its later version, unless two do equally well."""
        key = then.id, path, side
        if key not in self.targets:
            self.targets[key] = self.look(then, path, side)
        return self.targets[key]

    def look(self, then, path, side):
        home = self.home(then, path)
        if side == "old":
            return home
        text = then.text(path, "new").tally
        if home and matching.likeness(text, self.now.text(home, "new").tally) >= LIKE:
            return home
        best, share, tied = None, LIKE, False
        for other in self.now.files:
            if other == home or other in then.files:
                continue
            got = matching.likeness(text, self.now.text(other, "new").tally)
            if got > share or (got == share and best is None):
                best, share, tied = other, got, False
            elif got == share:
                tied = True
        return None if tied else best or home

    def lines(self, then, path, side, first, last):
        """(path, rows) in `now` of the lines `first` to `last` (from 1) of a file of `then`, or None."""
        if path not in then.files:
            return None
        was = then.text(path, side)
        if not 1 <= first <= last <= len(was.lines):
            return None
        target = self.target(then, path, side)
        if target is None:
            return None
        text = self.now.text(target, side)
        key = then.id, path, side
        if key not in self.matches:
            self.matches[key] = matching.Match(was.lines, text.lines)
        place = self.matches[key].find(first - 1, last - 1)
        if place is None:
            return None
        return target, text.at[place : place + last - first + 1]

    def deleted(self, then, path, first, last, numbers):
        """Where the lines `numbers` of the old side, all in `first` to `last`, are deleted in `now`."""
        found = self.lines(then, path, "old", first, last)
        if found is None:
            return None
        target, rows = found
        kept = [rows[n - first] for n in numbers]
        code = self.now.rows(target)
        return (target, kept) if all(code[i][0] == "-" for i in kept) else None

    def code(self, diff_id, path, code):
        """(path, rows) of selected rows of a stored diff: the added and unchanged ones by the new
        side, the deleted ones among the deleted. None unless all are found, in one run of changes."""
        then = self.diff(diff_id)
        if then is None or not code or path not in then.files:
            return None
        new = [r for r in code if r[2] is not None]
        old = [r for r in code if r[2] is None]
        parts = []
        if new:
            first, last = new[0][2], new[-1][2]
            whole = then.text(path, "new").lines[max(first, 1) - 1 : last]
            if whole != [r[3] for r in new]:
                return None
            parts.append(self.lines(then, path, "new", first, last))
        if old:
            lines, numbers = then.text(path, "old").lines, [r[1] for r in old]
            if not all(
                type(r[1]) is int and 1 <= r[1] <= len(lines) and lines[r[1] - 1] == r[3]
                for r in old
            ):
                return None
            parts.append(self.deleted(then, path, numbers[0], numbers[-1], numbers))
        if None in parts or len({target for target, _ in parts}) != 1:
            return None
        target = parts[0][0]
        rows = sorted(i for _, found in parts for i in found)
        held, all_rows = set(rows), self.now.rows(target)
        if any(all_rows[i][0] == " " and i not in held for i in range(rows[0], rows[-1])):
            return None
        return target, rows

    def comment(self, comment):
        """What changes in a comment that was found: its file, side, lines and code. None when it
        was not."""
        found = self.code(comment.get("diff"), comment["file"], comment["code"])
        if found is None:
            return None
        path, rows = found
        self.used.add(path)
        return {"file": path, **selected([self.now.rows(path)[i] for i in rows])}

    def range(self, mark):
        """The file and rows of a marked range when its code was found, whole and with nothing new in
        between, else None."""
        path, (first, last) = mark["file"], mark["rows"]
        then = self.diff(mark["diff"])
        if then is None or path not in then.files:
            return None
        found = self.code(mark["diff"], path, then.rows(path)[first : last + 1])
        if found is None or found[1][-1] - found[1][0] != last - first:
            return None
        return {"file": found[0], "rows": [found[1][0], found[1][-1]]}

    def shows(self, path):
        """Whether `now` keeps the text of a file: it has changed lines, or something else is in it."""
        f = self.now.files.get(path)
        return path in self.used or bool(f and f["rows"])

    def ref(self, ref, current):
        """A reference as it is in `now`. `current` is the diff its lines are of when it names none.
        One that is not found keeps its lines, and names their diff."""
        diff_id = ref.get("diff") or current
        then = self.diff(diff_id)
        bare = {k: ref[k] for k in ("file", "side", "lines")}
        found = None
        if then and ref["file"] in then.files:
            first, last = ref["lines"]
            if ref["side"] == "new":
                found = self.lines(then, ref["file"], "new", first, last)
            else:
                text, rows = then.text(ref["file"], "old"), then.rows(ref["file"])
                numbers = [n for n in range(first, last + 1) if self.is_deleted(text, rows, n)]
                found = self.deleted(then, ref["file"], first, last, numbers)
                found = found and self.lines(then, ref["file"], "old", first, last)
        if found is None:
            return {**bare, "diff": diff_id}
        path, rows = found
        self.used.add(path)
        col = 2 if ref["side"] == "new" else 1
        code = self.now.rows(path)
        return {**bare, "file": path, "lines": [code[rows[0]][col], code[rows[-1]][col]]}

    @staticmethod
    def is_deleted(text, rows, number):
        return number <= len(text.at) and rows[text.at[number - 1]][0] == "-"

    def step_stays(self, before, after, current):
        """Whether the step `after`, of the review of `now`, takes the code that `before` took in the
        diff `current`, and that code is as it was."""
        then = self.diff(current)
        if then is None:
            return False
        placed = []
        for ref in before["refs"]:
            now = self.ref(ref, current)
            if ref.get("diff"):
                # It pointed at no code of `current`: it must not point at any now.
                if not now.get("diff"):
                    return False
                continue
            if now.get("diff"):
                return False
            if worded(then, ref) != worded(self.now, now):
                return False
            placed.append(now)
        return self.taken(placed) == self.taken(r for r in after["refs"] if not r.get("diff"))

    def taken(self, refs):
        out = {}
        for ref in refs:
            out.setdefault(ref["file"], set()).update(self.now.hits(ref))
        return out


def worded(diff, ref):
    """The code a reference takes: each row's text, and whether it is deleted."""
    rows = diff.rows(ref["file"])
    return [(rows[i][0] == "-", rows[i][3]) for i in sorted(diff.hits(ref))]


def selected(code):
    """The side, lines and code of selected rows, as a comment stores them."""
    new = [r[2] for r in code if r[2] is not None]
    lines = new or [r[1] for r in code]
    return {
        "side": "new" if new else "old",
        "lines": [lines[0], lines[-1]],
        "code": [list(r) for r in code],
    }


def place_flows(finder, flows, current):
    """The flows with each reference where it is now."""
    return [
        {
            **flow,
            "steps": [
                {**step, "refs": [finder.ref(r, current) for r in step["refs"]]}
                for step in flow["steps"]
            ],
        }
        for flow in flows
    ]


def place_comments(finder, comments):
    """For each comment, what changes in it when it was found, else None."""
    return [finder.comment(c) for c in comments]


def place_ranges(finder, marks, now_id):
    """The marks on ranges, each moved to the diff `now_id` when its code was found there. A mark alone
    keeps no file in the diff."""
    out, taken = [], set()
    for mark in marks:
        if mark["diff"] != now_id:
            found = finder.range(mark)
            if found and finder.shows(found["file"]):
                mark = {**mark, "diff": now_id, **found}
        key = mark["diff"], mark["file"], *mark["rows"]
        if key not in taken:
            taken.add(key)
            out.append(mark)
    return out


def moved_feedback(finder, feedback, places, now_id, before, flows):
    """The feedback on the diff `now_id`: `places` is what `place_comments` answered for its comments.
    A comment that was not found stays as it is, and so does a step's mark when its code changed."""
    comments = [
        c if found is None or c.get("diff") == now_id else {**c, "diff": now_id, **found}
        for c, found in zip(feedback["comments"], places)
    ]
    marks = place_ranges(finder, feedback["ranges"], now_id)
    was, now = steps_of(before["flows"]), steps_of(flows)
    reviewed = {
        flow: {
            step: {**mark, "diff": now_id}
            if mark.get("diff") == before["diff"] != now_id
            and (flow, step) in was
            and (flow, step) in now
            and finder.step_stays(was[flow, step], now[flow, step], before["diff"])
            else mark
            for step, mark in steps.items()
        }
        for flow, steps in feedback["reviewed"].items()
    }
    stay = [
        (flow, step)
        for flow, steps in reviewed.items()
        for step, mark in steps.items()
        if mark is not feedback["reviewed"][flow][step]
    ]
    if stay:
        marks += kept_ranges(
            finder, feedback["ranges"], marks, now_id, before["diff"], stay, was, now
        )
    return {**feedback, "comments": comments, "reviewed": reviewed, "ranges": marks}


def kept_ranges(finder, before, marks, now_id, current, stay, was, now):
    """Marks for ranges of the steps `stay`, whose code is as it was in the diff `current`, that `marks`
    does not hold. A line that is not a changed one any more tells a range apart in another way. A step
    that had a range with no mark gets none."""
    then = finder.diff(current)
    had = ranges.marked(then, before, current)
    held = ranges.marked(finder.now, marks, now_id)
    new = set()
    for name in stay:
        if ranges.cores(then, was[name]) <= had:
            new |= ranges.cores(finder.now, now[name]) - held
    at = max((m["at"] for m in before), default="")
    return [
        {"diff": now_id, "file": path, "rows": [first, last], "at": at}
        for path, first, last in sorted(new)
    ]


def steps_of(flows):
    return {(f["id"], s["id"]): s for f in flows for s in f["steps"]}
