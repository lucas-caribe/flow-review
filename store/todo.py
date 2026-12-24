"""What an update of a review has to look at, once the present code is loaded: `flow-review todo`. The code
the agent wrote the review for is the diff `written`, which every refresh leaves in the store."""

from difflib import SequenceMatcher

from core import coverage
from core.errors import Refused
from core.placing import Again

from . import storage
from .diffs import open_stored

# What says of a file, beside its rows, how it changed.
ABOUT = ("old", "status", "oldMode", "newMode", "binary", "noFinalNewline")
# The most pairs of lines compared in full. In larger texts the search first passes over lines that repeat.
IN_FULL = 1_000_000


def read(review_id):
    """(review, outdated steps, new and edited lines in no flow, how many other lines are in none, changed
    files)."""
    with storage.reading():
        review = storage.read_review(review_id)
        now = open_stored(review_id, review["diff"])
        was = now
        if review["written"] != review["diff"]:
            was = open_stored(review_id, review["written"])
        try:
            files = changed_files(was, now) if was is not now else []
            fresh, others = split(was, now, review["coverage"]["leftOut"])
        except Again:
            raise Refused(f"cannot read the code of review {review_id}") from None
    steps = [(f["id"], s) for f in review["flows"] for s in f["steps"]]
    outdated = [
        (flow, s["id"], lost)
        for flow, s in steps
        if (lost := [r for r in s["refs"] if "diff" in r])
    ]
    for f in files:
        f["steps"] = [
            f"{flow}/{s['id']}"
            for flow, s in steps
            if any(r["file"] == f["path"] and "diff" not in r for r in s["refs"])
        ]
    return review, outdated, fresh, others, files


def split(was, now, left_out):
    """The changed lines of `now` in no flow, which `left_out` names: (references to those that are new or
    edited since `was`, the number of the others)."""
    fresh, others = [], 0
    for path in dict.fromkeys(r["file"] for r in left_out):
        rows = now.rows(path)
        numbers = {"old": set(), "new": set()}
        for ref in left_out:
            if ref["file"] == path:
                numbers[ref["side"]].update(range(ref["lines"][0], ref["lines"][1] + 1))
        missing = {
            i
            for i, (sign, old, new, _) in enumerate(rows)
            if (sign == "-" and old in numbers["old"]) or (sign == "+" and new in numbers["new"])
        }
        found = missing & new_rows(was, now, path)
        others += len(missing) - len(found)
        fresh += coverage.left_out(path, rows, set(range(len(rows))) - found)
    return fresh, others


def new_rows(was, now, path):
    """The changed rows of a file of `now` that its change in `was` does not have. Lines above them that
    came or went make no row new."""
    then, rows = earlier(was, now, path), now.rows(path)
    before = was.rows(then) if then else []
    out = set()
    for sign, col in (("-", 1), ("+", 2)):
        a = [(r[0], r[3]) for r in before if r[col] is not None]
        at = [i for i, r in enumerate(rows) if r[col] is not None]
        for _, _, first, last in edits(a, [(rows[i][0], rows[i][3]) for i in at]):
            out.update(i for i in at[first:last] if rows[i][0] == sign)
    return out


def earlier(was, now, path):
    """The path in `was` of a file of `now`, or None: its own, or that of the file it was renamed from."""
    if path in was.files:
        return path
    source = now.files[path]["old"] if path in now.files else None
    for other, f in was.files.items():
        if source and f["status"] != "added" and (f["old"] or other) == source:
            return other
    return None


def changed_files(was, now):
    """The files whose change is not what it was, by path."""
    out = []
    for path in sorted({*was.files, *now.files}):
        then = earlier(was, now, path)
        before, after = was.files.get(then), now.files.get(path)
        there = [f for f in (before, after) if f and f["status"] != "unchanged"]
        if not there or (after and then == path and same(was, now, path)):
            continue
        entry = {"path": path, "file": after, "lines": [], "removed": []}
        if after is None or after["status"] == "unchanged":
            entry["file"] = None
        elif before is None:
            last = max((r[2] for r in now.rows(path) if r[2]), default=0)
            entry["lines"] = [[1, last]] if last else []
        else:
            entry["lines"], entry["removed"] = moved_lines(was.rows(then), now.rows(path))
        out.append(entry)
    return out


def same(was, now, path):
    before, after = was.files[path], now.files[path]
    if any(before[k] != after[k] for k in ABOUT):
        return False
    # A file with no changed line has its rows only while something points at them.
    if not any(f["added"] or f["removed"] for f in (before, after)):
        return not (before["rows"] and after["rows"]) or was.rows(path) == now.rows(path)
    return was.rows(path) == now.rows(path)


def moved_lines(before, after):
    """(new or edited lines, as [first, last]; the lines after which some were removed), counted in the
    present file."""
    a, b = ([r[3] for r in rows if r[2] is not None] for rows in (before, after))
    lines, removed = [], []
    for _, _, first, last in edits(a, b):
        if first < last:
            lines.append([first + 1, last])
        else:
            removed.append(first)
    return lines, removed


def edits(a, b):
    """Where two lists differ, as (start, end in `a`, start, end in `b`)."""
    top = 0
    while top < min(len(a), len(b)) and a[top] == b[top]:
        top += 1
    end = 0
    while end < min(len(a), len(b)) - top and a[-1 - end] == b[-1 - end]:
        end += 1
    a, b = a[top : len(a) - end], b[top : len(b) - end]
    if not (a or b):
        return
    large = len(a) * len(b) > IN_FULL
    found = SequenceMatcher(None, a, b, autojunk=large).get_opcodes()
    for what, i, j, first, last in found:
        if what == "replace" and large and len(found) > 1:
            # What repeats too often in the whole text can still be told between two places.
            parts = edits(a[i:j], b[first:last])
        else:
            parts = [(0, j - i, 0, last - first)] if what != "equal" else []
        for p, q, r, t in parts:
            yield top + i + p, top + i + q, top + first + r, top + first + t
