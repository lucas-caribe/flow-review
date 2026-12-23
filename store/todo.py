"""What an update of a review has to look at, once the present code is loaded: `flow-review todo`. The code
the agent wrote the review for is the diff `written`, which every refresh leaves in the store."""

from difflib import SequenceMatcher

from core.errors import Refused
from core.placing import Again

from . import storage
from .diffs import open_stored

# What says of a file, beside its rows, how it changed.
ABOUT = ("old", "status", "oldMode", "newMode", "binary", "noFinalNewline")


def read(review_id):
    """(review, outdated steps, changed lines in no flow, how many more of those there are in files that
    are as they were, changed files)."""
    with storage.reading():
        review = storage.read_review(review_id)
        now = open_stored(review_id, review["diff"])
        was = now
        if review["written"] != review["diff"]:
            was = open_stored(review_id, review["written"])
        try:
            files = changed_files(was, now) if was is not now else []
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
    changed = {f["path"] for f in files}
    left_out = review["coverage"]["leftOut"]
    fresh = [r for r in left_out if r["file"] in changed]
    return review, outdated, fresh, len(left_out) - len(fresh), files


def changed_files(was, now):
    """The files whose change is not what it was, by path."""
    out = []
    for path in sorted({*was.files, *now.files}):
        before, after = was.files.get(path), now.files.get(path)
        there = [f for f in (before, after) if f and f["status"] != "unchanged"]
        if not there or (before and after and same(was, now, path)):
            continue
        entry = {"path": path, "file": after, "lines": [], "removed": []}
        if after is None or after["status"] == "unchanged":
            entry["file"] = None
        elif before is None:
            last = max((r[2] for r in now.rows(path) if r[2]), default=0)
            entry["lines"] = [[1, last]] if last else []
        else:
            entry["lines"], entry["removed"] = moved_lines(was.rows(path), now.rows(path))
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
    top = 0
    while top < min(len(a), len(b)) and a[top] == b[top]:
        top += 1
    end = 0
    while end < min(len(a), len(b)) - top and a[-1 - end] == b[-1 - end]:
        end += 1
    a, b = a[top : len(a) - end], b[top : len(b) - end]
    lines, removed = [], []
    for what, _, _, first, last in SequenceMatcher(None, a, b).get_opcodes():
        if what in ("replace", "insert"):
            lines.append([top + first + 1, top + last])
        elif what == "delete":
            removed.append(top + first)
    return lines, removed
