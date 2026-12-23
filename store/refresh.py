"""Brings a review to the code as it is now: `flow-review refresh`, and the reviewer's part of
`save --update`. Git is read before the store is locked; what the store holds is read again under the
lock, and the work starts over when it changed meanwhile."""

import os

from core import coverage, gitdiff
from core.errors import Refused
from core.placing import Again, Finder, Fresh, moved_feedback, place_comments, place_flows

from . import storage
from .diffs import Stored, opener

TRIES = 5


def base_of(review, ref=None, end=None):
    """(branch, HEAD, commit to compare with) for a review. Uncommitted changes keep comparing with
    the commit they started from; a branch's merge base is worked out again, and so is the end of a
    range of commits. `ref` is another base, `end` another end."""
    root, base = review["root"], review["base"]
    try:
        here = gitdiff.root_of(root) == root
    except Refused:
        here = False
    if not here:
        raise Refused(f"{root}, which review {review['id']} is of, is not a repository any more")
    if ref is not None or end is not None or base["ref"] != "HEAD":
        return gitdiff.resolve(root, ref or base["ref"], end or review.get("headRef"))
    branch, head, _ = gitdiff.resolve(root, "HEAD")
    commit = base["commit"]
    if commit is not None and gitdiff.commit_of(root, commit) is None:
        raise Refused(
            f"the commit review {review['id']} compares with, {commit[:12]}, is not in {root} any more"
        )
    return branch, head, commit


def same_code(stored, root, commit, files):
    """Whether `files`, the change as it is now, is the code of the stored diff. The files it does not
    touch are those the stored diff has."""
    like = {path: dict(f) for path, f in files.items()}
    for path, f in stored.files.items():
        if path not in like:
            if f["status"] != "unchanged":
                return False
            like[path] = gitdiff.unchanged_file(root, commit, path)
            if like[path] is None:
                return False
        elif f["rows"] and not like[path]["rows"]:
            gitdiff.fill_unchanged(root, commit, like[path])
    if len(like) != len(stored.files):
        return False
    return storage.pack_diff(like)[0] == stored.id


def snapshot(review_id):
    """(folder, review, feedback), of the same moment."""
    storage.review_folder(review_id)
    with storage.lock(shared=True):
        folder = storage.review_folder(review_id)
        return folder, storage.read_review(review_id), storage.read_feedback(folder)


def read_code(folder, review):
    """(what git says of the workspace, the diff to place things in): the stored one when the code
    is the same."""
    branch, head, commit = base_of(review)
    files, _ = gitdiff.collect(review["root"], commit, head if "headRef" in review else None)
    about = {"branch": branch, "base": {**review["base"], "commit": commit}, "head": head}
    stored = Stored(folder, review["diff"])
    if same_code(stored, review["root"], commit, files):
        return about, stored
    return about, Fresh(review["root"], commit, files)


def has_changed(review_id):
    """Whether `refresh` would store another diff."""
    folder, review, _ = snapshot(review_id)
    return isinstance(read_code(folder, review)[1], Fresh)


def settle(prepare):
    """Runs what `prepare` answers under the store's lock, and starts over while that raises Again."""
    for _ in range(TRIES):
        work = prepare()
        try:
            with storage.lock():
                return work()
        except Again:
            continue
    raise Refused("the review kept changing while it was read; nothing was changed, try again")


def refresh(review_id):
    """Loads the present code into the review. Answers (review, feedback, whether anything changed)."""

    def prepare():
        folder, review, feedback = snapshot(review_id)
        about, now = read_code(folder, review)
        finder = Finder(opener(folder), now)
        fresh = isinstance(now, Fresh)
        flows = place_flows(finder, review["flows"], review["diff"])
        in_flows = set(finder.used)
        place_comments(finder, feedback["comments"])

        def work():
            if storage.read_review(review_id) != review:
                raise Again
            present = storage.read_feedback(folder)
            finder.used = set(in_flows)
            if fresh:
                now.locked = True
            places = place_comments(finder, present["comments"])
            packed, now_id = None, review["diff"]
            after = {**review, **about, "flows": flows}
            files = now.with_text(finder.used) if fresh else None
            if fresh:
                packed = storage.pack_diff(files)
                now_id = packed[0]
            if fresh or flows != review["flows"]:
                after["coverage"] = measured(now, files, flows)
            moved = moved_feedback(finder, present, places, now_id, review, flows)
            after, changed = storage.replace(folder, review, after, packed, present, moved)
            return after, moved, changed

        return work

    return settle(prepare)


def measured(now, files, flows):
    """The coverage of references that are all in `files`, or in the stored diff `now`."""
    if files is None:
        files = {p: {**f, "rows": now.rows(p), "source": None} for p, f in now.files.items()}
    return coverage.measure(None, None, files, flows)[0]


def update(review_id, review, files):
    """Replaces what the agent wrote in a review, and its diff. The reviewer's comments and marks are
    placed in the new one. A feedback.json that cannot be read is left as it is. An archived review
    comes back to the list."""
    commit = review["base"]["commit"]

    def prepare():
        folder, before, feedback = readable(review_id)
        now = Fresh(review["root"], commit, files)
        finder = Finder(opener(folder), now)
        if feedback:
            # What this reads from git is kept for the same work under the lock.
            places = place_comments(finder, feedback["comments"])
            moved_feedback(finder, feedback, places, "", before, review["flows"])
        taken = {r["file"] for f in review["flows"] for s in f["steps"] for r in s["refs"]}

        def work():
            before, present = read_both(folder)
            finder.used = set(taken)
            now.locked = True
            places = place_comments(finder, present["comments"]) if present else []
            packed = storage.pack_diff(now.with_text(finder.used))
            moved = present
            if present:
                moved = moved_feedback(finder, present, places, packed[0], before, review["flows"])
            # A save outside a session says nothing of who wrote the review.
            kept = ("format", "id", "created", "session")
            head = {k: before[k] for k in kept if k in before}
            after = {**head, "updated": before["updated"], "diff": packed[0], **review}
            stored = storage.replace(folder, before, after, packed, present, moved, always=True)[0]
            storage.bring_back(folder)
            return stored

        return work

    return settle(prepare)


def readable(review_id):
    """`snapshot`, with None for a feedback that cannot be read."""
    with storage.lock(shared=True):
        folder = storage.review_folder(review_id)
        return folder, *read_both(folder)


def read_both(folder):
    review = storage.read_json(os.path.join(folder, "review.json"))
    try:
        return review, storage.read_feedback(folder)
    except Refused:
        return review, None
