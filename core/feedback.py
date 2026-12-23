"""What the reviewer added to a review, as data and as the prompt an agent works through."""

import re
import shlex

LANGUAGES = {
    "php": "php",
    "py": "python",
    "js": "javascript",
    "ts": "typescript",
    "tsx": "tsx",
    "json": "json",
    "md": "markdown",
    "yml": "yaml",
    "yaml": "yaml",
    "sh": "bash",
    "html": "html",
    "css": "css",
    "sql": "sql",
}


def gather(review, feedback):
    """The comments in file order, and the failed tests with what the review says about each. `current`
    tells whether the entry was made on the review's present diff. A failed test the review no longer
    has keeps its result, with the title stored beside it. Each has the agent's `replies` to it, oldest
    first."""

    def replies_to(kind, key):
        found = [r for r in feedback["replies"] if r.get(kind) == key]
        return [{k: v for k, v in r.items() if k != kind} for r in found]

    comments = sorted(feedback["comments"], key=lambda c: (c["file"], c["lines"]))
    tests = {t["id"]: t for t in review["tests"]}
    order = [*tests, *(i for i in feedback["tests"] if i not in tests)]
    failed = []
    for test_id in order:
        result = feedback["tests"].get(test_id, {})
        if result.get("result") != "fail":
            continue
        test = tests.get(test_id) or {
            "id": test_id,
            "title": result.get("title") or test_id,
            "covers": [],
            "steps": [],
        }
        failed.append(
            {
                **test,
                "note": result.get("note", ""),
                "inReview": test_id in tests,
                "current": result.get("diff") == review["diff"],
                "updated": result.get("updated", ""),
                "replies": replies_to("test", test_id),
            }
        )
    return {
        "overall": feedback["overall"],
        "comments": [
            {
                **c,
                "current": c.get("diff") == review["diff"],
                "replies": replies_to("comment", c.get("id")),
            }
            for c in comments
        ],
        "failedTests": failed,
    }


def label(comment):
    a, b = comment["lines"]
    lines = f"L{a}" if a == b else f"L{a}-{b}"
    if comment["side"] == "old":
        return "old " + lines
    removed = any(r[0] == "-" for r in comment["code"])
    return lines + (" (with removed lines)" if removed else "")


def snippet(rows):
    return "\n".join(f"{r[1] if r[2] is None else r[2]:>5} {r[0]} {r[3]}" for r in rows)


def fenced(path, body):
    """The code in a fence longer than any run of backticks in it."""
    ticks = max((len(run) for run in re.findall("`+", body)), default=0)
    fence = "`" * max(3, ticks + 1)
    return f"{fence}{LANGUAGES.get(path.rpartition('.')[2], '')}\n{body}\n{fence}"


def total(found):
    """How much the prompt holds, so that a reader whose tool cut it can tell."""
    parts = [(len(found["comments"]), "comment"), (len(found["failedTests"]), "failed check")]
    said = [f"{n} {what}{'' if n == 1 else 's'}" for n, what in parts if n]
    return f"\nBelow: {' and '.join(said)}.\n" if said else ""


def update_note(review, cmd):
    """The commands for the review's repository, which need not be the folder the reader is in."""
    commit = review["base"].get("commit")
    base = f" --base {commit}" if commit else ""
    if review.get("headRef"):
        base += f" --head {shlex.quote(review['headRef'])}"
    repo = shlex.quote(review["root"])
    return (
        f"\nThe repository of this review is {repo}, which need not be your current folder. When you "
        f"changed code, update the review: `{cmd} show {review['id']} --source`, "
        f"`{cmd} changes --repo {repo}{base}`, then `{cmd} save <file> --update {review['id']}`.\n"
    )


def prompt(review, found, cmd):
    """The comments and failed tests as Markdown: the text an agent is sent. `cmd` is the command as
    the agent types it."""
    base = review["base"]["ref"]
    scope = "the uncommitted changes" if base == "HEAD" else f"the changes against `{base}`"
    if review.get("headRef"):
        scope = f"the commits of `{review['headRef']}` against `{base}`"
    branch = f" (branch `{review['branch']}`)" if review["branch"] else ""
    out = [
        f"Please work through my code review of {scope} in `{review['root']}`{branch}. "
        "Each comment is pinned to a file and a line range (new-side line numbers; "
        '"old" means removed lines), with the code I selected.\n\n'
        "For each comment, either:\n"
        "- address it: make the change, then say in one line what you changed; or\n"
        "- reply to it: explain why the code should stay as it is, or ask what you need to know.\n\n"
        "Answer per comment, by its number. Change only what the comments ask for.\n"
    ]
    if found["failedTests"]:
        out.append(
            "\nThen look into each failed manual check (F1, F2, ...): find the cause and fix it, "
            "or say why the result is expected.\n"
        )
    out.append(update_note(review, cmd))
    out.append(total(found))
    if found["overall"].strip():
        out.append(f"\n**Overall:** {found['overall'].strip()}\n")
    for number, c in enumerate(found["comments"], 1):
        path = c["file"]
        out.append(f"\n---\n\n### {number}. `{path}` {label(c)}\n")
        if c.get("context"):
            out.append(f"_Flow: {c['context']}_\n")
        if not c["current"]:
            out.append("_Written on an earlier diff: find the lines by their code._\n")
        out.append(f"\n{fenced(path, snippet(c['code']))}\n")
        out.append(f"\n**Comment:** {c['text']}\n")
    if found["failedTests"]:
        out.append("\n---\n\n### Manual checks that failed\n")
    for number, t in enumerate(found["failedTests"], 1):
        covers = f" ({', '.join(t['covers'])})" if t["covers"] else ""
        out.append(f"\n**F{number}. {t['title']}**{covers}\n")
        out += [f"{i}. {s}\n" for i, s in enumerate(t["steps"], 1)]
        if not t["inReview"]:
            out.append("- This check is not in the review any more.\n")
        else:
            out.append(f"- Expected: {t.get('expect', '')}\n")
        out.append(f"- What happened: {t['note'] or '(no note)'}\n")
    return "".join(out)
