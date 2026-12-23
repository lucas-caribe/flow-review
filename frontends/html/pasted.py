"""Reads what the page's Submit and Copy state put on the clipboard: a prompt that ends with a
`flow-review-state` block. It is text from outside, so its shape is checked in full before any of it is
used. docs/store.md, "The HTML page", has the block's fields."""

import hashlib
import re

from core import spec
from core.errors import Refused
from store import answers, storage

FENCE = re.compile(r"^[ \t]*```flow-review-state[ \t]*$", re.M)
END = re.compile(r"^[ \t]*```[ \t]*$", re.M)
TIME = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")
VERSION = 2
RESULTS = ("pass", "fail", None)
ITEMS = 100_000
KEY_MAX = 5_000
FIELDS = {
    "v": int,
    "review": str,
    "created": str,
    "diff": str,
    "at": int,
    "round": int,
    "sent": bool,
    "steps": dict,
    "reviewed": list,
    "unreviewed": list,
    "ranges": list,
    "unranged": list,
    "tests": dict,
    "comments": list,
    "removed": list,
    "failed": list,
}


def split(text):
    """(the prompt, its block) of a paste. The block alone can come without its fence."""
    # The prompt can quote a block, in code or in a comment: the page's own is the last.
    fences = list(FENCE.finditer(text))
    if fences:
        body = text[fences[-1].end() :]
        end = END.search(body)
        return text[: fences[-1].start()].strip(), body[: end.start()] if end else body
    if text.lstrip().startswith("{"):
        return "", text
    raise Refused(
        "it has no flow-review-state block. The page puts one at the end of what Submit and Copy state"
        " copy: save the whole paste"
    )


def bad(why):
    return Refused(f"the flow-review-state block is malformed, and nothing was stored: {why}")


def need(ok, why):
    if not ok:
        raise bad(why)


def is_text(value, most=KEY_MAX):
    return spec.Checker().is_text(value) and len(value) <= most


def is_id(value):
    return isinstance(value, str) and bool(spec.ID.fullmatch(value))


def is_count(value):
    return type(value) is int and 0 <= value <= 10**9


def is_line(value):
    return value is None or is_count(value)


def is_code(rows):
    """Whether these are rows a comment can be stored with."""
    return (
        isinstance(rows, list)
        and 0 < len(rows) <= ITEMS
        and all(
            isinstance(r, list)
            and len(r) == 4
            and r[0] in (" ", "+", "-")
            and is_line(r[1])
            and is_line(r[2])
            and (r[1] is not None or r[0] == "+")
            and (r[2] is not None or r[0] == "-")
            and is_text(r[3], answers.TEXT_MAX * 100)
            for r in rows
        )
    )


def ranges_of(state, key):
    out = []
    for item in state[key]:
        good = isinstance(item, list) and len(item) == 3 and is_text(item[0])
        need(good and is_count(item[1]) and is_count(item[2]), f'a range in "{key}"')
        out.append({"file": item[0], "rows": item[1:]})
    return out


def comment_of(raw):
    need(isinstance(raw, dict) and is_id(raw.get("id")), "a comment has no id")
    name = f"the comment {raw['id']}"
    need(is_text(raw.get("file")) and raw["file"], f"{name} has no file")
    text, rows = raw.get("text"), raw.get("rows")
    need(is_text(text, answers.TEXT_MAX) and text.strip(), f"{name} has no text")
    need(is_text(raw.get("ctx", "")), f'"ctx" of {name}')
    whole = isinstance(rows, list) and len(rows) == 2 and all(map(is_count, rows))
    need(rows is None or whole, f'"rows" of {name}')
    need(is_code(raw.get("code")), f'"code" of {name}')
    text = text.strip("\r\n").rstrip()
    return {k: raw.get(k) for k in ("id", "file", "rows", "code")} | {
        "text": text,
        "ctx": raw.get("ctx", ""),
    }


def tests_of(raw):
    out = {}
    for test_id, t in raw.items():
        name = f"the test {test_id[:80]}"
        need(is_id(test_id) and isinstance(t, dict), name)
        need("result" in t and t["result"] in RESULTS, f'"result" of {name}')
        need(is_text(t.get("note"), answers.TEXT_MAX), f'"note" of {name}')
        need(is_text(t.get("fp"), 40), f'"fp" of {name}')
        out[test_id] = {k: t[k] for k in ("result", "note", "fp")}
    return out


def failed_of(raw, tests):
    out = []
    for t in raw:
        need(isinstance(t, dict) and is_id(t.get("id")), "a failed check has no id")
        need(is_text(t.get("title")), f"the failed check {t['id']} has no title")
        need(tests.get(t["id"], {}).get("result") == "fail", f"the check {t['id']} has not failed")
        out.append({"id": t["id"], "title": t["title"]})
    return out


def check(state):
    """The block in the form `store.rounds.take` stores."""
    need(isinstance(state, dict), "it is not an object")
    if state.get("v") == 1:
        raise Refused(
            "this prompt is from a page of an earlier flow-review, which the store has no review of. Work"
            " through its comments as they are, then write a review of the change as the guide says"
        )
    need(state.get("v") == VERSION, f"its version is not {VERSION}")
    for key, kind in FIELDS.items():
        need(type(state.get(key)) is kind, f'"{key}" is missing or of another type')
        need(kind not in (list, dict) or len(state[key]) <= ITEMS, f'"{key}" is too long')
    need(storage.REVIEW_ID.fullmatch(state["review"]), '"review" is not the id of a review')
    need(TIME.fullmatch(state["created"]), '"created" is not a time')
    need(storage.DIFF_ID.fullmatch(state["diff"]), '"diff" is not the id of a diff')
    need(1 <= state["round"] <= 1_000_000, '"round"')
    for key in ("reviewed", "unreviewed"):
        need(all(map(is_text, state[key])), f'"{key}" must hold texts')
    need(all(map(is_id, state["removed"])), '"removed" must hold ids')
    good = all(is_text(k) and is_text(v, 40) for k, v in state["steps"].items())
    need(good, '"steps" must hold texts')
    comments = [comment_of(c) for c in state["comments"]]
    need(len({c["id"] for c in comments}) == len(comments), "two comments have one id")
    tests = tests_of(state["tests"])
    failed = failed_of(state["failed"], tests)
    need(len({t["id"] for t in failed}) == len(failed), "a failed check is there twice")
    out = {
        **{k: state[k] for k in ("review", "created", "diff", "round", "sent", "steps", "removed")},
        **{k: list(dict.fromkeys(state[k])) for k in ("reviewed", "unreviewed")},
        "ranges": ranges_of(state, "ranges"),
        "unranged": ranges_of(state, "unranged"),
        "comments": comments,
        "tests": tests,
        "failed": failed,
    }
    if "overall" in state:
        need(is_text(state["overall"], answers.TEXT_MAX), '"overall"')
        out["overall"] = state["overall"]
    return out


def read(data, name):
    """(the checked state, the text of the prompt) of a paste in `data` (bytes) from the file `name`. The state's
    `id` is a hash of the block, so the same paste is known again."""
    try:
        text = data.decode("utf-8-sig").replace("\r\n", "\n")
    except UnicodeDecodeError:
        raise Refused(f"{name} is not UTF-8 text") from None
    prompt, block = split(text)
    raw = spec.parse(block.encode("utf-8"), f"the flow-review-state block of {name}")
    state = check(raw)
    digest = hashlib.sha256(storage.dumps(raw).encode("utf-8", "surrogatepass"))
    state["id"] = digest.hexdigest()[:16]
    return state, prompt + "\n" if prompt and state["sent"] else ""
