"""Writes the page of a stored review: `viewer.html` with the review, its code and what the reviewer has done
so far as one JSON object. docs/store.md, "The HTML page", describes it."""

import json
import os
import re
import tempfile
import time

from core import classes, coverage, feedback as prompts, ranges
from store import marks, replies, rounds, sends, storage
from store.diffs import open_stored

FOLDER = os.path.dirname(os.path.realpath(__file__))
KEEP = ranges.AROUND  # context lines kept around a change, a reference or a comment
LETTERS = {
    "added": "A",
    "deleted": "D",
    "modified": "M",
    "renamed": "R",
    "unchanged": "·",
}
DATA = "/*__DATA__*/null"


class Code:
    """The files of a review's diff and the rows of each that the page shows. It reads all rows at once:
    the store is not asked again."""

    def __init__(self, diff):
        self.diff = diff
        self.files = {}
        for path, f in diff.files.items():
            rows = diff.rows(path)
            if rows or f["binary"]:
                self.files[path] = {**f, "rows": rows}
        self.keep = {path: set() for path in self.files}
        for path, f in self.files.items():
            self.around(path, (i for i, r in enumerate(f["rows"]) if r[0] != " "))

    def around(self, path, rows):
        last = len(self.files[path]["rows"])
        for i in rows:
            self.keep[path].update(range(max(0, i - KEEP), min(last, i + KEEP + 1)))

    def add_refs(self, flows):
        """Keeps the unchanged code that references point at."""
        for ref in (r for f in flows for s in f["steps"] for r in s["refs"]):
            if ref["file"] in self.files:
                rows, hits = self.files[ref["file"]]["rows"], self.diff.hits(ref)
                if all(rows[i][0] == " " for i in hits):
                    self.around(ref["file"], hits)

    def add_classes(self, review):
        """The class diagram. Keeps the lines it links to, and adds the untouched files it shows."""
        end = review["head"] if review.get("headRef") else None
        graph, exact, more = classes.build(review["root"], self.files, end)
        self.files.update({path: {"binary": False, "old": None, **f} for path, f in more.items()})
        for path, rows in exact.items():
            self.keep.setdefault(path, set()).update(rows)
        return graph

    def find(self, comment):
        """[first, last] of a comment's rows, or None when they are not here."""
        f, code = self.files.get(comment["file"]), comment["code"]
        if not f or not code:
            return None
        if comment.get("diff") != self.diff.id and comment["file"] in self.diff.files:
            return None
        at = {(r[0], r[1], r[2], r[3]): i for i, r in enumerate(f["rows"])}
        found = [at.get(tuple(r)) for r in code]
        return None if None in found else [found[0], found[-1]]

    def show(self, path, span):
        self.around(path, range(span[0], span[1] + 1))

    def spans(self, step):
        """The ranges of a step, as [file, first row, last row]: the rows of each that are shown, around its
        changes."""
        out = []
        own = ranges.of_step(self.diff, step)
        for item in own:
            path, (first, last) = item["file"], item["rows"]
            _, a, b = ranges.core(self.diff, item)
            keep = self.keep[path]
            while a > first and a - 1 in keep:
                a -= 1
            while b < last and b + 1 in keep:
                b += 1
            out.append([path, a, b])
        return out

    def listed(self):
        """The files as the page takes them: the shown rows in segments, each with its first row (`r`) and its
        first line on each side."""
        out = []
        for path in sorted(self.files):
            f, keep = self.files[path], sorted(self.keep.get(path, ()))
            if f["status"] == "unchanged" and not keep:
                continue
            rows, before = f["rows"], coverage.anchors(f["rows"])
            segments = []
            for s, e in coverage.blocks(keep):
                old = next((r[1] for r in rows[s:] if r[1] is not None), 1)
                new = next((r[2] for r in rows[s:] if r[2] is not None), before[s] + 1)
                lines = [r[0] + r[3].rstrip("\r") for r in rows[s : e + 1]]
                segments.append({"r": s, "o": old, "n": new, "l": lines})
            out.append(
                {
                    "path": path,
                    "status": LETTERS[f["status"]],
                    "old": f["old"] or path,
                    "binary": f["binary"],
                    "add": sum(1 for r in rows if r[0] == "+"),
                    "del": sum(1 for r in rows if r[0] == "-"),
                    "segs": segments,
                }
            )
        return out


def reply_to(entry, send, kind, key):
    """The reply to what a send held, or None."""
    of = send[kind].get(key)
    found = [r for r in entry["replies"] if r["of"] == of]
    return {k: found[-1][k] for k in ("status", "text")} if found else None


def shown_comment(code, comment):
    """A comment with its rows, which the page then shows."""
    span = code.find(comment)
    if span:
        code.show(comment["file"], span)
    return {
        "id": comment["id"],
        "file": comment["file"],
        "rows": span,
        "label": prompts.label(comment),
        "ctx": comment.get("context", ""),
        "text": comment["text"],
        "code": comment["code"],
    }


def reviewed_steps(review, answers, record, report):
    """By step, as `<flow>/<step>`: true when it is reviewed, false when it was before its code changed."""
    out = {}
    if record:
        # The lines in no flow, by file. Their ranges say whether they still are.
        out.update({key: False for key in record["reviewed"] if key.startswith("u:")})
    for flow in report["flows"]:
        for step in flow["steps"]:
            if step["reviewed"] or marks.step_diff(answers, flow["id"], step["id"]):
                out[f"{flow['id']}/{step['id']}"] = step["reviewed"]
    return out


def prior(review, answers, report, code):
    """What the reviewer did so far, for the page to start from, or None when that is nothing."""
    number, record, send = rounds.last(answers)
    found = prompts.gather(review, answers)
    known = record["tests"] if record else {}
    tests = {}
    for test_id, entry in answers["tests"].items():
        if entry.get("result"):
            seen = known.get(test_id, {})
            tests[test_id] = {
                "result": entry["result"],
                "note": entry.get("note", ""),
                "current": entry.get("diff") == review["diff"],
                "fp": seen.get("fp", "") if seen.get("updated") == entry.get("updated") else "",
            }
    went = [s for s in answers["sends"] if s["outcome"] in sends.WENT]
    comments = {c["id"]: c for c in found["comments"] if c.get("id")}
    drafts = [
        c
        for c in comments.values()
        if not sends.went(answers, "comments", c["id"], sends.version(c))
    ]
    fresh = {c["id"] for c in drafts}
    failed = {t["id"]: t for t in found["failedTests"]}
    last_comments, last_failed = [], []
    for name, key in (send or {}).get("numbers", {}).items():
        if name.startswith("F") and key in failed:
            entry = failed[key]
            reply = reply_to(entry, send, "tests", key)
            last_failed.append({"f": name[1:], "id": key, "note": entry["note"], "reply": reply})
        elif key in comments and key not in fresh:
            reply = reply_to(comments[key], send, "comments", key)
            last_comments.append({"n": name, **shown_comment(code, comments[key]), "reply": reply})
    note = answers["overall"].strip()
    out = {
        "round": number,
        "steps": record["steps"] if record else {},
        "reviewed": reviewed_steps(review, answers, record, report),
        "ranges": sorted(ranges.marked(code.diff, answers["ranges"], code.diff.id)),
        "tests": tests,
        "failed": last_failed,
        "comments": last_comments,
        "drafts": [shown_comment(code, c) for c in drafts],
        "sent": sorted({i for s in went for i in s["comments"]} - fresh),
        "overall": {
            "text": answers["overall"],
            "sent": not note or sends.went(answers, "overall", None, answers["overallUpdated"]),
        },
    }
    empty = not number and not note and not any(v for k, v in out.items() if k != "overall")
    return None if empty else out


def build(review, answers, report, code, command):
    """(the page's data, notes to print). It runs git, so it is called outside a transaction."""
    notes = []
    flows, outdated = [], []
    for flow in review["flows"]:
        steps = []
        for step in flow["steps"]:
            refs = [r for r in step["refs"] if not r.get("diff")]
            step = {**step, "refs": refs, "partial": len(refs) < len(step["refs"])}
            if step["partial"]:
                outdated.append(f"{flow['id']}/{step['id']}")
            steps.append(step)
        flows.append({**flow, "steps": steps})
    if outdated:
        notes.append(
            f"left out, references to code that changed since (update the review): {', '.join(outdated)}"
        )
    code.add_refs(flows)
    try:
        graph = code.add_classes(review)
    except Exception as e:  # the page is whole without its diagram
        notes.append(f"no class diagram ({type(e).__name__}: {e})")
        graph = {"nodes": [], "edges": []}
    carried = prior(review, answers, report, code)
    for flow in flows:
        for step in flow["steps"]:
            step["spans"] = code.spans(step)
    base = review["base"]
    data = {
        "id": review["id"],
        "created": review["created"],
        "diff": review["diff"],
        "command": command,
        "title": review["title"],
        "summary": review.get("summary", ""),
        "repo": os.path.basename(review["root"]),
        "branch": review["branch"] or "HEAD",
        "base": base["ref"],
        "head": review.get("headRef"),
        "prior": carried,
        "graph": graph,
        "flows": flows,
        "files": code.listed(),
        "overview": review["overview"],
        "tests": review["tests"],
    }
    return data, notes


def html_of(data):
    with open(os.path.join(FOLDER, "viewer.html"), encoding="utf-8") as f:
        html = f.read()
    # Cloudflare's Rocket Loader defers the script of a page downloaded through it, which then stays
    # blank. The attribute keeps a script out of that, also in a template someone has edited.
    html = re.sub(r"<script(?![^>]*data-cfasync)", '<script data-cfasync="false"', html)
    # No "<" is left in the data, so nothing in it can end the script or open a comment.
    payload = json.dumps(data, separators=(",", ":")).replace("<", "\\u003c")
    before, after = html.split(DATA)
    return before + payload + after


def path_for(data):
    """Where a page goes when no place is given: the chat's scratch folder in Orca, else a new
    folder that only the user can open."""
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", f"{data['repo']}-{data['branch']}").strip("-")[:60]
    folder = os.environ.get("ORCA_CHAT_SCRATCH_DIR") or tempfile.mkdtemp(prefix="flow-review-")
    return os.path.join(folder, f"flow-review-{slug}-{int(time.time()) % 0xFFFFF:x}.html")


def write(review_id, out, command):
    """Writes the page of a review. Answers (its path, its size in bytes, the review, notes to print)."""
    with storage.reading():
        review, answers = storage.read_review(review_id), storage.read_feedback(review_id)
        report = marks.report(review_id)
        code = Code(open_stored(review_id, review["diff"]))
    # Before the slow part, in which a refresh could remove the diff.
    rounds.note_page(review_id, review["diff"])
    data, notes = build(review, answers, report, code, command)
    _, _, send = rounds.last(answers)
    if data["prior"] and data["prior"]["round"]:
        notes.append(carried_over(data["prior"]))
        waiting = replies.unanswered(review, answers, send) if send else []
        if waiting:
            notes.append(f"no reply yet to: {', '.join(waiting)} (of {send['id']})")
    html = html_of(data).encode("utf-8")
    path = os.path.abspath(out or path_for(data))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(html)
    return path, len(html), review, notes


def carried_over(state):
    def some(n, what):
        return f"{n} {what}{'' if n == 1 else 's'}"

    reviewed = sum(1 for v in state["reviewed"].values() if v)
    return (
        f"round {state['round'] + 1}, with what is there from the last one: "
        f"{some(reviewed, 'reviewed step')}, {some(len(state['ranges']), 'reviewed range')}, "
        f"{some(len(state['tests']), 'test result')}, {some(len(state['comments']), 'sent comment')}, "
        f"{some(len(state['drafts']), 'draft')}"
    )
