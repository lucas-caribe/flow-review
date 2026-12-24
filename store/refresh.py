"""Brings a review to the code as it is now: `flow-review refresh`, and the reviewer's part of
`save --update`. Git is read before the write starts; what the store holds is read again in it, and
the work starts over when it changed meanwhile."""

from core import coverage, gitdiff, spec
from core.errors import Refused
from core.placing import (
    Again,
    Finder,
    Fresh,
    moved_feedback,
    place_comments,
    place_flows,
    place_ranges,
)

from . import storage, todo
from .diffs import open_stored, opener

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
    """(review, its stored diff, feedback), of the same moment."""
    with storage.reading():
        review = storage.read_review(review_id)
        return review, open_stored(review_id, review["diff"]), storage.read_feedback(review_id)


def read_code(review, stored):
    """(what git says of the workspace, the diff to place things in): the stored one when the code
    is the same."""
    branch, head, commit = base_of(review)
    files, _ = gitdiff.collect(review["root"], commit, head if "headRef" in review else None)
    about = {"branch": branch, "base": {**review["base"], "commit": commit}, "head": head}
    if same_code(stored, review["root"], commit, files):
        return about, stored
    return about, Fresh(review["root"], commit, files)


def refuse_finished(review_id):
    """A finished review keeps the code it was finished with."""
    if storage.is_finished(review_id):
        raise Refused(
            f"review {review_id} is finished, and keeps the code it was finished with; nothing was changed."
            f" `flow-review reopen {review_id}` opens it again, when the user wants it to follow the code"
        )


def has_changed(review_id):
    """Whether `refresh` would store another diff. Never for a finished review, which it refuses."""
    if storage.is_finished(review_id):
        return False
    review, stored, _ = snapshot(review_id)
    return isinstance(read_code(review, stored)[1], Fresh)


def settle(prepare):
    """Runs what `prepare` answers in one write of the store, and starts over while either raises Again."""
    for _ in range(TRIES):
        try:
            work = prepare()
            with storage.writing():
                return work()
        except Again:
            continue
    raise Refused("the review kept changing while it was read; nothing was changed, try again")


def refresh(review_id):
    """Loads the present code into the review. Answers (review, feedback, whether anything changed)."""

    def prepare():
        review, stored, feedback = snapshot(review_id)
        refuse_finished(review_id)
        about, now = read_code(review, stored)
        finder = Finder(opener(review_id), now)
        fresh = isinstance(now, Fresh)
        flows = place_flows(finder, review["flows"], review["diff"])
        in_flows = set(finder.used)
        place_comments(finder, feedback["comments"])
        place_ranges(finder, feedback["ranges"], "")

        def work():
            if storage.read_review(review_id) != review:
                raise Again
            refuse_finished(review_id)
            present = storage.read_feedback(review_id)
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
            after, changed = storage.replace(review, after, packed, present, moved)
            return after, moved, changed

        return work

    return settle(prepare)


def measured(now, files, flows):
    """The coverage of references that are all in `files`, or in the stored diff `now`."""
    if files is None:
        files = {p: {**f, "rows": now.rows(p), "source": None} for p, f in now.files.items()}
    return coverage.measure(None, None, files, flows)[0]


def joined(review, part, commit, files):
    """(the review with what `part` holds in the place of its own, problems). The flows that stay go
    where their code is in `files`, and one whose code is not there is a problem."""
    given = {f.get("id") for f in spec.listed(part, "flows") if isinstance(f.get("id"), str)}
    stay = [f for f in review["flows"] if f["id"] not in given]
    now = Fresh(review["root"], commit, {path: dict(f) for path, f in files.items()})
    placed = place_flows(Finder(opener(review["id"]), now), stay, review["diff"])
    problems = []
    for flow in placed:
        for step in flow["steps"]:
            lost = dict.fromkeys(r["file"] for r in step["refs"] if "diff" in r)
            step["refs"] = [r for r in step["refs"] if "diff" not in r]
            problems += [
                f"flow {flow['id']}, step {step['id']}: a ref to {path} is outdated; run `refresh`, and put"
                " this flow in the file too, with its lines in the present code"
                for path in lost
            ]
    moved = {f["id"]: f for f in placed}
    whole = {**review, "flows": [moved.get(f["id"], f) for f in review["flows"]]}
    return spec.merged(whole, part), problems


def update(review_id, write, beside):
    """Replaces what the agent wrote in a review, and its diff. `write` takes the stored review and answers
    (the new one, the files of its diff); it runs again when the review changed meanwhile. The reviewer's
    comments and marks are placed in the new one. Malformed feedback is left as it is. A finished review
    is open again. `beside` takes the stored review, as a part of the same write. Answers (the
    review, what `todo.split` says of its lines in no flow)."""

    def prepare():
        with storage.reading():
            before, feedback = read_both(review_id)
            was = open_stored(review_id, before["written"])
        review, files = write(before)
        now = Fresh(review["root"], review["base"]["commit"], files)
        left_out = todo.split(was, now, review["coverage"]["leftOut"])
        finder = Finder(opener(review_id), now)
        if feedback:
            # What this reads from git is kept for the same work in the write.
            places = place_comments(finder, feedback["comments"])
            moved_feedback(finder, feedback, places, "", before, review["flows"])
        taken = {r["file"] for f in review["flows"] for s in f["steps"] for r in s["refs"]}

        def work():
            found, present = read_both(review_id)
            if found != before:
                raise Again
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
            diff = {"diff": packed[0], "written": packed[0]}
            after = {**head, "updated": before["updated"], **diff, **review}
            stored = storage.replace(before, after, packed, present, moved, always=True)[0]
            storage.bring_back(review_id)
            beside(stored)
            return stored, left_out

        return work

    return settle(prepare)


def read_both(review_id):
    """(review, feedback), with None for a feedback whose text is malformed or in a later format. When
    the database does not give the text, that is refused."""
    review = storage.read_review(review_id)
    text = storage.field(review_id, "feedback", "body")
    try:
        return review, storage.parse_feedback(review_id, text)
    except Refused:
        return review, None
