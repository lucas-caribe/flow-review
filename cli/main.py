"""The commands: what each takes, checks and prints."""

import argparse
import functools
import json
import os
import sys

import guide
from core import classes, coverage, feedback, gitdiff, repos, shell, spec
from core.errors import Refused
from frontends.html import page, pasted
from store import marks, refresh, replies, requests, rounds, sends, storage, todo
from store.answers import apply as apply_change, place as place_rows
from store.diffs import open_stored
from store.launcher import command, own_command

from .session import caller_session

ABOUT = """\
Stores code reviews that explain a change by the runtime flows it touches, and reads back what the
reviewer answered. Reviews live outside the repository, so nothing is written in it.

flow-review guide says how to write a review, update one and work through the reviewer's comments.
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

  flows   Runtime paths from entry to output, not lists of files: 4 to 8, fewer for a small
          change, of 4 to 8 steps each.
  ids     Letters, digits, dots, dashes and underscores, unique in their list. Keep them in an
          update: the reviewer's marks and test results are tied to them. A requirement's id is
          any text.
  status  covered: the change does it. partial: some of it is done, and note says what is missing.
          missing: it was asked for in this change and is not there. later: it is not meant for
          this change.
  kind    Default step.    change  Default changed; same is a step the change leaves as it was.
  refs    file is the path from the repository's top folder. lines is [first, last], counted from
          1, on the new side. Deleted lines take "side": "old". A new-side range also takes the
          deleted lines inside it and at its edges. Unchanged code can be referenced too, also in
          a file the change does not touch. Binary and empty files have no lines to reference.
"""

STORE = """\
A review's id is fr- and a number, like fr-12, counted over the whole store. FR-12 is taken too.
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


def read_change(root, base, at=None, end=None):
    """(what the review records about the workspace, its files, notes to print). `at` is (branch,
    HEAD, commit to compare with) when it is known, and `end` the last commit of a range, as asked."""
    branch, head, commit = at or gitdiff.resolve(root, base, end)
    files, nested = gitdiff.collect(root, commit, head if end else None)
    if not files:
        hint = " (a committed change needs --base <branch>)" if base == "HEAD" else ""
        raise Refused(f"no changes in {root}{f' up to {end}' if end else ''} against {base}{hint}")
    about = {
        "root": root,
        "branch": branch,
        "base": {"ref": base, "commit": commit},
        "head": head,
        **({"headRef": end} if end else {}),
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
    if about.get("headRef"):
        print(f"head      {about['head'][:12]} (its commits only, not the working tree)")


def cmd_guide(args):
    request = None if args.request is None else requests.open_request(args.request)
    ahead = guide.request_text(request, command(), shell.path_word, shell.word) if request else ""
    cmd = command() if args.frontend == "orca" else own_command()
    only = guide.UPDATING if args.update or (request and "update" in request) else None
    print(ahead + guide.text(args.frontend, FORMAT, cmd, only, shell.WINDOWS), end="")
    return 0


def cmd_changes(args):
    about, files, notes = read_change(gitdiff.root_of(args.repo), args.base, end=args.head)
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


def workspace_of(args, before):
    """(root, base, what `read_change` takes as `at` and as `end`) to diff: an update keeps those of `before`, the
    stored review, unless told otherwise."""
    if before is None:
        return gitdiff.root_of(args.repo or "."), args.base or "HEAD", None, args.head
    if args.repo is not None and gitdiff.root_of(args.repo) != before["root"]:
        raise Refused(f"review {args.update} is of {before['root']}, not of {args.repo}")
    at = refresh.base_of(before, args.base, args.head)
    return (
        before["root"],
        args.base or before["base"]["ref"],
        at,
        args.head or before.get("headRef"),
    )


def checked(args, raw, before):
    """(the review `raw` asks for, the files of its diff, what `save` says of the change). `before` is the
    stored review it updates."""
    root, base, at, end = workspace_of(args, before)
    about, files, notes = read_change(root, base, at, end)
    commit = about["base"]["commit"]
    bare = [f for _, f in sorted(files.items()) if not any(r[0] != " " for r in f["rows"])]
    lost = []
    if args.part:
        raw, lost = refresh.joined(before, raw, commit, files)
    written, problems = spec.check(raw)
    covered, bad = coverage.measure(root, commit, files, written["flows"])
    problems += lost + bad
    if problems:
        lines = "\n".join(f"  {p}" for p in problems)
        raise Refused(f"nothing was saved, {count(len(problems), 'problem')}:\n{lines}")
    written.setdefault("title", about["branch"] or os.path.basename(root))
    session = caller_session(os.environ)
    review = {**about, **({"session": session} if session else {}), "coverage": covered, **written}
    return review, files, (bare, notes)


def cmd_save(args):
    if args.part and args.update is None:
        args.wrong("--part needs --update")
    raw = read_input(args.file)
    if args.request is not None and not requests.REQUEST_ID.fullmatch(args.request):
        print(f"warning: {args.request} is not a request id, so it was ignored", file=sys.stderr)
        args.request = None
    if args.request is not None:
        requests.check_save(args.request, args.update)
    problem = None
    said = None

    def write(before):
        nonlocal said
        review, files, said = checked(args, raw, before)
        return review, files

    def answer(stored):
        nonlocal problem
        if args.request is not None:
            problem = requests.link(args.request, stored)

    if args.update is None:
        review, files = write(None)
        packed = storage.pack_diff(files)
        # The request ends as its review comes.
        with storage.writing():
            review = storage.create(review, packed)
            answer(review)
        left_out, others = review["coverage"]["leftOut"], 0
    else:
        finished = storage.is_finished(args.update)
        review, (left_out, others) = refresh.update(args.update, write, answer)
    print(
        f"{'saved' if args.update is None else 'updated'} review {review['id']}: {review['title']}"
    )
    if args.update is not None and finished:
        print("it was finished, and is open again")
    if problem:
        print(f"warning: the review is saved, but not linked to the request: {problem}")
    print_change(review)
    covered = review["coverage"]
    print(f"changed lines in a flow: {covered['inFlows']}/{covered['changed']}")
    new = "" if args.update is None else "new and edited lines "
    print_left_out(f"{new}in no flow", left_out, others, review["id"])
    bare, notes = said
    if bare:
        print("\nchanged with no lines to reference:")
        for f in bare:
            print(f"  {shown(f['path'])} [{describe_file(f)}]")
    for note in notes:
        print(note)
    return 0


def print_left_out(heading, refs, others, review_id):
    """Prints changed lines in no flow, a line for each file, and the number of the `others`."""
    if refs:
        print(f"\n{heading} (each range can be used as a ref):")
    for path in dict.fromkeys(r["file"] for r in refs):
        ranges = [ranged(r["side"], r["lines"]) for r in refs if r["file"] == path]
        print(f"  {shown(path)}: {', '.join(ranges)}")
    if others:
        try:
            cmd = command()
        except Refused:  # its path cannot go in a command, and the review is saved by now
            cmd = "flow-review"
        print(
            f"\n{count(others, 'other changed line')} in no flow, unchanged since the review was last"
            f" written; `{cmd} todo {review_id} --all` lists every line in no flow"
        )


def print_json(data):
    print(storage.dumps(data, indent=2))


# Where the agent's JSON goes on more lines than one: each field of an object here has a line of its own,
# and so has each item of a list.
LINES = {
    "overview": {"built": [None], "requirements": [None]},
    "flows": [{"steps": [None]}],
    "tests": [None],
}


def laid_out(value, lines, pad=""):
    """`value` as JSON, on the lines that `lines` asks for."""
    if not value or not lines:
        return json.dumps(value, ensure_ascii=False)
    deep = pad + " "
    if isinstance(value, dict):
        parts = [
            f"{json.dumps(k, ensure_ascii=False)}: {laid_out(v, lines.get(k), deep)}"
            for k, v in value.items()
        ]
        start, end = "{}"
    else:
        parts = [laid_out(v, lines[0], deep) for v in value]
        start, end = "[]"
    return f"{start}\n{deep}" + f",\n{deep}".join(parts) + f"\n{pad}{end}"


def source_of(review, flow_ids, about):
    """The agent's fields of a review: all, or the flows `flow_ids`, and with `about` all but the flows."""
    whole = {k: review[k] for k in spec.FIELDS if k in review}
    if not (flow_ids or about):
        return whole
    known = [f["id"] for f in review["flows"]]
    for name in flow_ids:
        if name not in known:
            raise Refused(f'review {review["id"]} has no flow "{name}" (it has {", ".join(known)})')
    out = {k: v for k, v in whole.items() if about and k != "flows"}
    if flow_ids:
        out["flows"] = [f for f in review["flows"] if f["id"] in flow_ids]
    return out


def workspace_root(folder):
    """The repository's top folder, or the folder itself when it is in none (or is gone)."""
    try:
        return gitdiff.root_of(folder)
    except Refused:
        return os.path.realpath(folder)


def roots_of(args):
    """The repositories a `list` or `requests` is of: those given with --root, else those of the
    workspace at --repo, whose own comes first."""
    if args.root:
        # As the store has them: on Windows a path can be written in other ways.
        return [os.path.realpath(root) for root in args.root]
    own = workspace_root(args.repo)
    return [own, *(r["path"] for r in repos.find(args.repo) if r["path"] != own)]


def cmd_repos(args):
    print_json(repos.find(args.repo))
    return 0


def cmd_list(args):
    roots = None if args.all else roots_of(args)
    root = roots and roots[0]
    found, problems = storage.read_all(roots)
    keys = ("id", "title", "root", "branch", "base", "head", "created", "updated", "diff")
    hidden = 0
    out = []
    for review, answers, new, finished in found:
        if finished and not args.finished:
            hidden += 1
            continue
        got = feedback.gather(review, answers)
        entry = {k: review[k] for k in keys}
        entry["changed"] = review["coverage"]["changed"]
        entry["inFlows"] = review["coverage"]["inFlows"]
        entry["comments"] = len(got["comments"])
        entry["failedTests"] = len(got["failedTests"])
        entry["new"] = new
        if finished:
            entry["finished"] = True
        went = [s for s in answers["sends"] if s.get("outcome") != "sending"]
        if went:
            entry["send"] = {k: went[-1][k] for k in ("id", "at", "to")}
        out.append(entry)
    for problem in problems:
        print(f"flow-review: {problem}", file=sys.stderr)
    if args.json:
        print_json(out)
        return 0
    if not out:
        print("no reviews" if args.all else f"no reviews of {root}")
    for e in out:
        where = f"  {e['root']}" if args.all or e["root"] != root else ""
        print(
            f"{e['id']}  {e['updated'][:16].replace('T', ' ')}  {e['title']}"
            f"  ({count(e['comments'], 'comment')}, {count(e['failedTests'], 'failed test')}"
            f"{', finished' if e.get('finished') else ''}){where}"
        )
    if hidden:
        print(f"{hidden} finished, not listed (--finished lists them too)")
    return 0


# The rows that come with a review as a page opens it. Larger files are read when they are shown.
ROWS_BYTES = 8 * 1024 * 1024


def cmd_show(args):
    if (args.flow or args.about) and not args.source:
        args.wrong("--flow and --about need --source")
    if args.out is not None and not args.source:
        args.wrong("--out needs --source")
    if args.rows:
        return show_open(args.id)
    if args.feedback:
        print_json(marks.feedback_of(args.id))
        return 0
    review, files, answers = storage.read_whole(args.id)
    if args.source:
        source = laid_out(source_of(review, args.flow, args.about), LINES)
        if args.out is None:
            print(source)
        else:
            write_source(args.out, source)
        return 0
    if args.json:
        print_json({**review, "files": files, "feedback": storage.compact(answers)})
        return 0
    got = feedback.gather(review, answers)
    print(f"{review['id']}: {review['title']}")
    if review.get("summary"):
        print(review["summary"])
    print_change(review)
    print(f"created   {review['created']}\nupdated   {review['updated']}")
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


def write_source(out, source):
    """Writes the file itself: a shell can write what it redirects in another encoding, as Windows
    PowerShell does, and `save` reads UTF-8."""
    path = os.path.abspath(out)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(f"{source}\n")
    print(f"wrote {path}")


def print_lines(lines):
    """Prints texts that are UTF-8 already, one on each line."""
    sys.stdout.flush()
    for line in lines:
        sys.stdout.buffer.write(line)
        sys.stdout.buffer.write(b"\n")


def show_open(review_id):
    version, review, files, names, rows = storage.read_open(review_id, ROWS_BYTES)
    shown = {k: v for k, v in review.items() if k != "session"}
    head = {"version": version, "review": {**shown, "files": files}, "rows": names}
    print_lines([storage.dumps(head).encode(), *rows])
    return 0


def cmd_rows(args):
    print_lines([storage.read_rows(args.id, args.diff, args.name) or b"null"])
    return 0


def cmd_state(args):
    with storage.reading():
        print_json({**storage.state(), "updates": requests.answered()})
    return 0


def cmd_feedback(args):
    if args.send is not None:
        print(sends.text(args.id, args.send), end="")
        return 0
    review, _, answers = storage.read_whole(args.id)
    found = feedback.gather(review, answers)
    if args.json:
        about = {k: review[k] for k in ("id", "title", "root", "branch", "base", "diff")}
        print_json({**about, **found})
    elif found["comments"] or found["failedTests"] or found["overall"].strip():
        print(feedback.prompt(review, found, command()), end="")
    else:
        print(f"review {args.id} has no comments and no failed tests")
    return 0


def cmd_answer(args):
    changed = apply_change(args.id, read_input("-"))
    print("saved" if changed else "nothing to change")
    return 0


def cmd_ranges(args):
    print_json(marks.report(args.id))
    return 0


def cmd_classes(args):
    with storage.reading():
        review = storage.read_review(args.id)
        files = open_stored(args.id, review["diff"]).whole()
    # Outside the transaction: it reads the repository, which can take long.
    end = review["head"] if review.get("headRef") else None
    try:
        graph, _, _ = classes.build(review["root"], files, end)
    except (Refused, OSError):
        raise
    except Exception as e:  # code that its parser cannot take
        raise Refused(f"the classes were not worked out ({type(e).__name__}: {e})") from e
    print(storage.dumps({"diff": review["diff"], **graph}))
    return 0


def cmd_reply(args):
    changed, waiting = replies.apply(args.id, read_input(args.file), args.send)
    print("saved" if changed else "nothing to change")
    if waiting:
        print(f"no reply yet to: {', '.join(waiting)}")
    return 0


# Orca's limit for a page shown in a chat.
INLINE_KB = 512


def cmd_export(args):
    path, size, review, notes = page.write(args.id, args.out, own_command())
    covered = review["coverage"]
    print(f"wrote {path} ({size // 1024} KB)")
    if size >= INLINE_KB * 1024:
        print(f"too large to show in an Orca chat ({INLINE_KB} KB at most): open it in a browser")
    print(f"changed lines in a flow: {covered['inFlows']}/{covered['changed']}")
    for note in notes:
        print(note)
    return 0


def cmd_paste(args):
    try:
        with sys.stdin.buffer if args.file == "-" else open(args.file, "rb") as f:
            data = f.read()
    except OSError as e:
        raise Refused(f"cannot read {args.file}: {e.strerror}") from None
    name = "standard input" if args.file == "-" else args.file
    state, text = pasted.read(data, name)
    review, answers, record, known, lost = rounds.take(state, text, own_command())
    print(
        f"{'read already' if known else 'read'}: round {record['round']} of review {review['id']}, {review['title']}"
    )
    send = next((s for s in answers["sends"] if s["id"] == record.get("send")), None)
    if send is None:
        held = {i for s in answers["sends"] for i in s["comments"]}
        drafts = sum(1 for c in state["comments"] if c["id"] not in held)
        print(f"progress only: {count(drafts, 'draft comment')}, and nothing to reply to")
    else:
        failed = len(send["tests"])
        print(f"{count(len(send['comments']), 'comment')}, {count(failed, 'failed check')}")
    done = count(len(state["reviewed"]), "reviewed step")
    print(
        f"{done}, {count(len(state['ranges']), 'reviewed range')}, {count(len(state['tests']), 'test result')}"
    )
    for what in lost:
        print(f"left out: {what}")
    if state["diff"] != review["diff"]:
        print("the page showed an earlier version of the code: what was found is where it is now")
    if send and send["numbers"]:
        print(
            f"\nstore your replies with: {own_command()} reply {review['id']} <file> --send {send['id']}"
        )
        print(f"its numbers: {', '.join(send['numbers'])}")
    return 0


def cmd_send(args):
    if args.send is not None and not args.preview:
        args.wrong("--send needs --preview")
    if args.preview:
        print_json(sends.preview(args.id, args.send))
    else:
        print("saved" if sends.apply(args.id, read_input("-")) else "changed")
    return 0


def cmd_refresh(args):
    if args.check:
        print("changed" if refresh.has_changed(args.id) else "same")
        return 0
    review, answers, changed = refresh.refresh(args.id)
    print(
        f"{'refreshed' if changed else 'nothing changed in'} review {review['id']}: {review['title']}"
    )
    print_change(review)
    covered = review["coverage"]
    print(f"changed lines in a flow: {covered['inFlows']}/{covered['changed']}")
    lost = [c for c in feedback.gather(review, answers)["comments"] if not c["current"]]
    print(f"{count(len(answers['comments']), 'comment')}, {len(lost)} outdated")
    for c in lost:
        print(f"  {shown(c['file'])} {ranged(c['side'], c['lines'])} (as it was)")
    steps = [
        f"flow {f['id']}, step {s['id']}"
        for f in review["flows"]
        for s in f["steps"]
        if any(r.get("diff") for r in s["refs"])
    ]
    print(f"{count(len(steps), 'step')} outdated")
    for step in steps:
        print(f"  {step}")
    return 0


def cmd_todo(args):
    review, outdated, left_out, others, files = todo.read(args.id)
    heading = "new and edited lines in no flow"
    if args.all:
        heading, left_out, others = "lines in no flow", review["coverage"]["leftOut"], 0
    print_change(review)
    if not (outdated or files):
        print("\nnothing to update: the code is the one the review was written for")
        others = 0
    if outdated:
        print("\noutdated steps, with the lines they had in the earlier code:")
        for flow, step, refs in outdated:
            lost = ", ".join(f"{shown(r['file'])} {ranged(r['side'], r['lines'])}" for r in refs)
            print(f"  flow {flow}, step {step}: {lost}")
    print_left_out(heading, left_out, others, review["id"])
    if args.all and not left_out:
        print("\nno changed line is in no flow")
    if files:
        print("\nfiles changed since the review was written, with their new and edited lines:")
        for f in files:
            print(f"  {todo_file(f)}")
    return 0


def todo_file(f):
    if f["file"] is None:
        return f"{shown(f['path'])} [no longer in the change]"
    lines = [ranged("new", pair) for pair in f["lines"]]
    lines += [f"lines removed after {n}" if n else "lines removed at the top" for n in f["removed"]]
    steps = f"; steps {', '.join(f['steps'])} are there" if f["steps"] else ""
    return f"{shown(f['path'])} [{describe_file(f['file'])}] {', '.join(lines)}".rstrip() + steps


def cmd_place(args):
    print_json(place_rows(args.id, read_input("-")))
    return 0


def cmd_seen(args):
    storage.mark_seen(args.id)
    return 0


def cmd_finish(args):
    changed = storage.set_finished(args.id, True)
    print(f"finished review {args.id}" if changed else f"review {args.id} is finished already")
    return 0


def cmd_reopen(args):
    changed = storage.set_finished(args.id, False)
    print(f"reopened review {args.id}" if changed else f"review {args.id} is not finished")
    return 0


def cmd_request(args):
    requests.apply(read_input("-"))
    print("saved")
    return 0


def cmd_requests(args):
    print_json(requests.waiting(roots_of(args)))
    return 0


def cmd_branches(args):
    print_json(gitdiff.branches(gitdiff.root_of(args.repo)))
    return 0


def cmd_compare(args):
    files = gitdiff.count_changed(gitdiff.root_of(args.repo), args.base, args.head)
    print_json({"files": files})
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
  {"do": "range-mark", "diff": "<diff id>", "file": "app/charge.py", "rows": [3, 5]}
  {"do": "range-unmark", "diff": "<diff id>", "file": "app/charge.py", "rows": [3, 5]}
  {"do": "range-mark|range-unmark", "diff": "<diff id>",
   "ranges": [{"file": "app/charge.py", "rows": [3, 5]}, ...]}     all of them, or none

  rows   The first and last row of the file's rows in that diff, counted from 0.
  diff   The review's, or an earlier one it still has: a comment made on that one goes where its
         code is now, or is kept as outdated.
  flow   With step, the context of a comment; both can be left out.
  test   Takes "result", "note" or both; only what is given changes. "diff" goes with a result and
         with a test's first entry.
  mark   Marks the step's ranges too, and unmark takes both away. A step whose ranges are all marked
         is marked with the last one. `ranges <id>` lists the ranges, with their rows.
"""


REPLIES = """\
the replies' JSON, a list. Each names one comment or failed test, and all are stored or none:
  [{"n": 1, "status": "fixed", "text": "The key is made per attempt."},
   {"n": "F1", "status": "question", "text": "Which card did you use?"},
   {"comment": "c-5d1f", "status": "replied", "text": "The gateway needs that order."},
   {"n": 2, "remove": true}]

  n        The number in the text of the send that --send names: 1, 2, or "F1" for a failed test.
  comment  Without a send, the id of the comment, as `feedback <id> --json` prints it.
  test     The same for a failed test.
  status   fixed: the code was changed. replied: it stays as it is, or the answer is in the text.
           question: you need to know something from the reviewer.
  text     One line.
  remove   Takes a reply back. Without a send, the last one to that comment or test.
"""


SEND = """\
the step's JSON, one object:
  {"do": "start", "send": "s-1f0c9a2b", "scope": "new|all", "key": "<key of the preview>",
   "to": {"kind": "chat|terminal", "chat": "...", "terminal": "...", "workspace": "...",
          "agent": "claude", "label": "...", "started": true}}
  {"do": "finish", "send": "s-1f0c9a2b", "to": {...},
   "outcome": "delivered|pending|unconfirmed|unknown|failed"}

  scope    new: what no send that went holds as it is now. all: everything.
  outcome  delivered and pending went; unconfirmed and unknown may have; a failed one is removed.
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
        p.set_defaults(run=run, wrong=p.error)
        return p

    base = (
        "what to compare with: HEAD for the uncommitted changes, or a branch or commit for"
        " everything since HEAD left it, uncommitted changes included"
    )
    review = {"type": str.lower, "help": "the review's id, like fr-12"}
    end = (
        "review the commits from --base up to this branch or commit, read from git alone: the working"
        " tree and what is checked out do not matter"
    )
    p = command(
        "guide",
        cmd_guide,
        "print how to write a review, update one and work through its comments",
    )
    p.add_argument(
        "--for",
        dest="frontend",
        choices=guide.FRONTENDS,
        default=guide.FRONTENDS[0],
        help="where the review is read: Flow Review in Orca (the default), or a standalone HTML page",
    )
    which = p.add_mutually_exclusive_group()
    which.add_argument(
        "--update",
        action="store_true",
        help="print only how to update a review, its texts and the format",
    )
    which.add_argument(
        "--request",
        metavar="ID",
        help="say first what a request of Flow Review asks for; for an update, print only the parts of the"
        " guide it needs",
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
    p.add_argument("--head", metavar="REF", help=end)

    p = command(
        "save",
        cmd_save,
        "check a review and store it, or update one",
        "Prints the review's id and the changed lines in no flow: for\n"
        "an update those that are new or edited since the review was last written, with the number of the\n"
        "others.\n"
        "When anything is wrong, every problem is listed, nothing is stored and the exit code is 1.",
        FORMAT,
    )
    p.add_argument("file", help="the review's JSON file, or - for standard input")
    p.add_argument("--request", metavar="ID", help="the request of Flow Review this review answers")
    p.add_argument(
        "--update",
        metavar="ID",
        type=str.lower,
        help="replace this review's content and diff; comments, test results and marks stay, and a"
        " finished review is open again",
    )
    p.add_argument(
        "--part",
        action="store_true",
        help="with --update: replace only what the file holds. Its flows, requirements and tests take the"
        " place of those with the same id or are added, and any other field replaces the stored one."
        " {} replaces nothing, and says that the review fits the present code. To remove something,"
        " save the whole review",
    )
    p.add_argument(
        "--repo", help="a folder in the repository (default: this one, or the updated review's)"
    )
    p.add_argument(
        "--base",
        help=f"{base} (default: HEAD, or the updated review's, with the commit it started from)",
    )
    p.add_argument("--head", metavar="REF", help=f"{end} (default: the updated review's)")

    root_help = "list these repositories' only, without a search (repeatable)"
    p = command(
        "list",
        cmd_list,
        "list a workspace's reviews, last updated first",
        "Those of every repository the folder is in or holds.",
    )
    p.add_argument("--repo", default=".", help="the workspace's folder (default: this one)")
    p.add_argument("--root", action="append", metavar="REPOSITORY", help=root_help)
    p.add_argument("--all", action="store_true", help="the reviews of every workspace")
    p.add_argument("--finished", action="store_true", help="list the finished reviews too")
    p.add_argument("--json", action="store_true", help="print a JSON list")

    p = command("show", cmd_show, "print a review")
    p.add_argument("id", **review)
    how = p.add_mutually_exclusive_group()
    how.add_argument(
        "--source",
        action="store_true",
        help="print it as the JSON save takes, to edit and save with --update",
    )
    p.add_argument(
        "--flow",
        action="append",
        default=[],
        metavar="FLOW",
        help="with --source: print only this flow (repeatable), to save with --update and --part",
    )
    p.add_argument(
        "--about",
        action="store_true",
        help="with --source: print the title, summary, overview and tests, and only the flows --flow names",
    )
    p.add_argument(
        "--out",
        metavar="FILE",
        help="with --source: write it to this file, as UTF-8, instead of printing it",
    )
    how.add_argument(
        "--json",
        action="store_true",
        help="print all of it as JSON: the review, its file list and the reviewer's feedback",
    )
    how.add_argument(
        "--feedback",
        action="store_true",
        help='print the reviewer\'s feedback alone, as JSON, with the ranges of each step as "steps"',
    )
    how.add_argument(
        "--rows",
        action="store_true",
        help="print what a page opens a review with, as lines of JSON: the review with its file list,"
        ' then the rows of each file its "rows" names',
    )

    p = command(
        "rows",
        cmd_rows,
        "print the rows of one file of a stored diff, as JSON",
        "Prints null when\nthe review does not have them any more.",
    )
    p.add_argument("id", **review)
    p.add_argument("diff", help="the diff's id")
    p.add_argument("name", help='the "rows" of the file in the list that show --json prints')

    p = command(
        "feedback",
        cmd_feedback,
        "print a review's comments and failed tests, as a prompt to work through",
    )
    p.add_argument("id", **review)
    how = p.add_mutually_exclusive_group()
    how.add_argument("--json", action="store_true", help="print them as JSON")
    how.add_argument(
        "--send",
        metavar="SEND",
        help="print what this send to an agent holds, as it was when it was sent",
    )

    p = command(
        "answer",
        cmd_answer,
        "apply one change of the reviewer's to a review's feedback",
        "The change is read as JSON from standard input.",
        CHANGE,
    )
    p.add_argument("id", **review)

    p = command(
        "reply",
        cmd_reply,
        "store what you answer to the reviewer's comments and failed tests",
        "Another reply to the same\n"
        "text of a comment or test takes the place of the one before. With --send, it prints the\n"
        "numbers that have no reply yet.",
        REPLIES,
    )
    p.add_argument("id", **review)
    p.add_argument("file", help="the replies' JSON file, or - for standard input")
    p.add_argument("--send", metavar="SEND", help="the send whose numbers the replies name")

    p = command(
        "export",
        cmd_export,
        "write a review as a standalone HTML page",
        "One file that works offline, with\n"
        "the review, its code, and the marks, results, comments and replies there are. What the reviewer\n"
        "does on it comes back with `paste`.",
    )
    p.add_argument("id", **review)
    p.add_argument(
        "--out",
        metavar="FILE",
        help="the page to write (default: a new file in $ORCA_CHAT_SCRATCH_DIR, else in"
        " a new temporary folder)",
    )

    p = command(
        "paste",
        cmd_paste,
        "store what a reviewer did on the HTML page, from the prompt they pasted",
        "Takes what Submit and Copy\n"
        "state copy: the whole paste, or its flow-review-state block. The block names the review. Reading\n"
        "the same paste again changes nothing. It prints the send whose numbers `reply` takes.",
    )
    p.add_argument("file", help="a file with the paste, or - for standard input")

    p = command(
        "ranges",
        cmd_ranges,
        "print the ranges of each step and which are reviewed, as JSON",
    )
    p.add_argument("id", **review)

    p = command(
        "classes",
        cmd_classes,
        "print the classes and functions of a review's change and how they connect, as JSON",
        "It reads the\ncode the review holds, and from the repository the untouched classes that code refers to.",
    )
    p.add_argument("id", **review)

    p = command(
        "send",
        cmd_send,
        "record a send of a review's comments and failed tests to an agent",
        "It sends nothing itself: Flow\n"
        "Review does, in Orca. The step to record is read as JSON from standard input. It prints\n"
        '"saved", or "changed" when a send is not what the review holds now, and then stores nothing.',
        SEND,
    )
    p.add_argument("id", **review)
    p.add_argument(
        "--preview",
        action="store_true",
        help="store nothing and read nothing; print what a send would hold, as JSON",
    )
    p.add_argument(
        "--send",
        metavar="SEND",
        help="with --preview: the id the send will have, which its text names",
    )

    p = command(
        "refresh",
        cmd_refresh,
        "load the present code into a review",
        "Comments, refs and reviewed\n"
        "steps are found by their code. What is not found is outdated: it keeps its original lines, and\n"
        "each refresh looks for it again. A review of the uncommitted changes keeps comparing with the\n"
        "commit it started from.",
    )
    p.add_argument("id", **review)
    p.add_argument(
        "--check",
        action="store_true",
        help='change nothing; print "changed" when a refresh would load other code, else "same", as for a finished review',
    )

    p = command(
        "todo",
        cmd_todo,
        "list what an update of a review has to look at",
        "Outdated steps, the lines in no\n"
        "flow that are new or edited since the review was written, with the number of the others, and the\n"
        "files that changed since. It reads the code the last `refresh` loaded.",
    )
    p.add_argument("id", **review)
    p.add_argument(
        "--all",
        action="store_true",
        help="list every changed line in no flow, also when there is nothing to update",
    )

    p = command(
        "place",
        cmd_place,
        "find rows of an earlier diff in a review's present one",
        "Reads from standard input\n"
        '{"diff": "<diff id>", "file": "app/charge.py", "rows": [3, 5]}\n'
        "and prints the same for the review's diff, with the rows as code, or null when they are not\n"
        "found.",
    )
    p.add_argument("id", **review)

    p = command("seen", cmd_seen, "record that a page has shown a review, so that it is not new")
    p.add_argument("id", **review)

    p = command(
        "finish",
        cmd_finish,
        "finish a review: out of the list, with the code it has",
        "It keeps its diff, comments, test\n"
        "results and marks. `list --finished` lists it, and `reopen` or an update brings it back.",
    )
    p.add_argument("id", **review)
    p = command(
        "reopen",
        cmd_reopen,
        "open a finished review again: back in the list, and following the code",
    )
    p.add_argument("id", **review)

    command(
        "request",
        cmd_request,
        "record a step of a request for a new review or an update",
        "Flow Review sends requests; this only stores them. The step is read as JSON from standard\n"
        'input: {"do": "start|finish|end|dismiss", "id": "r-<16 hex>", ...}.',
    )
    p = command("requests", cmd_requests, "list a workspace's requests that have nothing saved yet")
    p.add_argument("--repo", default=".", help="the workspace's folder (default: this one)")
    p.add_argument("--root", action="append", metavar="REPOSITORY", help=root_help)
    p.add_argument("--json", action="store_true", help="print a JSON list")

    command(
        "state",
        cmd_state,
        "print what tells that the store has changed, as JSON",
        "For Flow Review's pages.",
    )

    p = command("repos", cmd_repos, "list the repositories of a workspace, as JSON")
    p.add_argument("--repo", default=".", help="the workspace's folder (default: this one)")
    p.add_argument("--json", action="store_true", help="print JSON")

    p = command("branches", cmd_branches, "list the branches a review can be compared with")
    p.add_argument("--repo", default=".", help="a folder in the repository (default: this one)")
    p.add_argument("--json", action="store_true", help="print JSON")

    p = command("compare", cmd_compare, "count the files that differ from a base")
    p.add_argument("--repo", default=".", help="a folder in the repository (default: this one)")
    p.add_argument("--base", default="HEAD", help=f"{base} (default: HEAD)")
    p.add_argument("--head", metavar="REF", help="count the commits up to this branch or commit")
    p.add_argument("--json", action="store_true", help="print JSON")
    return top


# What the plugin's worker calls once the user has confirmed a deletion in the sidebar. The parser does
# not know it, so no help and no error names it to an agent.
USER_DELETE = "user-delete"


def user_delete(review_id):
    if caller_session(os.environ):
        raise Refused("only the user can do that, in Flow Review's sidebar")
    storage.check(review_id)
    with storage.writing():
        storage.delete(review_id)
        requests.forget(review_id)
    return 0


def main(argv):
    """Runs the command; answers the exit code."""
    if len(argv) == 2 and argv[0] == USER_DELETE:
        run = functools.partial(user_delete, argv[1])
    else:
        args = parser().parse_args(argv)
        run = functools.partial(args.run, args)
    try:
        return run()
    except Refused as e:
        print(f"flow-review: {e}", file=sys.stderr)
    except BrokenPipeError:
        raise
    except OSError as e:
        print(f"flow-review: {e}", file=sys.stderr)
    return 1
