"""Which changed lines the flows' references reach, and which they leave out."""

from . import gitdiff


def blocks(indexes, near=1):
    """Groups sorted indexes into [start, end] blocks; ones at most `near` apart share a block."""
    out = []
    for i in indexes:
        if out and i - out[-1][1] <= near:
            out[-1][1] = i
        else:
            out.append([i, i])
    return out


def anchors(rows):
    """For each row, the last new-side line before it: where a deleted line sits in the new file."""
    out, last = [], 0
    for _, _, new, _ in rows:
        out.append(last)
        last = new if new is not None else last
    return out


def hits(rows, places, ref):
    """The rows a reference points at. One on the new side also takes the deleted lines inside its
    range and right at its edges, so an edited line counts with both its versions."""
    a, b = ref["lines"]
    if ref["side"] == "old":
        return {i for i, r in enumerate(rows) if r[1] is not None and a <= r[1] <= b}
    return {
        i
        for i, r in enumerate(rows)
        if (a <= r[2] <= b if r[2] is not None else a - 1 <= places[i] <= b)
    }


def span(numbers):
    return [min(numbers), max(numbers)]


def summary(rows):
    """The changed lines as references that reach all of them: (side, [first, last]). Changes at most
    3 lines apart share one."""
    out = []
    for s, e in blocks([i for i, r in enumerate(rows) if r[0] != " "], near=4):
        part = rows[s : e + 1]
        new = [r[2] for r in part if r[2] is not None]
        if new:
            out.append(("new", span(new)))
        else:
            out.append(("old", span([r[1] for r in part])))
    return out


def left_out(path, rows, covered):
    """The changed rows not in `covered`, as references: one per run of added or deleted lines."""
    out = []
    missing = [i for i, r in enumerate(rows) if r[0] != " " and i not in covered]
    for s, e in blocks(missing):
        for side, col in (("old", 1), ("new", 2)):
            numbers = [r[col] for r in rows[s : e + 1] if r[col] is not None]
            if numbers:
                out.append({"file": path, "side": side, "lines": span(numbers)})
    return out


def why_bad(f, ref):
    """What is wrong with a reference to a file of the diff, or None."""
    if f["binary"]:
        return "is binary, so it has no lines to point at"
    col = 1 if ref["side"] == "old" else 2
    last = max((r[col] for r in f["rows"] if r[col] is not None), default=0)
    if not last:
        if f["rows"]:
            other = "old" if ref["side"] == "new" else "new"
            return f'has no lines on the {ref["side"]} side; use "side": "{other}"'
        return "has no lines"
    if ref["lines"][1] > last:
        return f"lines {ref['lines'][0]}-{ref['lines'][1]} are not there: the {ref['side']} side ends at line {last}"
    return None


def measure(root, commit, files, flows):
    """(coverage, problems) of the flows' references over `files`. A referenced file the change does
    not touch is added to `files` with its text at the base."""
    problems = []
    covered = {}
    renamed = {f["old"]: p for p, f in files.items() if f["old"]}
    places = {}
    for flow in flows:
        for step in flow["steps"]:
            for ref in step["refs"]:
                if ref.get("diff"):  # outdated: its lines are of another diff
                    continue
                path = ref["file"]
                f = files.get(path) or gitdiff.unchanged_file(root, commit, path)
                if f is None or (path in renamed and path not in files):
                    why = "is neither in the diff nor in the base commit"
                    if path in renamed:
                        why = f"was renamed; use {renamed[path]}"
                else:
                    if path not in files:
                        files[path] = f
                    gitdiff.fill_unchanged(root, commit, f)
                    why = why_bad(f, ref)
                if why:
                    problems.append(f"flow {flow['id']}, step {step['id']}: {path} {why}")
                    continue
                if path not in places:
                    places[path] = anchors(f["rows"])
                covered.setdefault(path, set()).update(hits(f["rows"], places[path], ref))
    total = reached = 0
    missing = []
    for path in sorted(files):
        rows, got = files[path]["rows"], covered.get(path, set())
        changed = [i for i, r in enumerate(rows) if r[0] != " "]
        total += len(changed)
        reached += sum(1 for i in changed if i in got)
        missing += left_out(path, rows, got)
    return {"changed": total, "inFlows": reached, "leftOut": missing}, problems
