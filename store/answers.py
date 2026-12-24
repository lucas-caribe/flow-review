"""One change to what the reviewer added to a review (`flow-review answer`): checked against the
review and applied to its feedback in one write. Each change touches its own entry and leaves the
others as they are."""

from core import placing, ranges, spec
from core.errors import Refused

from . import marks, replies, storage
from .diffs import open_stored, opener

TEXT_MAX = 100_000
RESULTS = ("pass", "fail", None)
GONE = "that comment is not in the review any more: it may have been removed"


def text_of(change, key):
    value = change.get(key)
    if not spec.Checker().is_text(value):
        raise Refused(f'"{key}" must be text')
    if len(value) > TEXT_MAX:
        raise Refused(f'"{key}" is longer than {TEXT_MAX:,} characters')
    return value


def id_of(change, key):
    value = change.get(key)
    if not isinstance(value, str) or not spec.ID.fullmatch(value):
        raise Refused(f'"{key}" must be an id: letters, digits, dots, dashes or underscores')
    return value


def kept_text(value):
    """A field's text as typed; a blank one is empty."""
    return value if value.strip() else ""


def comment_text(change):
    value = text_of(change, "text").strip("\r\n").rstrip()
    if not value.strip():
        raise Refused("a comment needs a text")
    return value


def diff_of(review, change):
    """The stored diff that the change names."""
    found = open_stored(review["id"], change.get("diff"))
    if found is None:
        raise Refused(
            "the review has no such diff: it was updated since this was read; try again on the new one"
        )
    return found


def step_of(review, change):
    """(flow, step) of the review that the change names."""
    flow_id, step_id = id_of(change, "flow"), id_of(change, "step")
    flow = next((f for f in review["flows"] if f["id"] == flow_id), None)
    if flow is None:
        raise Refused(f'the review has no flow "{flow_id}"')
    step = next((s for s in flow["steps"] if s["id"] == step_id), None)
    if step is None:
        raise Refused(f'flow "{flow_id}" has no step "{step_id}"')
    return flow, step


def find_comment(feedback, comment_id):
    return next((c for c in feedback["comments"] if c.get("id") == comment_id), None)


def selection(diff, change):
    """(path, rows) of the rows of `diff` that a change names."""
    path = text_of(change, "file")
    if path not in diff.files:
        raise Refused(f"the review has no file {path}")
    rows = diff.rows(path)
    if not rows:
        raise Refused(f"{path} has no lines to comment on")
    span = change.get("rows")
    if not (
        isinstance(span, list)
        and len(span) == 2
        and all(type(n) is int for n in span)
        and 0 <= span[0] <= span[1] < len(rows)
    ):
        raise Refused(f'"rows" must be [first, last] among the {len(rows)} rows of {path}')
    return path, rows[span[0] : span[1] + 1]


def finder_of(review):
    """What finds code of the review's stored diffs in its present one."""
    review_id = review["id"]
    return placing.Finder(opener(review_id), open_stored(review_id, review["diff"]))


def placed(review, comment):
    """A comment written on an earlier diff of the review: where that code is now, or as it is when it is
    not found."""
    if comment["diff"] == review["diff"]:
        return comment
    found = finder_of(review).comment(comment)
    return {**comment, "diff": review["diff"], **found} if found else comment


def add_comment(review, feedback, change):
    comment_id = id_of(change, "id")
    text = comment_text(change)
    have = find_comment(feedback, comment_id)
    # The same request again: the comment is there, and takes the text sent last.
    if have:
        if have["text"] == text:
            return False
        have.update(text=text, updated=storage.now())
        return True
    diff = diff_of(review, change)
    path, code = selection(diff, change)
    comment = placed(
        review, {"id": comment_id, "diff": diff.id, "file": path, **placing.selected(code)}
    )
    if change.get("flow") is not None or change.get("step") is not None:
        flow, step = step_of(review, change)
        comment["context"] = f"{flow['name']} › {step['label']}"
    stamp = storage.now()
    feedback["comments"].append({**comment, "text": text, "created": stamp, "updated": stamp})
    return True


def edit_comment(review, feedback, change):
    have = find_comment(feedback, id_of(change, "id"))
    if not have:
        raise Refused(GONE)
    text = comment_text(change)
    if have["text"] == text:
        return False
    have.update(text=text, updated=storage.now())
    return True


def remove_comment(review, feedback, change):
    have = find_comment(feedback, id_of(change, "id"))
    if not have:
        raise Refused(GONE)
    feedback["comments"].remove(have)
    replies.forget(feedback, "comment", have["id"])
    return True


def set_overall(review, feedback, change):
    text = kept_text(text_of(change, "text"))
    if feedback["overall"] == text:
        return False
    feedback.update(overall=text, overallUpdated=storage.now())
    return True


def set_test(review, feedback, change):
    test_id = id_of(change, "test")
    test = next((t for t in review["tests"] if t["id"] == test_id), None)
    have = feedback["tests"].get(test_id)
    given = {}
    if "result" in change:
        if change["result"] not in RESULTS:
            raise Refused('"result" must be "pass", "fail" or null')
        given["result"] = change["result"]
    if "note" in change:
        given["note"] = kept_text(text_of(change, "note"))
    if not given:
        raise Refused('a test takes a "result", a "note" or both')
    # A test the review dropped keeps its entry: its note can still be written, not its result.
    if test is None and (have is None or "result" in given):
        raise Refused(f'the review has no test "{test_id}"')
    entry = {"result": None, "note": "", **(have or {}), **given}
    # The diff is the one the result was given on.
    if have is None or "result" in given:
        entry["diff"] = diff_of(review, change).id
    if test:
        entry["title"] = test["title"]
    if have and all(have.get(k) == entry.get(k) for k in ("result", "note", "diff", "title")):
        return False
    if entry["result"] is None and not entry["note"]:
        return feedback["tests"].pop(test_id, None) is not None
    feedback["tests"][test_id] = {**entry, "updated": storage.now()}
    return True


def remove_test(review, feedback, change):
    test_id = id_of(change, "test")
    replies.forget(feedback, "test", test_id)
    return feedback["tests"].pop(test_id, None) is not None


def mark(review, feedback, change):
    flow, step = step_of(review, change)
    diff = diff_of(review, change).id
    if diff != review["diff"]:
        # The review does not know which ranges the step had there.
        return marks.set_step(feedback, flow["id"], step["id"], diff)
    return marks.Marks(review, feedback).mark_step((flow["id"], step["id"]))


def unmark(review, feedback, change):
    flow_id, step_id = id_of(change, "flow"), id_of(change, "step")
    if marks.step_diff(feedback, flow_id, step_id) is None:
        step_of(review, change)
    return marks.Marks(review, feedback).unmark_step((flow_id, step_id))


def ranges_of(change):
    """The ranges a change names, one by its "file" and "rows" or several by its "ranges"."""
    if "ranges" not in change:
        return [change]
    several = change["ranges"]
    if "file" in change or "rows" in change:
        raise Refused('a change of ranges takes "file" and "rows", or "ranges"')
    if not isinstance(several, list) or not several:
        raise Refused('"ranges" must be a list of one or more {"file", "rows"}')
    if any(not isinstance(r, dict) or set(r) != {"file", "rows"} for r in several):
        raise Refused('each of "ranges" is an object with "file" and "rows"')
    return several


def cores_of(review, change):
    """For each range a change names, (its rows, as a mark; the core of the range they are in the review's
    diff). The core is None when the change names an earlier diff and the code is not found."""
    diff = diff_of(review, change)
    finder = finder_of(review)
    found = []
    for item in ranges_of(change):
        path, _ = selection(diff, item)
        named = {"diff": diff.id, "file": path, "rows": item["rows"]}
        now = named if diff.id == review["diff"] else finder.range(named)
        there = now and (now is named or finder.shows(now["file"]))
        found.append((named, ranges.core(finder.now, now) if there else None))
    return found


def range_mark(review, feedback, change):
    on = marks.Marks(review, feedback)
    cores, changed = [], False
    for named, core in cores_of(review, change):
        if core and on.having(core):
            cores.append(core)
        elif named["diff"] == review["diff"]:
            raise Refused(f"no step has a range at rows {named['rows']} of {named['file']}")
        # The review has no such range any more: the mark stays on the code the reader saw.
        elif not any(all(m[k] == named[k] for k in named) for m in feedback["ranges"]):
            feedback["ranges"].append({**named, "at": storage.now()})
            changed = True
    return on.mark_ranges(*cores) or changed


def range_unmark(review, feedback, change):
    found = cores_of(review, change)
    gone = [named for named, _ in found if named["diff"] != review["diff"]]
    kept = [m for m in feedback["ranges"] if not any(all(m[k] == g[k] for k in g) for g in gone)]
    changed = len(kept) != len(feedback["ranges"])
    feedback["ranges"] = kept
    cores = [core for _, core in found if core]
    return marks.Marks(review, feedback).unmark_ranges(*cores) or changed


def place(review_id, asked):
    """Where selected rows of a stored diff are in the review's diff: {diff, file, rows, code}, or None
    when they are not found."""
    fields = ("diff", "file", "rows")
    if not isinstance(asked, dict) or any(k not in fields for k in asked):
        raise Refused(f"the rows to find are an object with: {', '.join(fields)}")
    with storage.reading():
        review = storage.read_review(review_id)
        diff = diff_of(review, asked)
        path, code = selection(diff, asked)
        finder = finder_of(review)
        found = finder.code(diff.id, path, code)
        if found is None:
            return None
        path, rows = found
        span = [rows[0], rows[-1]]
        return {
            "diff": review["diff"],
            "file": path,
            "rows": span,
            "code": finder.now.rows(path)[span[0] : span[1] + 1],
        }


# What each change does, and the fields it takes besides "do".
CHANGES = {
    "comment-add": (add_comment, ("id", "diff", "file", "rows", "flow", "step", "text")),
    "comment-edit": (edit_comment, ("id", "text")),
    "comment-remove": (remove_comment, ("id",)),
    "overall": (set_overall, ("text",)),
    "test": (set_test, ("test", "diff", "result", "note")),
    "test-remove": (remove_test, ("test",)),
    "mark": (mark, ("flow", "step", "diff")),
    "unmark": (unmark, ("flow", "step")),
    "range-mark": (range_mark, ("diff", "file", "rows", "ranges")),
    "range-unmark": (range_unmark, ("diff", "file", "rows", "ranges")),
}


def apply(review_id, change):
    """Applies `change` to the review's feedback; answers whether anything changed."""
    if not isinstance(change, dict) or change.get("do") not in CHANGES:
        raise Refused(f'a change is an object whose "do" is one of: {", ".join(CHANGES)}')
    run, fields = CHANGES[change["do"]]
    unknown = [k for k in change if k != "do" and k not in fields]
    if unknown:
        raise Refused(f'unknown field "{unknown[0]}" (known: {", ".join(fields)})')
    storage.check(review_id)
    with storage.writing():
        review = storage.read_review(review_id)
        feedback = storage.read_feedback(review_id)
        changed = run(review, feedback, change)
        if changed:
            storage.write_feedback(review_id, feedback)
    return changed
