"""The ranges of a step: each run of rows its references take in one file, or, when the run has changes far
apart, each group of those. A range is told apart by its core, the rows from its first changed one to its
last, or all of them when none changed: steps that show the same change with more or less code around it
share one. docs/store.md, "Marks", has the rules of the marks on them."""

from . import coverage

# The unchanged rows around a change that a range of a group of changes has. Two changes with more than
# twice as many between them are of two groups.
AROUND = 4


def parts(rows, first, last):
    """The ranges, as [first, last], of a run of rows."""
    changed = [i for i in range(first, last + 1) if rows[i][0] != " "]
    groups = coverage.blocks(changed, near=2 * AROUND + 1)
    if len(groups) < 2:
        return [[first, last]]
    return [[max(first, a - AROUND), min(last, b + AROUND)] for a, b in groups]


def of_step(diff, step):
    """The ranges of a step in `diff`, in the order of the files and their rows: {file, rows}, with the
    first and last row. An outdated reference takes no row."""
    taken = {}
    for ref in step["refs"]:
        if not ref.get("diff"):
            taken.setdefault(ref["file"], set()).update(diff.hits(ref))
    return [
        {"file": path, "rows": part}
        for path in sorted(taken)
        for run in coverage.blocks(sorted(taken[path]))
        for part in parts(diff.rows(path), *run)
    ]


def core(diff, item):
    """What tells the range of `item` ({file, rows}) apart in `diff`: (file, first row, last row)."""
    path, (first, last) = item["file"], item["rows"]
    rows = diff.rows(path)
    changed = [i for i in range(first, last + 1) if rows[i][0] != " "]
    return (path, changed[0], changed[-1]) if changed else (path, first, last)


def cores(diff, step):
    """The cores of a step's ranges."""
    return {core(diff, item) for item in of_step(diff, step)}


def marked(diff, marks, diff_id):
    """The cores that `marks` holds on `diff`, whose id is `diff_id`. A mark on another diff counts for
    nothing."""
    return {
        core(diff, {"file": m["file"], "rows": part})
        for m in marks
        if m["diff"] == diff_id
        for part in parts(diff.rows(m["file"]), *m["rows"])
    }


def alone(step, own):
    """Whether a step goes by its own mark: it has no range, or it also points at code that is not there."""
    return not own or any(r.get("diff") for r in step["refs"])


def settled(step, own, held, step_mark):
    """Whether a step counts as reviewed: all of `own`, its ranges' cores, are in `held`, or it has a mark
    and goes by that one."""
    return step_mark if alone(step, own) else own <= held
