"""The ranges of a step: each run of rows its references take in one file. A range is told apart by its
core, the rows from its first changed one to its last, or all of them when none changed: steps that
show the same change with more or less code around it share one. docs/store.md, "Marks", has the rules
of the marks on them."""

from . import coverage


def of_step(diff, step):
    """The ranges of a step in `diff`, in the order of the files and their rows: {file, rows}, with the
    first and last row. An outdated reference takes no row."""
    taken = {}
    for ref in step["refs"]:
        if not ref.get("diff"):
            taken.setdefault(ref["file"], set()).update(diff.hits(ref))
    return [
        {"file": path, "rows": run}
        for path in sorted(taken)
        for run in coverage.blocks(sorted(taken[path]))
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
    return {core(diff, m) for m in marks if m["diff"] == diff_id}


def settled(step, own, held, step_mark):
    """Whether a step counts as reviewed for who looks at ranges: all of `own`, its ranges' cores, are in
    `held`. One with no range, or that also points at code that is not there, goes by its own mark."""
    if not own or any(r.get("diff") for r in step["refs"]):
        return step_mark
    return own <= held
