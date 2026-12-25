"""What the reviewer added to a review, as data and as the prompt an agent works through."""

import re

from . import shell
from .errors import Refused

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
    """How the review is brought up to date, and its repository, which need not be the folder the reader
    is in."""
    try:
        root = shell.path_word(review["root"])
    except Refused:  # no command here holds it, so the comments still reach the agent
        root = f"`{review['root']}`"
    return (
        f"\nThe repository of this review is {root}, which need not be your current "
        f"folder. When you changed code, update review {review['id']}: `{cmd} guide --update` says how, and "
        "only the parts the changed code touches are read and saved.\n"
    )


def reply_note(review, found, cmd, send):
    """How the answers are stored, for the reviewer to read them beside the comments. The numbers of the
    text are those of a send, so without one the replies name ids."""
    if not (found["comments"] or found["failedTests"]):
        return ""
    if send:
        by, option = '"n": 1', f" --send {send}"
        how = '`n` is the number below: 1, 2, or `"F1"` for a failed check.'
    else:
        by, option = '"comment": "<comment id>"', ""
        how = (
            f"`{cmd} feedback {review['id']} --json` prints the ids; a failed check takes "
            '`"test": "<test id>"`.'
        )
    return (
        "\nWhen you are done, store one reply to each, so that I can read it beside what I wrote. Put them "
        "in a JSON file in a temporary folder:\n\n"
        f'    [{{{by}, "status": "fixed", "text": "The key is made per attempt."}}]\n\n'
        f"and run `{cmd} reply {review['id']} <file>{option}`. {how} `status` is `fixed` when you changed "
        "the code, `replied` when it stays as it is or the text answers me, and `question` when you need "
        "something from me. `text` is one line.\n"
    )


def prompt(review, found, cmd, send=None):
    """The comments and failed tests as Markdown: the text an agent is sent. `cmd` is the command as
    the agent types it, and `send` the id of the send the text is of."""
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
    out.append(reply_note(review, found, cmd, send))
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
