"""Requests for a new review: what Flow Review asked an agent for, until a review is saved with it.
docs/store.md, "Requests", has the rules."""

import datetime
import os
import re

from core import gitdiff
from core.errors import Refused

from . import storage

REQUEST_ID = re.compile(r"r-[0-9a-f]{16}")
# A request this old is removed when another one starts.
KEPT_DAYS = 7
TARGET = ("kind", "chat", "terminal", "handle", "workspace", "agent", "label", "started")


def folder():
    return os.path.join(storage.store(), "requests")


def path_of(request_id):
    if not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
        raise Refused('a request id is "r-" and 16 hex digits')
    return os.path.join(folder(), f"{request_id}.json")


def read(request_id):
    """The request, or None when there is none."""
    path = path_of(request_id)
    return storage.read_json(path) if os.path.lexists(path) else None


def open_request(request_id):
    """The request a review can still be saved with."""
    found = read(request_id)
    if found is None:
        raise Refused(f"there is no request {request_id}: it was dismissed, or it is too old")
    if found.get("review"):
        raise Refused(f"request {request_id} has its review already: {found['review']}")
    return found


def every():
    """Each readable request, newest first."""
    found = []
    if os.path.isdir(folder()):
        for name in os.listdir(folder()):
            if name.endswith(".json") and REQUEST_ID.fullmatch(name[:-5]):
                try:
                    found.append(storage.read_json(os.path.join(folder(), name)))
                except Refused:
                    pass
    found.sort(key=lambda r: (str(r.get("at")), str(r.get("id"))), reverse=True)
    return found


def waiting(roots):
    """The requests of the repositories `roots` that have no review."""
    return [r for r in every() if r.get("root") in roots and not r.get("review")]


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
    old = limit.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    for request in every():
        if str(request.get("at")) < old:
            os.unlink(path_of(request["id"]))


def write(request):
    storage.write_json(path_of(request["id"]), request)


def start(request_id, asked):
    root, base = asked.get("root"), asked.get("base")
    if not isinstance(root, str) or not os.path.isabs(root):
        raise Refused('"root" must be an absolute path')
    if not isinstance(base, str) or not base or base.startswith("-") or len(base) > 1000:
        raise Refused('"base" must be HEAD or a branch')
    to = target_of(asked)
    try:
        root = gitdiff.root_of(root)
    except Refused:
        root = os.path.realpath(root)
    os.makedirs(folder(), mode=0o700, exist_ok=True)
    storage.clean(folder())
    prune()
    if read(request_id) is not None:
        raise Refused(f"{request_id} was sent already")
    write(
        {
            "format": storage.FORMAT,
            "id": request_id,
            "root": root,
            "base": base,
            "at": storage.now(),
            "to": to,
        }
    )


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
    """The agent finished its turn and no review was saved."""
    change(request_id, asked, lambda _: {"ended": True})


def dismiss(request_id, _asked):
    if read(request_id) is not None:
        os.unlink(path_of(request_id))


STEPS = {
    "start": (start, ("root", "base", "to")),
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
    path_of(request_id)
    with storage.lock():
        run(request_id, asked)


def link(request_id, review):
    """Ties a saved review to the request it answers. Answers why it could not, or None: the review is
    saved whatever becomes of the request."""
    try:
        with storage.lock():
            found = open_request(request_id)
            if found.get("root") != review["root"]:
                raise Refused(f"request {request_id} is of {found.get('root')}")
            write({**found, "review": review["id"]})
    except (Refused, OSError) as e:
        return str(e)
    return None
