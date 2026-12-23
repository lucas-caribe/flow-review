"""What an agent answers to the reviewer's comments and failed tests (`flow-review reply`).
docs/store.md, "Replies", has the rules."""

from core import spec
from core.errors import Refused

from . import sends, storage

STATUSES = ("fixed", "replied", "question")
FIELDS = ("n", "comment", "test", "status", "text", "remove")
NAMES = ("n", "comment", "test")
TEXT_MAX = 10_000


def target_of(review, feedback, send, item):
    """(kind, id, the `updated` of what it answers) of the comment or test `item` names. The last is
    None for a test that has not failed."""
    named = [k for k in NAMES if k in item]
    if len(named) != 1:
        raise Refused(f"name what it answers with one of: {', '.join(NAMES)}")
    kind, key = named[0], item[named[0]]
    if kind == "n":
        kind, key = numbered(send, key)
    elif not isinstance(key, str):
        raise Refused(f'"{kind}" must be the id of a {kind}')
    return kind, key, version_of(review, feedback, send, kind, key)


def numbered(send, number):
    """(kind, id) of a number in the text of a send."""
    if send is None:
        raise Refused(
            "a number means nothing without the send it is from: give --send, or name the"
            ' "comment" or "test" by its id'
        )
    known = send.get("numbers", {})
    name = str(number) if type(number) in (int, str) else ""
    if name not in known:
        raise Refused(f"{send['id']} has no such number (it has {', '.join(known) or 'none'})")
    return "test" if name.startswith("F") else "comment", known[name]


def version_of(review, feedback, send, kind, key):
    """The `updated` of the text that is answered: as the send held it, or as it is now."""
    if send and key not in send[f"{kind}s"]:
        raise Refused(f'{send["id"]} does not hold the {kind} "{key}"')
    if kind == "comment":
        have = next((c for c in feedback["comments"] if c.get("id") == key), None)
        if have is None:
            raise Refused(f'the review has no comment "{key}": the reviewer may have removed it')
        return send["comments"][key] if send else have.get("updated", "")
    entry = feedback["tests"].get(key)
    if entry is None and not any(t["id"] == key for t in review["tests"]):
        raise Refused(f'the review has no test "{key}"')
    if send:
        return send["tests"][key]
    return entry.get("updated", "") if entry and entry.get("result") == "fail" else None


def checked(item):
    """The status and text of a reply."""
    status, text = item.get("status"), item.get("text")
    if status not in STATUSES:
        raise Refused(f'"status" must be one of: {", ".join(STATUSES)}')
    if not spec.Checker().is_text(text) or not text.strip():
        raise Refused('it needs a "text"')
    text = text.strip()
    if len(text.splitlines()) > 1:
        raise Refused('"text" must be one line')
    if len(text) > TEXT_MAX:
        raise Refused(f'"text" is longer than {TEXT_MAX:,} characters')
    return {"status": status, "text": text}


def put(feedback, send, target, said):
    """Stores a reply. One to the same text of the same comment or test is replaced."""
    kind, key, of = target
    if of is None:
        raise Refused(f'the test "{key}" has not failed')
    reply = {kind: key, "of": of, **said, **({"send": send["id"]} if send else {})}
    for i, have in enumerate(feedback["replies"]):
        if have.get(kind) == key and have["of"] == of:
            if {k: v for k, v in have.items() if k != "at"} == reply:
                return False
            del feedback["replies"][i]
            break
    feedback["replies"].append({**reply, "at": storage.now()})
    return True


def take(feedback, send, target):
    """Removes the reply to what a send held; without a send, the last one to the comment or test."""
    kind, key, of = target
    for i in reversed(range(len(feedback["replies"]))):
        have = feedback["replies"][i]
        if have.get(kind) == key and (send is None or have["of"] == of):
            del feedback["replies"][i]
            return True
    return False


def forget(feedback, kind, key):
    """Drops the replies to a comment or test that is removed."""
    feedback["replies"] = [r for r in feedback["replies"] if r.get(kind) != key]


def unanswered(review, feedback, send):
    """The numbers of a send that have no reply and can take one."""
    out = []
    for number in send.get("numbers", {}):
        try:
            kind, key, of = target_of(review, feedback, send, {"n": number})
        except Refused:
            continue
        if not any(r.get(kind) == key and r["of"] == of for r in feedback["replies"]):
            out.append(number)
    return out


def apply_one(review, feedback, send, item, seen):
    if not isinstance(item, dict):
        raise Refused("it must be an object")
    unknown = [k for k in item if k not in FIELDS]
    if unknown:
        raise Refused(f'unknown field "{unknown[0]}" (known: {", ".join(FIELDS)})')
    target = target_of(review, feedback, send, item)
    if target[:2] in seen:
        raise Refused(f"it is the second one to the {target[0]} {target[1]}")
    seen.add(target[:2])
    if "remove" not in item:
        return put(feedback, send, target, checked(item))
    if item["remove"] is not True or "status" in item or "text" in item:
        raise Refused('"remove" is true, and goes without a "status" and a "text"')
    return take(feedback, send, target)


def apply(review_id, items, send_id=None):
    """Applies a list of replies, all or none. Answers (whether anything changed, the numbers of the
    send that have no reply)."""
    if not isinstance(items, list) or not items:
        raise Refused("the replies are a list that holds at least one")
    if send_id is not None:
        send_id = sends.send_id_of({"send": send_id})
    storage.check(review_id)
    with storage.writing():
        review = storage.read_review(review_id)
        feedback = storage.read_feedback(review_id)
        send = None
        if send_id is not None:
            send = next((s for s in feedback["sends"] if s["id"] == send_id), None)
            if send is None:
                raise Refused(f"review {review_id} has no send {send_id}")
        problems, changed, seen = [], False, set()
        for number, item in enumerate(items, 1):
            try:
                changed = apply_one(review, feedback, send, item, seen) or changed
            except Refused as e:
                name = next((item[k] for k in NAMES if k in item), "") if type(item) is dict else ""
                problems.append(f"  reply number {number}{f' (to {name})' if name else ''}: {e}")
        if problems:
            raise Refused("no reply was saved:\n" + "\n".join(problems))
        if changed:
            storage.write_feedback(review_id, feedback)
        return changed, unanswered(review, feedback, send) if send else []
