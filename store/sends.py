"""What was sent to an agent. A send stores the text the agent reads, so what it prints later is what
the reviewer saw, whatever became of the comments since. docs/store.md, "Sends", has the rules."""

import hashlib
import os
import re

from core import feedback
from core.errors import Refused

from . import storage
from .launcher import command

SEND_ID = re.compile(r"s-[0-9a-f]{8,32}")
# A send that went; `sending` is on its way, the others may have arrived.
WENT = ("delivered", "pending")
OUTCOMES = (*WENT, "unconfirmed", "unknown")
FAILED = "failed"
SCOPES = ("new", "all")
TARGET = ("kind", "chat", "terminal", "handle", "workspace", "agent", "label", "started")


def text_file(folder, send_id):
    return os.path.join(folder, "sends", f"{send_id}.md")


def version(entry):
    return entry.get("updated", "")


def went(feedback_, kind, key, present):
    """Whether a send that went holds this version of a comment, a test or the overall note."""
    for send in feedback_["sends"]:
        if send.get("outcome") in WENT:
            held = send.get(kind) if key is None else (send.get(kind) or {}).get(key)
            if held is not None and held == present:
                return True
    return False


def chosen(review, answers, scope):
    """(what goes, the version of each part of it): all comments, failed tests and the overall note, or
    only what no send that went holds as it is now."""
    found = feedback.gather(review, answers)
    every = scope == "all"
    comments = [
        c
        for c in found["comments"]
        if every or not went(answers, "comments", c.get("id"), version(c))
    ]
    tests = [
        t
        for t in found["failedTests"]
        if every or not went(answers, "tests", t["id"], version(answers["tests"][t["id"]]))
    ]
    note = found["overall"].strip()
    noted = answers["overallUpdated"]
    if not every and note and went(answers, "overall", None, noted):
        note = ""
    versions = {
        "comments": {c["id"]: version(c) for c in comments if c.get("id")},
        "tests": {t["id"]: version(answers["tests"][t["id"]]) for t in tests},
    }
    if note:
        versions["overall"] = noted
    return {"overall": note, "comments": comments, "failedTests": tests}, versions


def view(review, answers, scope):
    """One scope of a send as its preview shows it. `key` changes with what it holds."""
    found, versions = chosen(review, answers, scope)
    if not (found["comments"] or found["failedTests"] or found["overall"]):
        return {"key": "", "text": "", "comments": 0, "tests": 0, "note": False}, versions
    text = feedback.prompt(review, found, command())
    digest = hashlib.sha256(storage.dumps([text, versions]).encode())
    return {
        "key": digest.hexdigest()[:32],
        "text": text,
        "comments": len(found["comments"]),
        "tests": len(found["failedTests"]),
        "note": bool(found["overall"]),
    }, versions


def preview(review_id):
    """{new, all}: what a send of each scope would hold now."""
    _, review, _, answers = storage.read_whole(review_id)
    return {scope: view(review, answers, scope)[0] for scope in SCOPES}


def send_id_of(asked):
    value = asked.get("send")
    if not isinstance(value, str) or not SEND_ID.fullmatch(value):
        raise Refused('"send" must be a send id: "s-" and 8 to 32 hex digits')
    return value


def target_of(asked):
    """Who a send goes to: short texts, and `started` for a new agent."""
    to = asked.get("to")
    if not isinstance(to, dict) or to.get("kind") not in ("chat", "terminal"):
        raise Refused('"to" must be an object whose "kind" is "chat" or "terminal"')
    for key, value in to.items():
        kind = bool if key == "started" else str
        if key not in TARGET or not isinstance(value, kind) or (kind is str and len(value) > 1000):
            raise Refused(f'"{key}" in "to" is not one of its fields, or is malformed')
    return to


def write(folder, answers):
    storage.write_json(os.path.join(folder, "feedback.json"), answers)


def drop_texts(folder, answers):
    """Removes the stored texts that no send names."""
    texts = os.path.join(folder, "sends")
    storage.clean(texts)
    named = {f"{s.get('id')}.md" for s in answers["sends"]}
    if os.path.isdir(texts):
        for name in os.listdir(texts):
            if name not in named:
                os.unlink(os.path.join(texts, name))


def start(review_id, asked):
    """Stores a send before it goes: its text, then its record as `sending`. Answers whether it was
    stored: not when the preview it names is not what the review holds now."""
    send_id, to, scope = send_id_of(asked), target_of(asked), asked.get("scope")
    if scope not in SCOPES:
        raise Refused('"scope" must be "new" or "all"')
    storage.review_folder(review_id)
    with storage.lock():
        folder = storage.review_folder(review_id)
        review = storage.read_review(review_id)
        answers = storage.read_feedback(folder)
        if any(s.get("id") == send_id for s in answers["sends"]):
            raise Refused(f"{send_id} was sent already")
        now, versions = view(review, answers, scope)
        if not now["key"] or now["key"] != asked.get("key"):
            return False
        drop_texts(folder, answers)
        os.makedirs(os.path.join(folder, "sends"), mode=0o700, exist_ok=True)
        storage.write_text(text_file(folder, send_id), now["text"])
        answers["sends"].append(
            {"id": send_id, "at": storage.now(), "outcome": "sending", "to": to, **versions}
        )
        write(folder, answers)
    return True


def finish(review_id, asked):
    """Records what became of a send. One that failed is taken out, with its text."""
    send_id, outcome = send_id_of(asked), asked.get("outcome")
    if outcome not in (*OUTCOMES, FAILED):
        raise Refused(f'"outcome" must be one of: {", ".join((*OUTCOMES, FAILED))}')
    to = target_of(asked) if "to" in asked else None
    storage.review_folder(review_id)
    with storage.lock():
        folder = storage.review_folder(review_id)
        answers = storage.read_feedback(folder)
        send = next((s for s in answers["sends"] if s.get("id") == send_id), None)
        if send is None:
            raise Refused(f"review {review_id} has no send {send_id}")
        if outcome == FAILED:
            answers["sends"].remove(send)
        else:
            send.update({"outcome": outcome, **({"to": to} if to else {})})
        write(folder, answers)
        drop_texts(folder, answers)
    return True


STEPS = {
    "start": (start, ("send", "scope", "key", "to")),
    "finish": (finish, ("send", "outcome", "to")),
}


def apply(review_id, asked):
    if not isinstance(asked, dict) or asked.get("do") not in STEPS:
        raise Refused(f'a send is an object whose "do" is one of: {", ".join(STEPS)}')
    run, fields = STEPS[asked["do"]]
    unknown = [k for k in asked if k != "do" and k not in fields]
    if unknown:
        raise Refused(f'unknown field "{unknown[0]}" (known: {", ".join(fields)})')
    return run(review_id, asked)


def text(review_id, send_id):
    """The text of a send, as its preview showed it."""
    send_id = send_id_of({"send": send_id})
    storage.review_folder(review_id)
    with storage.lock(shared=True):
        try:
            with open(
                text_file(storage.review_folder(review_id), send_id), encoding="utf-8", newline=""
            ) as f:
                return f.read()
        except FileNotFoundError:
            raise Refused(f"review {review_id} has no send {send_id}") from None
