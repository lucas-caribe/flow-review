"""The reviewer's marks: on whole steps (`reviewed` in the feedback) and on the ranges of a step
(`ranges`). docs/store.md, "Marks", says how the two go together. A core is what tells a range apart
(`core.ranges`)."""

from core import ranges
from core.placing import selected

from . import storage
from .diffs import open_stored


def step_diff(feedback, flow_id, step_id):
    """The diff a step is marked on, or None."""
    return feedback["reviewed"].get(flow_id, {}).get(step_id, {}).get("diff")


def set_step(feedback, flow_id, step_id, diff_id):
    """Marks a step on a diff. Answers whether that changed anything."""
    if step_diff(feedback, flow_id, step_id) == diff_id:
        return False
    steps = feedback["reviewed"].setdefault(flow_id, {})
    steps[step_id] = {"diff": diff_id, "at": storage.now()}
    return True


def clear_step(feedback, flow_id, step_id):
    steps = feedback["reviewed"].get(flow_id, {})
    if steps.pop(step_id, None) is None:
        return False
    if not steps:
        del feedback["reviewed"][flow_id]
    return True


class Marks:
    """The marks of a review on its present diff, `now`. What changes them answers whether it did."""

    def __init__(self, review, feedback):
        self.feedback = feedback
        self.now = open_stored(review["id"], review["diff"])
        self.steps = {(f["id"], s["id"]): s for f in review["flows"] for s in f["steps"]}
        self.known = {}

    def cores(self, name):
        """The cores of the ranges of the step `name`, (flow id, step id)."""
        if name not in self.known:
            self.known[name] = ranges.cores(self.now, self.steps[name])
        return self.known[name]

    def held(self):
        return ranges.marked(self.now, self.feedback["ranges"], self.now.id)

    def is_marked(self, name):
        return step_diff(self.feedback, *name) == self.now.id

    def having(self, *cores):
        """The steps that have any of these ranges."""
        files, wanted = {core[0] for core in cores}, set(cores)
        return [
            name
            for name, step in self.steps.items()
            if any(r["file"] in files for r in step["refs"]) and wanted & self.cores(name)
        ]

    def add(self, wanted):
        missing = sorted(set(wanted) - self.held())
        at = storage.now()
        for path, first, last in missing:
            self.feedback["ranges"].append(
                {"diff": self.now.id, "file": path, "rows": [first, last], "at": at}
            )
        for path in {core[0] for core in missing}:
            self.drop_earlier(path)
        return bool(missing)

    def drop_earlier(self, path):
        """Once every range of a file is marked, the marks on earlier versions of it say nothing more,
        and each would keep a diff in the store."""
        marks = self.feedback["ranges"]
        if all(m["diff"] == self.now.id for m in marks if m["file"] == path):
            return
        every = set()
        for name, step in self.steps.items():
            if any(r["file"] == path for r in step["refs"]):
                every |= {core for core in self.cores(name) if core[0] == path}
        if every <= self.held():
            self.feedback["ranges"] = [
                m for m in marks if m["file"] != path or m["diff"] == self.now.id
            ]

    def remove(self, gone):
        now, marks = self.now, self.feedback["ranges"]
        kept = [m for m in marks if m["diff"] != now.id or ranges.core(now, m) not in gone]
        self.feedback["ranges"] = kept
        return len(kept) != len(marks)

    def mark_step(self, name):
        """Marks a step and its ranges. No other step is marked with it, also when it has the same
        ranges."""
        changed = set_step(self.feedback, *name, self.now.id)
        return self.add(self.cores(name)) or changed

    def unmark_step(self, name):
        """Takes the mark off a step, and off its ranges but those another marked step has."""
        changed = clear_step(self.feedback, *name)
        if name not in self.steps:
            return changed
        gone = set(self.cores(name))
        for other in self.steps:
            if gone and self.is_marked(other):
                gone -= self.cores(other)
        return self.remove(gone) or changed

    def mark_ranges(self, *cores):
        """Marks ranges, and each step that has one of them and whose ranges are all marked with that."""
        changed = self.add(cores)
        held = self.held()
        for name in self.having(*cores):
            if ranges.settled(self.steps[name], self.cores(name), held, False):
                changed = set_step(self.feedback, *name, self.now.id) or changed
        return changed

    def unmark_ranges(self, *cores):
        """Takes the mark off ranges, and off each step that has one of them."""
        changed = self.remove(set(cores))
        for name in self.having(*cores):
            if self.is_marked(name):
                changed = clear_step(self.feedback, *name) or changed
        return changed


def shown(diff, item):
    """A range with the side and lines it has in its diff."""
    first, last = item["rows"]
    place = selected(diff.rows(item["file"])[first : last + 1])
    return {**item, "side": place["side"], "lines": place["lines"]}


def by_step(review, marks):
    """The ranges of each step on the review's diff, and what is marked: {diff, flows}."""
    now, held = marks.now, marks.held()
    flows = []
    for flow in review["flows"]:
        steps = []
        for step in flow["steps"]:
            own = [(item, ranges.core(now, item)) for item in ranges.of_step(now, step)]
            cores = {core for _, core in own}
            on = marks.is_marked((flow["id"], step["id"]))
            steps.append(
                {
                    "id": step["id"],
                    "reviewed": ranges.settled(step, cores, held, on),
                    "alone": ranges.alone(step, cores),
                    "ranges": [
                        {**shown(now, item), "core": list(core[1:]), "reviewed": core in held}
                        for item, core in own
                    ],
                }
            )
        flows.append({"id": flow["id"], "steps": steps})
    return {"diff": now.id, "flows": flows}


def report(review_id):
    """The ranges of each step and what is marked, for a page that shows them."""
    with storage.reading():
        review = storage.read_review(review_id)
        marks = Marks(review, storage.read_feedback(review_id))
        earlier = [m for m in marks.feedback["ranges"] if m["diff"] != marks.now.id]
        diffs = {i: open_stored(review_id, i) for i in {m["diff"] for m in earlier}}
        return {
            **by_step(review, marks),
            "earlier": [shown(diffs[m["diff"]], m) for m in earlier if diffs[m["diff"]]],
        }


def feedback_of(review_id):
    """What the reviewer added, with `steps`: the ranges of each step and what is marked."""
    with storage.reading():
        review = storage.read_review(review_id)
        feedback = storage.read_feedback(review_id)
        steps = by_step(review, Marks(review, feedback))
        return {**storage.compact(feedback), "steps": steps}
