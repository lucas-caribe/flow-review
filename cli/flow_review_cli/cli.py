"""The commands: what each takes, checks and prints."""

import argparse
import json
import os
import sys

from . import coverage, feedback, gitdiff, spec, storage
from .answers import apply as apply_change
from .errors import Refused

ABOUT = """\
Stores code reviews that explain a change by the runtime flows it touches, and reads back what the
reviewer answered. Reviews live outside the repository, so nothing is written in it.

To write a review:
  1. flow-review changes            lists the changed lines (--base main for a whole branch).
                                    Read the diff itself and the new files too.
  2. Write the review as JSON (below), outside the repository.
  3. flow-review save review.json   checks it and stores it with its own copy of the diff. When
                                    anything is wrong it lists every problem, stores nothing and
                                    exits 1. It also lists the changed lines that are in no flow.
  4. To correct or extend it:       flow-review save review.json --update <id>
     The file replaces the whole review; the reviewer's comments, test results and marks stay.
To act on the reviewer's answers:   flow-review feedback <id>
"""

FORMAT = """\
the review's JSON (* = required; any other field is refused):
  {"title": "Checkout: retry soft declines", "summary": "one line",
   "overview": {
     "source": "where the requirements came from", "built": ["what the change does", "..."],
     "requirements": [{"id"*: "AC1", "title"*: "short", "status"*: "covered|partial|missing|later",
       "text": "what it asks", "note": "gap or caveat", "example": "input -> result",
       "flows": ["checkout"]}]},
   "flows"*: [{"id"*: "checkout", "name"*: "Declined card", "why": "what the path does, what changed",
     "steps"*: [{"id"*: "charge", "label"*: "charge(): paid or declined?",
       "kind": "entry|step|decision|data|config|output|test", "change": "new|changed|same",
       "note": "...", "check": "a question for the reviewer", "example": "...",
       "refs": [{"file"*: "app/charge.py", "lines"*: [10, 42], "side": "new|old"}]}],
     "edges": [["charge", "soft"], ["soft", "retry", "optional label"]]}],
   "tests": [{"id"*: "t1", "title"*: "what it proves", "covers": ["AC1"], "flow": "checkout",
     "setup": "data to have first", "steps": ["do this"], "expect": "what to see",
     "example": "..."}]}

  flows   Runtime paths from entry to output, not lists of files: 4 to 8, of 4 to 8 steps each.
  ids     Letters, digits, dots, dashes and underscores, unique in their list. Keep them in an
          update: the reviewer's marks and test results are tied to them. A requirement's id is
          any text.
  kind    Default step.    change  Default changed; same is a step the change leaves as it was.
  refs    file is the path from the repository's top folder. lines is [first, last], counted from
          1, on the new side. Deleted lines take "side": "old". A new-side range also takes the
          deleted lines inside it and at its edges. Unchanged code can be referenced too, also in
          a file the change does not touch. Binary and empty files have no lines to reference.
"""

STORE = """\
The store is ~/.local/share/flow-review, or the absolute path in FLOW_REVIEW_HOME.
Exit codes: 0 done, 1 refused (the reason is on stderr), 2 wrong usage.
"""


def shown(path):
    """A path as one line: quoted as JSON when it holds a quote or a control character."""
    plain = path.isprintable() and '"' not in path
    return path if plain else json.dumps(path, ensure_ascii=False)


def ranged(side, lines):
    text = str(lines[0]) if lines[0] == lines[1] else f"{lines[0]}-{lines[1]}"
    return f"old {text}" if side == "old" else text


def count(n, one):
    return f"{n} {one}{'' if n == 1 else 's'}"


def describe_file(f):
    """What happened to a file as a whole."""
    parts = [f["status"]]
    if f["old"]:
        parts[0] += f" from {shown(f['old'])}"
    if f["binary"]:
        parts.append("binary")
    modes = f["oldMode"], f["newMode"]
    if all(modes) and modes[0] != modes[1]:
        parts.append(f"mode {modes[0]} to {modes[1]}")
    return ", ".join(parts)


def read_change(root, base):
    """(what the review records about the workspace, its files, notes to print)."""
    branch, head, commit = gitdiff.resolve(root, base)
    files, nested = gitdiff.collect(root, commit)
    if not files:
        hint = " (a committed change needs --base <branch>)" if base == "HEAD" else ""
        raise Refused(f"no changes in {root} against {base}{hint}")
    about = {
        "root": root,
        "branch": branch,
        "base": {"ref": base, "commit": commit},
        "head": head,
    }
    notes = [f"left out, a repository of its own: {shown(n)}" for n in nested]
    return about, files, notes


def print_change(about):
    base = about["base"]
    print(f"workspace {about['root']}")
    print(f"branch    {about['branch'] or '(none)'}")
    if base["ref"] == "HEAD":
        at = base["commit"][:12] if base["commit"] else "none, there are no commits yet"
        print(f"base      {at} (uncommitted changes)")
    else:
        print(f"base      {base['commit'][:12]} (where the branch left {base['ref']})")


def cmd_changes(args):
    about, files, notes = read_change(gitdiff.root_of(args.repo), args.base)
    print_change(about)
    print()
    added = removed = 0
    for path in sorted(files):
        rows = files[path]["rows"]
        plus = sum(1 for r in rows if r[0] == "+")
        minus = sum(1 for r in rows if r[0] == "-")
        added, removed = added + plus, removed + minus
        ranges = ", ".join(ranged(*s) for s in coverage.summary(rows))
        what = describe_file(files[path])
        if ranges:
            print(f"{shown(path)} [{what}, +{plus} -{minus}] {ranges}")
        else:
            print(f"{shown(path)} [{what}, no changed lines]")
    print(f"\n{count(len(files), 'file')}, +{added} -{removed}")
    for note in notes:
        print(note)
    return 0


def read_input(name):
    try:
        if name == "-":
            return spec.parse(sys.stdin.buffer.read(), "standard input")
        with open(name, "rb") as f:
            return spec.parse(f.read(), name)
    except OSError as e:
        raise Refused(f"cannot read {name}: {e.strerror}") from None


def workspace_of(args):
    """(root, base) to diff: an update keeps the review's own unless told otherwise."""
    if args.update is None:
        return gitdiff.root_of(args.repo or "."), args.base or "HEAD"
    before = storage.read_review(args.update)
    if args.repo is not None and gitdiff.root_of(args.repo) != before["root"]:
        raise Refused(f"review {args.update} is of {before['root']}, not of {args.repo}")
    if gitdiff.root_of(before["root"]) != before["root"]:
        raise Refused(f"{before['root']}, which review {args.update} is of, is not a repository")
    return before["root"], args.base or before["base"]["ref"]


def cmd_save(args):
    raw = read_input(args.file)
    root, base = workspace_of(args)
    written, problems = spec.check(raw)
    about, files, notes = read_change(root, base)
    changed = sorted(files)
    covered, bad = coverage.measure(root, about["base"]["commit"], files, written["flows"])
    problems += bad
    if problems:
        lines = "\n".join(f"  {p}" for p in problems)
        raise Refused(f"nothing was saved, {count(len(problems), 'problem')}:\n{lines}")
    written.setdefault("title", about["branch"] or os.path.basename(root))
    review = {**about, "coverage": covered, **written}
    packed = storage.pack_diff(files)
    if args.update is None:
        review = storage.create(review, packed)
    else:
        review = storage.update(args.update, review, packed)
    print(
        f"{'saved' if args.update is None else 'updated'} review {review['id']}: {review['title']}"
    )
    print_change(about)
    print_coverage(covered, [files[p] for p in changed])
    for note in notes:
        print(note)
    return 0


def print_coverage(covered, files):
    print(f"changed lines in a flow: {covered['inFlows']}/{covered['changed']}")
    if covered["leftOut"]:
        print("\nin no flow (each can be used as a ref):")
        for ref in covered["leftOut"]:
            print(f"  {shown(ref['file'])} {ranged(ref['side'], ref['lines'])}")
    bare = [f for f in files if not any(r[0] != " " for r in f["rows"])]
    if bare:
        print("\nchanged with no lines to reference:")
        for f in bare:
            print(f"  {shown(f['path'])} [{describe_file(f)}]")


def print_json(data):
    print(storage.dumps(data, indent=2))


def workspace_root(folder):
    """The repository's top folder, or the folder itself when it is in none (or is gone)."""
    try:
        return gitdiff.root_of(folder)
    except Refused:
        return os.path.realpath(folder)


def cmd_list(args):
    found, problems = storage.read_all()
    if not args.all:
        root = workspace_root(args.repo)
        found = [pair for pair in found if pair[0]["root"] == root]
    keys = ("id", "title", "root", "branch", "base", "head", "created", "updated", "diff")
    out = []
    for review, answers in found:
        got = feedback.gather(review, answers)
        entry = {k: review[k] for k in keys}
        entry["changed"] = review["coverage"]["changed"]
        entry["inFlows"] = review["coverage"]["inFlows"]
        entry["comments"] = len(got["comments"])
        entry["failedTests"] = len(got["failedTests"])
        out.append(entry)
    for problem in problems:
        print(f"flow-review: {problem}", file=sys.stderr)
    if args.json:
        print_json(out)
    elif not out:
        print("no reviews" if args.all else f"no reviews of {root}")
    else:
        for e in out:
            where = f"  {e['root']}" if args.all else ""
            print(
                f"{e['id']}  {e['updated'][:16].replace('T', ' ')}  {e['title']}"
                f"  ({count(e['comments'], 'comment')}, {count(e['failedTests'], 'failed test')}){where}"
            )
    return 0


def cmd_show(args):
    folder, review, files, answers = storage.read_whole(args.id)
    if args.json:
        print_json({**review, "folder": folder, "files": files, "feedback": answers})
        return 0
    got = feedback.gather(review, answers)
    print(f"{review['id']}: {review['title']}")
    if review.get("summary"):
        print(review["summary"])
    print_change(review)
    print(f"created   {review['created']}\nupdated   {review['updated']}\nfolder    {folder}")
    print(
        f"changed lines in a flow: {review['coverage']['inFlows']}/{review['coverage']['changed']}"
    )
    print("\nflows:")
    for flow in review["flows"]:
        done = answers["reviewed"].get(flow["id"], {})
        steps = sum(1 for s in flow["steps"] if s["id"] in done)
        print(f"  {flow['id']}: {flow['name']} ({steps}/{len(flow['steps'])} steps reviewed)")
    print("\nfiles:")
    for f in files:
        print(f"  {shown(f['path'])} [{describe_file(f)}, +{f['added']} -{f['removed']}]")
    ran = sum(1 for t in review["tests"] if answers["tests"].get(t["id"], {}).get("result"))
    print(
        f"\n{count(len(got['comments']), 'comment')}, {ran}/{len(review['tests'])} tests run,"
        f" {len(got['failedTests'])} failed"
    )
    return 0


def cmd_feedback(args):
    _, review, _, answers = storage.read_whole(args.id)
    found = feedback.gather(review, answers)
    if args.json:
        about = {k: review[k] for k in ("id", "title", "root", "branch", "base", "diff")}
        print_json({**about, **found})
    elif found["comments"] or found["failedTests"] or found["overall"].strip():
        print(feedback.prompt(review, found), end="")
    else:
        print(f"review {args.id} has no comments and no failed tests")
    return 0


def cmd_answer(args):
    changed = apply_change(args.id, read_input("-"))
    print("saved" if changed else "nothing to change")
    return 0


CHANGE = """\
the change's JSON, one object; "do" says which change, and no other field is taken:
  {"do": "comment-add", "id": "c-1", "diff": "<diff id>", "file": "app/charge.py",
   "rows": [3, 5], "flow": "checkout", "step": "charge", "text": "..."}
  {"do": "comment-edit", "id": "c-1", "text": "..."}
  {"do": "comment-remove", "id": "c-1"}
  {"do": "overall", "text": "..."}                     a blank text removes it
  {"do": "test", "test": "t1", "diff": "<diff id>", "result": "pass|fail|null", "note": "..."}
  {"do": "test-remove", "test": "t1"}
  {"do": "mark", "flow": "checkout", "step": "charge", "diff": "<diff id>"}
  {"do": "unmark", "flow": "checkout", "step": "charge"}

  rows   The first and last row of the file's rows in that diff, counted from 0.
  flow   With step, the context of a comment; both can be left out.
  test   Takes "result", "note" or both; only what is given changes. "diff" goes with a result and
         with a test's first entry.
"""


def parser():
    raw = argparse.RawDescriptionHelpFormatter
    top = argparse.ArgumentParser(
        prog="flow-review",
        description=ABOUT,
        epilog=f"{FORMAT}\n{STORE}",
        formatter_class=raw,
        allow_abbrev=False,
    )
    subs = top.add_subparsers(dest="command", required=True, metavar="command", title="commands")

    def command(name, run, short, about="", epilog=None):
        text = f"{short[0].upper()}{short[1:]}. {about}".strip()
        p = subs.add_parser(
            name,
            help=short,
            description=text,
            epilog=epilog,
            formatter_class=raw,
            allow_abbrev=False,
        )
        p.set_defaults(run=run)
        return p

    base = (
        "what to compare with: HEAD for the uncommitted changes, or a branch or commit for"
        " everything since HEAD left it, uncommitted changes included"
    )
    p = command(
        "changes",
        cmd_changes,
        "list the changed lines, as ranges to use in refs",
        "Untracked files are included.\n"
        'A plain range is on the new side; "old 5-6" is deleted lines, for a ref with "side": "old".',
    )
    p.add_argument("--repo", default=".", help="a folder in the repository (default: this one)")
    p.add_argument("--base", default="HEAD", help=f"{base} (default: HEAD)")

    p = command(
        "save",
        cmd_save,
        "check a review and store it, or update one",
        "Prints the review's id and the changed lines in no flow.\n"
        "When anything is wrong, every problem is listed, nothing is stored and the exit code is 1.",
        FORMAT,
    )
    p.add_argument("file", help="the review's JSON file, or - for standard input")
    p.add_argument(
        "--update",
        metavar="ID",
        help="replace this review's content and diff; comments, test results and marks stay",
    )
    p.add_argument(
        "--repo", help="a folder in the repository (default: this one, or the updated review's)"
    )
    p.add_argument("--base", help=f"{base} (default: HEAD, or the updated review's)")

    p = command("list", cmd_list, "list a workspace's reviews, last updated first")
    p.add_argument("--repo", default=".", help="a folder in the repository (default: this one)")
    p.add_argument("--all", action="store_true", help="the reviews of every workspace")
    p.add_argument("--json", action="store_true", help="print a JSON list")

    p = command("show", cmd_show, "print a review")
    p.add_argument("id")
    p.add_argument(
        "--json",
        action="store_true",
        help="print all of it as JSON: the review, its file list and the reviewer's feedback",
    )

    p = command(
        "feedback",
        cmd_feedback,
        "print a review's comments and failed tests, as a prompt to work through",
    )
    p.add_argument("id")
    p.add_argument("--json", action="store_true", help="print them as JSON")

    p = command(
        "answer",
        cmd_answer,
        "apply one change of the reviewer's to a review's feedback",
        "The change is read as JSON from standard input.",
        CHANGE,
    )
    p.add_argument("id")
    return top


def main(argv):
    """Runs the command; answers the exit code."""
    args = parser().parse_args(argv)
    try:
        return args.run(args)
    except Refused as e:
        print(f"flow-review: {e}", file=sys.stderr)
    except BrokenPipeError:
        raise
    except OSError as e:
        print(f"flow-review: {e}", file=sys.stderr)
    return 1
