"""Requests for a new review or an update of one: what Flow Review asked an agent for, until a review is
saved with it.
docs/store.md, "Requests", has the rules."""

import datetime
import os
import re

from core import gitdiff, shell
from core.errors import Refused

from . import storage

REQUEST_ID = re.compile(r"r-[0-9a-f]{16}")
# A request this old is removed when another one starts.
KEPT_DAYS = 7
TARGET = ("kind", "chat", "terminal", "handle", "workspace", "agent", "label", "started")


def check_id(request_id):
    if not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
        raise Refused('a request id is "r-" and 16 hex digits')


def read(request_id):
    """The request, or None when there is none."""
    check_id(request_id)
    found = storage.query("SELECT body FROM requests WHERE id = ?", request_id)
    return storage.parse(found[0][0], f"request {request_id}") if found else None


def open_request(request_id):
    """The request a review can still be saved with."""
    found = read(request_id)
    if found is None:
        raise Refused(
            f"there is no request {request_id}: it was dismissed, its review was deleted, or it is too old"
        )
    if found.get("review"):
        raise Refused(f"request {request_id} has its review already: {found['review']}")
    return found


def waiting(roots):
    """The requests of the repositories `roots` that have no review, newest first."""
    found = storage.query(
        f"SELECT id, body FROM requests WHERE root IN ({', '.join('?' * len(roots))})"
        " AND review IS NULL ORDER BY at DESC, id DESC",
        *roots,
    )
    return [storage.parse(body, f"request {request_id}") for request_id, body in found]


def updates_of(review_id):
    """The requests to update a review."""
    found = storage.query("SELECT id, body FROM requests")
    parsed = [storage.parse(body, f"request {request_id}") for request_id, body in found]
    return [r for r in parsed if r.get("update") == review_id]


def answered():
    """The updates that were asked for and saved."""
    found = storage.query("SELECT id, body FROM requests WHERE review IS NOT NULL ORDER BY id")
    parsed = [storage.parse(body, f"request {request_id}") for request_id, body in found]
    return [{"id": r["id"], "review": r["review"]} for r in parsed if r.get("update")]


def forget(review_id):
    """The review is deleted: nothing is left to update. Part of that write."""
    for request in updates_of(review_id):
        storage.execute("DELETE FROM requests WHERE id = ?", request["id"])


def check_save(request_id, review_id):
    """Refuses to save anything but the update of the review that a request names. `review_id` is the
    review being updated, None for a new one."""
    wanted = (read(request_id) or {}).get("update")
    if wanted and wanted != review_id:
        raise Refused(
            f"request {request_id} asks for an update of review {wanted}: save it with --update {wanted}"
        )


def target_of(asked):
    to = asked.get("to")
    if not isinstance(to, dict) or to.get("kind") not in ("chat", "terminal"):
        raise Refused('"to" must be an object whose "kind" is "chat" or "terminal"')
    for key, value in to.items():
        kind = bool if key == "started" else str
        if key not in TARGET or not isinstance(value, kind) or (kind is str and len(value) > 1000):
            raise Refused(f'"{key}" in "to" is not one of its fields, or is malformed')
    return to


def prune():
    limit = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=KEPT_DAYS)
    storage.execute("DELETE FROM requests WHERE at < ?", limit.strftime("%Y-%m-%dT%H:%M:%S.000Z"))


def write(request):
    storage.execute(
        "INSERT OR REPLACE INTO requests (id, root, at, review, body) VALUES (?, ?, ?, ?, ?)",
        request["id"],
        request["root"],
        request["at"],
        request.get("review"),
        storage.dumps(request),
    )
    storage.changed(storage.REVIEWS)


def is_ref(value):
    """Whether `value` can name a branch or commit: git would read one that starts with a dash as an option,
    and the guide prints it on one line."""
    if not isinstance(value, str) or not value or value.startswith("-") or len(value) > 1000:
        return False
    return not any(ord(c) < 32 or ord(c) == 127 for c in value)


def start(request_id, asked):
    if "update" in asked:
        return start_update(request_id, asked)
    root, base, head = asked.get("root"), asked.get("base"), asked.get("head")
    if not isinstance(root, str) or not os.path.isabs(root):
        raise Refused('"root" must be an absolute path')
    if not is_ref(base):
        raise Refused('"base" must be HEAD, a branch or a commit')
    if "head" in asked:
        if not is_ref(head):
            raise Refused('"head" must be a branch or a commit')
        if base == "HEAD":
            raise Refused('"base" must be a branch or a commit when there is a "head"')
    to = target_of(asked)
    try:
        root = gitdiff.root_of(root)
    except Refused:
        root = os.path.realpath(root)
    # What the guide could not print is refused here, before an agent is sent to it.
    shell.path_word(root)
    for ref in filter(None, (base, head)):
        shell.word(ref)
    add(request_id, {"root": root, "base": base, **({"head": head} if head else {})}, to)


def add(request_id, about, to):
    prune()
    if read(request_id) is not None:
        raise Refused(f"{request_id} was sent already")
    head = {"format": storage.FORMAT, "id": request_id}
    write({**head, **about, "at": storage.now(), "to": to})


def start_update(request_id, asked):
    """An update of a review, one at a time. It takes the place of one that ended with nothing saved."""
    review_id, to = asked["update"], target_of(asked)
    if any(k in asked for k in ("root", "base", "head")):
        raise Refused('an update has the "root", "base" and "head" of its review')
    if not isinstance(review_id, str):
        raise Refused('"update" must be the id of a review')
    review = storage.read_review(review_id)
    for other in updates_of(review_id):
        if other.get("review"):
            continue
        if not other.get("ended"):
            raise Refused(f"an agent is already updating review {review_id}")
        storage.execute("DELETE FROM requests WHERE id = ?", other["id"])
    shell.path_word(review["root"])
    head = {"head": review["headRef"]} if review.get("headRef") else {}
    about = {"root": review["root"], "base": review["base"]["ref"], **head, "update": review_id}
    add(request_id, about, to)


def change(request_id, asked, fields):
    found = read(request_id)
    if found is None:
        return
    write({**found, **fields(asked)})


def finish(request_id, asked):
    """Records who took a request. One that failed is removed."""
    if asked.get("failed"):
        dismiss(request_id, asked)
    elif "to" in asked:
        change(request_id, asked, lambda a: {"to": target_of(a)})


def end(request_id, asked):
    """The agent finished its turn and nothing was saved."""
    change(request_id, asked, lambda _: {"ended": True})


def dismiss(request_id, _asked):
    if storage.execute("DELETE FROM requests WHERE id = ?", request_id):
        storage.changed(storage.REVIEWS)


STEPS = {
    "start": (start, ("root", "base", "head", "update", "to")),
    "finish": (finish, ("to", "failed")),
    "end": (end, ()),
    "dismiss": (dismiss, ()),
}


def apply(asked):
    if not isinstance(asked, dict) or asked.get("do") not in STEPS:
        raise Refused(f'a request step is an object whose "do" is one of: {", ".join(STEPS)}')
    run, fields = STEPS[asked["do"]]
    unknown = [k for k in asked if k not in ("do", "id", *fields)]
    if unknown:
        raise Refused(f'unknown field "{unknown[0]}" (known: {", ".join(("id", *fields))})')
    request_id = asked.get("id")
    check_id(request_id)
    with storage.writing():
        run(request_id, asked)


def link(request_id, review):
    """Ties a saved review to the request it answers. Answers why it could not, or None: the review is
    saved whatever becomes of the request."""
    try:
        with storage.writing():
            found = open_request(request_id)
            if found.get("root") != review["root"]:
                raise Refused(f"request {request_id} is of {found.get('root')}")
            write({**found, "review": review["id"]})
    except (Refused, OSError) as e:
        return str(e)
    return None
