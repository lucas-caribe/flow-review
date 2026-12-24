"""Review rounds with a page that cannot write to the store: what the page hands back is stored in one
write, as a round, and the next page is written from it. docs/store.md, "Rounds", has the rules."""

from core import feedback as prompts, placing, ranges
from core.errors import Refused

from . import answers, marks, sends, storage
from .diffs import open_stored

# The diffs of the last pages that are kept, so that what comes back from one finds its code.
PAGES = 5
TO = {"kind": "page", "label": "the agent of the pasted prompt"}


def note_page(review_id, diff_id):
    """Keeps the diff of a page that is written, for what will come back from it."""
    with storage.writing():
        feedback = storage.read_feedback(review_id)
        pages = [p for p in feedback["pages"] if p["diff"] != diff_id]
        if len(pages) == len(feedback["pages"]):
            pages.append({"diff": diff_id, "at": storage.now()})
            storage.write_feedback(review_id, {**feedback, "pages": pages[-PAGES:]})


def last(feedback):
    """(the number of the last round, its record, the last send that went). A send from elsewhere after the
    last page is a round of its own, with no record. The number is 0 before the first one."""
    went = [s for s in feedback["sends"] if s["outcome"] in sends.WENT]
    send = went[-1] if went else None
    record = feedback["rounds"][-1] if feedback["rounds"] else None
    number = record["round"] if record else 0
    named = {r.get("send") for r in feedback["rounds"]}
    if send and send["id"] not in named and (not record or send["at"] > record["at"]):
        return number + 1, None, send
    return number, record, send


class Taking:
    """One round being stored. `state` is what the page handed back, already checked for its shape."""

    def __init__(self, review, feedback, state):
        self.review, self.feedback, self.state = review, feedback, state
        self.then = open_stored(review["id"], state["diff"])
        self.current = state["diff"] == review["diff"]
        self.marks = marks.Marks(review, feedback)
        self.finder = answers.finder_of(review)
        self.notes = []

    def comments(self):
        held = {i for s in self.feedback["sends"] for i in s["comments"]}
        for comment_id in self.state["removed"]:
            have = answers.find_comment(self.feedback, comment_id)
            if have and comment_id not in held:
                answers.remove_comment(self.review, self.feedback, {"id": comment_id})
        for given in self.state["comments"]:
            have = answers.find_comment(self.feedback, given["id"])
            if have is None:
                self.feedback["comments"].append(self.new_comment(given))
            elif have["text"] != given["text"]:
                have.update(text=given["text"], updated=storage.now())

    def new_comment(self, given):
        """A comment by the rows the page names, in the diff it shows. One on a file outside that diff, or on
        a diff that is not kept, has the code the page gave."""
        path, stamp = given["file"], storage.now()
        about = {"text": given["text"], "created": stamp, "updated": stamp}
        if given["ctx"]:
            about["context"] = given["ctx"]
        if given["rows"] and self.then and path in self.then.files:
            asked = {"diff": self.then.id, "file": path, "rows": given["rows"]}
            diff_id, _, code = answers.selection(self.review, asked)
        else:
            diff_id, code = "" if self.then else self.state["diff"], given["code"]
        comment = {"id": given["id"], "diff": diff_id, "file": path, **placing.selected(code)}
        return {**answers.placed(self.review, comment), **about}

    def overall(self):
        if "overall" in self.state:
            answers.set_overall(self.review, self.feedback, {"text": self.state["overall"]})

    def tests(self):
        """Stores the results. Answers what tells later whether each is of the code it was given on."""
        titles = {t["id"]: t["title"] for t in self.review["tests"]}
        given = dict.fromkeys(titles)
        given.update({t["id"]: t["title"] for t in self.state["failed"]})
        seen = {}
        for test_id, now in self.state["tests"].items():
            have = self.feedback["tests"].get(test_id)
            if test_id not in given:
                self.notes.append(
                    f"the result of the test {test_id}, which the review does not have"
                )
                continue
            if now["result"] is None:
                if have and have.get("result"):
                    have.update(result=None, updated=storage.now())
                continue
            entry = {
                "result": now["result"],
                "note": answers.kept_text(now["note"]),
                "title": titles.get(test_id) or given[test_id],
                "diff": self.state["diff"],
            }
            if not have or any(have.get(k) != v for k, v in entry.items()):
                have = self.feedback["tests"][test_id] = {**entry, "updated": storage.now()}
            seen[test_id] = {"fp": now["fp"], "updated": have["updated"]}
        return seen

    def range_now(self, item):
        """The core of a range of the page on the review's present diff, or None."""
        path, rows = item["file"], item["rows"]
        if not self.then or path not in self.then.files:
            return None
        answers.selection(self.review, {"diff": self.then.id, **item})
        if self.current:
            return ranges.core(self.marks.now, item)
        found = self.finder.range({"diff": self.then.id, "file": path, "rows": rows})
        if found is None or not self.finder.shows(found["file"]):
            return None
        return ranges.core(self.marks.now, found)

    def ranges(self):
        for item in self.state["unranged"]:
            core = self.range_now(item)
            if core and core in self.marks.held():
                self.marks.unmark_range(core)
        lost = 0
        for item in self.state["ranges"]:
            core = self.range_now(item)
            if core and self.marks.having(core):
                self.marks.mark_range(core)
            elif core:
                # Lines in no flow, or a range the review had when the page was written.
                self.marks.add([core])
            elif self.then and item["file"] in self.then.files:
                self.keep_earlier(item)
            else:
                lost += 1
        if lost:
            self.notes.append(
                f"{lost} reviewed range{'' if lost == 1 else 's'} of code the store does not have"
            )

    def keep_earlier(self, item):
        mark = {"diff": self.then.id, **item}
        if not any(all(m[k] == mark[k] for k in mark) for m in self.feedback["ranges"]):
            self.feedback["ranges"].append({**mark, "at": storage.now()})

    def steps(self):
        """Marks on whole steps. The ranges are marked by now, so a step whose ranges are not all marked is
        one whose code or ranges changed since the page was written."""
        for name in map(split, self.state["unreviewed"]):
            if name in self.marks.steps:
                marks.clear_step(self.feedback, *name)
        held = self.marks.held()
        for name in map(split, self.state["reviewed"]):
            step = self.marks.steps.get(name)
            if step is None or self.marks.is_marked(name):
                continue
            own = self.marks.cores(name)
            outdated = any(r.get("diff") for r in step["refs"])
            same = own <= held and not outdated if own else not step["refs"]
            if same or (self.current and own <= held):
                marks.set_step(self.feedback, *name, self.review["diff"])
            elif not self.current and self.then:
                marks.set_step(self.feedback, *name, self.then.id)

    def versions(self):
        """What the send of the comments holds, with the numbers they have in the prompt."""
        comments = [answers.find_comment(self.feedback, c["id"]) for c in self.state["comments"]]
        failed = [t["id"] for t in self.state["failed"]]
        numbers = {str(n): c["id"] for n, c in enumerate(comments, 1)}
        numbers.update({f"F{n}": test_id for n, test_id in enumerate(failed, 1)})
        out = {
            "comments": {c["id"]: sends.version(c) for c in comments},
            "tests": {i: sends.version(self.feedback["tests"][i]) for i in failed},
            "numbers": numbers,
        }
        if self.state.get("overall", "").strip():
            out["overall"] = self.feedback["overallUpdated"]
        return out


def split(key):
    """(flow id, step id) of a step as a page names it."""
    flow, _, step = key.partition("/")
    return flow, step


def text_of(review, feedback, versions, command, send_id):
    """The prompt of the send `send_id` that came without its text."""
    found = prompts.gather(review, feedback)
    kinds = {"comments": found["comments"], "failedTests": found["failedTests"]}
    by_id = {(kind, e.get("id")): e for kind, items in kinds.items() for e in items}
    chosen = {
        "overall": feedback["overall"] if "overall" in versions else "",
        **{k: [] for k in kinds},
    }
    for number, key in versions["numbers"].items():
        kind = "failedTests" if number.startswith("F") else "comments"
        chosen[kind].append(by_id[kind, key])
    return prompts.prompt(review, chosen, command, send_id)


def take(state, text, command):
    """Stores what a page handed back, once. Answers (review, feedback, the record of the round, whether it was
    there already, what of it could not be stored). `text` is the prompt it came in, or empty."""
    review_id = state["review"]
    storage.check(review_id)
    with storage.writing():
        review, feedback = storage.read_review(review_id), storage.read_feedback(review_id)
        if review["created"] != state["created"]:
            raise Refused(
                f"this page is of another review, not of the {review_id} in this store"
                f' ("{review["title"]}"). Nothing was stored'
            )
        have = next((r for r in feedback["rounds"] if r["id"] == state["id"]), None)
        if have:
            return review, feedback, have, True, []
        taking = Taking(review, feedback, state)
        taking.comments()
        taking.overall()
        tests = taking.tests()
        taking.ranges()
        taking.steps()
        before = max((r["round"] for r in feedback["rounds"]), default=0)
        record = {
            "id": state["id"],
            "at": storage.now(),
            "round": max(before, state["round"]),
            "steps": state["steps"],
            "reviewed": state["reviewed"],
            "tests": tests,
        }
        if state["sent"]:
            versions = taking.versions()
            record["send"] = f"s-{state['id']}"
            text = text or text_of(review, feedback, versions, command, record["send"])
            sends.record(review_id, feedback, text, record["send"], "delivered", TO, versions)
        brief = ("id", "at", "round", "send")
        feedback["rounds"] = [{k: r[k] for k in brief if k in r} for r in feedback["rounds"]] + [
            record
        ]
        storage.write_feedback(review_id, feedback)
        return review, feedback, record, False, taking.notes
