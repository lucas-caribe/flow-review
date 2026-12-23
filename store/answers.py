"""One change to what the reviewer added to a review (`flow-review answer`): checked against the
review, applied to feedback.json under the store's exclusive lock. Each change touches its own entry
and leaves the others as they are."""

import os

from core import placing, spec
from core.errors import Refused

from . import storage
from .diffs import Stored, opener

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


def diff_of(folder, change):
    value = change.get("diff")
    if (
        not isinstance(value, str)
        or not storage.DIFF_ID.fullmatch(value)
        or not os.path.isdir(storage.diff_folder(folder, value))
    ):
        raise Refused(
            "the review has no such diff: it was updated since this was read; try again on the new one"
        )
    return value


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


def stored_rows(folder, diff, path):
    base = storage.diff_folder(folder, diff)
    index = storage.read_json(os.path.join(base, "index.json"))
    file = next((f for f in index["files"] if f["path"] == path), None)
    if file is None:
        raise Refused(f"the review has no file {path}")
    if not file["rows"]:
        raise Refused(f"{path} has no lines to comment on")
    return storage.read_list(os.path.join(base, file["rows"]))


def find_comment(feedback, comment_id):
    return next((c for c in feedback["comments"] if c.get("id") == comment_id), None)


def selection(folder, change):
    """(diff, path, rows) of the rows a change names."""
    diff = diff_of(folder, change)
    path = text_of(change, "file")
    rows = stored_rows(folder, diff, path)
    span = change.get("rows")
    if not (
        isinstance(span, list)
        and len(span) == 2
        and all(type(n) is int for n in span)
        and 0 <= span[0] <= span[1] < len(rows)
    ):
        raise Refused(f'"rows" must be [first, last] among the {len(rows)} rows of {path}')
    return diff, path, rows[span[0] : span[1] + 1]


def add_comment(folder, review, feedback, change):
    comment_id = id_of(change, "id")
    text = comment_text(change)
    have = find_comment(feedback, comment_id)
    # The same request again: the comment is there, and takes the text sent last.
    if have:
        if have["text"] == text:
            return False
        have.update(text=text, updated=storage.now())
        return True
    diff, path, code = selection(folder, change)
    comment = {"id": comment_id, "diff": diff, "file": path, **placing.selected(code)}
    if diff != review["diff"]:
        # Written on the code of before: it goes where that code is now.
        found = placing.Finder(opener(folder), Stored(folder, review["diff"])).comment(comment)
        comment.update({"diff": review["diff"], **found} if found else {})
    if change.get("flow") is not None or change.get("step") is not None:
        flow, step = step_of(review, change)
        comment["context"] = f"{flow['name']} › {step['label']}"
    stamp = storage.now()
    feedback["comments"].append({**comment, "text": text, "created": stamp, "updated": stamp})
    return True


def edit_comment(folder, review, feedback, change):
    have = find_comment(feedback, id_of(change, "id"))
    if not have:
        raise Refused(GONE)
    text = comment_text(change)
    if have["text"] == text:
        return False
    have.update(text=text, updated=storage.now())
    return True


def remove_comment(folder, review, feedback, change):
    have = find_comment(feedback, id_of(change, "id"))
    if not have:
        raise Refused(GONE)
    feedback["comments"].remove(have)
    return True


def set_overall(folder, review, feedback, change):
    text = kept_text(text_of(change, "text"))
    if feedback["overall"] == text:
        return False
    feedback.update(overall=text, overallUpdated=storage.now())
    return True


def set_test(folder, review, feedback, change):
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
        entry["diff"] = diff_of(folder, change)
    if test:
        entry["title"] = test["title"]
    if have and all(have.get(k) == entry.get(k) for k in ("result", "note", "diff", "title")):
        return False
    if entry["result"] is None and not entry["note"]:
        return feedback["tests"].pop(test_id, None) is not None
    feedback["tests"][test_id] = {**entry, "updated": storage.now()}
    return True


def remove_test(folder, review, feedback, change):
    return feedback["tests"].pop(id_of(change, "test"), None) is not None


def mark(folder, review, feedback, change):
    flow, step = step_of(review, change)
    diff = diff_of(folder, change)
    steps = feedback["reviewed"].setdefault(flow["id"], {})
    if steps.get(step["id"], {}).get("diff") == diff:
        return False
    steps[step["id"]] = {"diff": diff, "at": storage.now()}
    return True


def unmark(folder, review, feedback, change):
    flow_id, step_id = id_of(change, "flow"), id_of(change, "step")
    steps = feedback["reviewed"].get(flow_id, {})
    if step_id not in steps:
        step_of(review, change)
        return False
    del steps[step_id]
    if not steps:
        del feedback["reviewed"][flow_id]
    return True


def place(review_id, asked):
    """Where selected rows of a stored diff are in the review's diff: {diff, file, rows, code}, or None
    when they are not found."""
    fields = ("diff", "file", "rows")
    if not isinstance(asked, dict) or any(k not in fields for k in asked):
        raise Refused(f"the rows to find are an object with: {', '.join(fields)}")
    storage.review_folder(review_id)
    with storage.lock(shared=True):
        folder = storage.review_folder(review_id)
        diff, path, code = selection(folder, asked)
        now = Stored(folder, storage.read_review(review_id)["diff"])
        found = placing.Finder(opener(folder), now).code(diff, path, code)
        if found is None:
            return None
        path, rows = found
        span = [rows[0], rows[-1]]
        return {
            "diff": now.id,
            "file": path,
            "rows": span,
            "code": now.rows(path)[span[0] : span[1] + 1],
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
}


def apply(review_id, change):
    """Applies `change` to the review's feedback; answers whether anything changed."""
    if not isinstance(change, dict) or change.get("do") not in CHANGES:
        raise Refused(f'a change is an object whose "do" is one of: {", ".join(CHANGES)}')
    run, fields = CHANGES[change["do"]]
    unknown = [k for k in change if k != "do" and k not in fields]
    if unknown:
        raise Refused(f'unknown field "{unknown[0]}" (known: {", ".join(fields)})')
    storage.review_folder(review_id)
    with storage.lock():
        folder = storage.review_folder(review_id)
        review = storage.read_review(review_id)
        feedback = storage.read_feedback(folder)
        changed = run(folder, review, feedback, change)
        if changed:
            storage.clean(folder)
            storage.write_json(os.path.join(folder, "feedback.json"), feedback)
    return changed
