"""Checks the JSON an agent writes and answers it in the stored form. Every problem is collected, each
naming the flow, step, requirement or test it is in."""

import json
import posixpath
import re

from .errors import Refused

ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
KINDS = ("entry", "step", "decision", "data", "config", "output", "test")
CHANGES = ("new", "changed", "same")
STATUSES = ("covered", "partial", "missing", "later")
SIDES = ("new", "old")
# Characters of one emoji: some are a sequence of several.
EMOJI_MAX = 16
# What an agent writes; the other fields of a stored review are the command's own.
FIELDS = ("title", "summary", "overview", "flows", "tests")


def parse(data, name):
    """The JSON in `data` (bytes), read from the file called `name`."""
    try:
        return json.loads(data.decode("utf-8-sig"))
    except UnicodeDecodeError:
        raise Refused(f"{name} is not UTF-8 text") from None
    except RecursionError:
        raise Refused(f"{name} is nested too deeply") from None
    except ValueError as e:
        raise Refused(f"{name} is not valid JSON: {e}") from None


def listed(raw, key):
    """The objects in the list at `key` of what an agent wrote, which is not checked yet."""
    value = raw.get(key) if isinstance(raw, dict) else None
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


def merged(review, part):
    """The agent's fields of a stored review with `part` in them, for `check`: a flow, requirement or test
    takes the place of the one with its id or is added, and any other field replaces the stored one."""
    whole = {k: review[k] for k in FIELDS if k in review}
    if not isinstance(part, dict):
        return part
    out = {**whole, **part}
    for key in ("flows", "tests"):
        out[key] = merged_list(whole[key], part.get(key))
    given = part.get("overview")
    if given is None:
        out["overview"] = whole["overview"]
    elif isinstance(given, dict):
        needs = merged_list(whole["overview"]["requirements"], given.get("requirements"))
        out["overview"] = {**whole["overview"], **given, "requirements": needs}
    return out


def merged_list(stored, given):
    """`stored` with the items of `given`. An id that `given` has twice is there twice, for `check` to
    refuse."""
    if given is None:
        return stored
    if not isinstance(given, list):
        return given
    ids, new, more = {s["id"] for s in stored}, {}, []
    for item in given:
        key = item.get("id") if isinstance(item, dict) else None
        if isinstance(key, str) and key in ids and key not in new:
            new[key] = item
        else:
            more.append(item)
    return [new.get(s["id"], s) for s in stored] + more


class Checker:
    def __init__(self):
        self.problems = []

    def add(self, where, what):
        self.problems.append(f"{where}: {what}")

    def object(self, value, where, known):
        """`value` when it is an object, else {}. A field that is not `known` is a problem: it is a
        misspelled name, whose content would be lost."""
        if not isinstance(value, dict):
            self.add(where, "must be an object")
            return {}
        for key in value:
            if key not in known:
                self.add(where, f'unknown field "{key}" (known: {", ".join(known)})')
        return value

    def items(self, obj, key, where, needed=False):
        """The list at `key`, [] when it is missing. `needed`: it must hold something."""
        value = obj.get(key)
        if value is not None and not isinstance(value, list):
            self.add(where, f'"{key}" must be a list')
            return []
        if needed and not value:
            self.add(where, f'"{key}" must hold at least one')
        return value or []

    def is_text(self, value):
        """Whether `value` is a string that UTF-8 can hold (half of a surrogate pair is not)."""
        if not isinstance(value, str):
            return False
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            return False
        return True

    def texts(self, out, obj, where, optional=(), needed=()):
        """Copies the text fields that are set into `out`."""
        for key in (*needed, *optional):
            value = obj.get(key)
            if value is None and key in optional:
                continue
            if value is None or value == "":
                if key in needed:
                    self.add(where, f'"{key}" is missing')
            elif not self.is_text(value):
                self.add(where, f'"{key}" must be text')
            elif key in needed and not value.strip():
                self.add(where, f'"{key}" is blank')
            else:
                out[key] = value

    def text_list(self, obj, key, where):
        out = []
        for value in self.items(obj, key, where):
            if self.is_text(value):
                out.append(value)
            else:
                self.add(where, f'"{key}" must hold only text')
        return out

    def choice(self, obj, key, where, allowed, default=None):
        value = obj.get(key)
        if value is None and default is not None:
            return default
        if value not in allowed:
            self.add(where, f'"{key}" must be one of {", ".join(allowed)}')
        return value

    def id(self, obj, where, seen):
        """The id, checked and added to `seen`; None when it cannot be used."""
        value = obj.get("id")
        if value is None or value == "":
            self.add(where, '"id" is missing')
        elif not isinstance(value, str) or not ID.fullmatch(value):
            self.add(where, '"id" must be 1 to 64 letters, digits, dots, dashes or underscores')
        elif value in seen:
            self.add(where, "this id is used twice")
        else:
            seen.append(value)
            return value
        return None

    def known(self, values, known, what, where):
        for value in values:
            if value not in known:
                self.add(where, f'unknown {what} "{value}"')


def name_of(kind, value, number):
    """How a problem names an item: by its id when it has a usable one, else by its place."""
    found = value.get("id") if isinstance(value, dict) else None
    return f"{kind} {found}" if isinstance(found, str) and found else f"{kind} number {number}"


def check(raw):
    """(the review in its stored form, problems). References are checked for shape only."""
    c = Checker()
    top = c.object(raw, "review", FIELDS)
    out = {}
    c.texts(out, top, "review", optional=("title", "summary"))
    flow_ids, needs = [], []
    flows = [
        check_flow(c, f, name_of("flow", f, i), flow_ids)
        for i, f in enumerate(c.items(top, "flows", "review", needed=True), 1)
    ]
    out["overview"] = check_overview(c, top.get("overview"), flow_ids, needs)
    out["flows"] = flows
    out["tests"] = []
    seen = []
    for i, t in enumerate(c.items(top, "tests", "review"), 1):
        out["tests"].append(check_test(c, t, name_of("test", t, i), seen, flow_ids, needs))
    return out, c.problems


def check_overview(c, raw, flow_ids, needs):
    value = c.object({} if raw is None else raw, "overview", ("source", "built", "requirements"))
    out = {}
    c.texts(out, value, "overview", optional=("source",))
    out["built"] = c.text_list(value, "built", "overview")
    out["requirements"] = []
    fields = ("id", "title", "status", "text", "note", "example", "flows")
    for i, r in enumerate(c.items(value, "requirements", "overview"), 1):
        where = name_of("requirement", r, i)
        r = c.object(r, where, fields)
        # A requirement's id is the tracker's, so it takes any text.
        req = {}
        c.texts(req, r, where, needed=("id", "title"), optional=("text", "note", "example"))
        if req.get("id") in needs:
            c.add(where, "this id is used twice")
        needs.append(req.get("id"))
        req["status"] = c.choice(r, "status", where, STATUSES)
        req["flows"] = c.text_list(r, "flows", where)
        c.known(req["flows"], flow_ids, "flow", where)
        out["requirements"].append(req)
    return out


def check_flow(c, raw, where, seen):
    value = c.object(raw, where, ("id", "name", "why", "steps", "edges", "emoji"))
    out = {"id": c.id(value, where, seen)}
    c.texts(out, value, where, needed=("name",), optional=("why", "emoji"))
    if len(out.get("emoji", "")) > EMOJI_MAX:
        c.add(where, '"emoji" must be one emoji')
    ids = []
    out["steps"] = [
        check_step(c, s, f"{where}, {name_of('step', s, i)}", ids)
        for i, s in enumerate(c.items(value, "steps", where, needed=True), 1)
    ]
    out["edges"] = []
    for edge in c.items(value, "edges", where):
        shape = isinstance(edge, list) and len(edge) in (2, 3) and all(c.is_text(e) for e in edge)
        if not shape:
            c.add(
                where, f'edge {json.dumps(edge)} must be ["from", "to"] or ["from", "to", "label"]'
            )
            continue
        c.known(edge[:2], ids, "step", f"{where}, edge {json.dumps(edge, ensure_ascii=False)}")
        out["edges"].append(edge)
    return out


def check_step(c, raw, where, seen):
    fields = ("id", "label", "kind", "change", "note", "check", "example", "refs")
    value = c.object(raw, where, fields)
    out = {"id": c.id(value, where, seen)}
    c.texts(out, value, where, needed=("label",), optional=("note", "check", "example"))
    out["kind"] = c.choice(value, "kind", where, KINDS, "step")
    out["change"] = c.choice(value, "change", where, CHANGES, "changed")
    refs = [check_ref(c, r, where) for r in c.items(value, "refs", where)]
    out["refs"] = [r for r in refs if r]
    return out


def check_ref(c, raw, where):
    """The reference with its side filled in, or None when it is malformed."""
    before = len(c.problems)
    # `diff` marks an outdated reference of a stored review. The lines given are of the present code.
    value = c.object(raw, f"{where}, ref", ("file", "lines", "side", "diff"))
    if not isinstance(raw, dict):
        return None
    path, lines = value.get("file"), value.get("lines")
    if not c.is_text(path) or not path:
        c.add(where, 'a ref has no "file"')
    elif (
        path.startswith("/")
        or path in (".", "..")
        or path.startswith("../")
        or posixpath.normpath(path) != path
        or "\0" in path
    ):
        c.add(where, f"{json.dumps(path)} must be a plain path from the repository's top folder")
    pair = isinstance(lines, list) and len(lines) == 2 and all(type(n) is int for n in lines)
    if not pair or not 1 <= lines[0] <= lines[1]:
        c.add(
            where,
            f'{path}: "lines" must be [first, last], counted from 1, not {json.dumps(lines)}',
        )
    side = c.choice(value, "side", f"{where}, {path}", SIDES, "new")
    return {"file": path, "side": side, "lines": lines} if len(c.problems) == before else None


def check_test(c, raw, where, seen, flow_ids, needs):
    fields = ("id", "title", "covers", "flow", "setup", "steps", "expect", "example")
    value = c.object(raw, where, fields)
    out = {"id": c.id(value, where, seen)}
    c.texts(out, value, where, needed=("title",), optional=("flow", "setup", "expect", "example"))
    out["covers"] = c.text_list(value, "covers", where)
    out["steps"] = c.text_list(value, "steps", where)
    c.known(out["covers"], needs, "requirement", where)
    if "flow" in out:
        c.known([out["flow"]], flow_ids, "flow", where)
    return out
