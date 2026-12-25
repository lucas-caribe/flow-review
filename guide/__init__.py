"""The guide an agent follows. `writing.txt` is how to write a review, the same for every frontend. Each
frontend has a file of its own (`orca.txt`, `html.txt`), with the parts that depend on where the review is
read: how it is introduced, handed over, updated and answered. A `{name}` in `writing.txt` stands for the part
of that name."""

import os
import re

FOLDER = os.path.dirname(os.path.realpath(__file__))
# Each has a file here. The first is the one `flow-review guide` prints when none is named.
FRONTENDS = ("orca", "html")
PART = re.compile(r"^=== ([a-z]+)\n", re.M)
HEADING = re.compile(r"^##+ (.+)\n", re.M)
# The sections that an update of a review takes.
UPDATING = ("Update a review", "The text", "The format")
# How a commit's files are copied into a folder. PowerShell garbles what one program pipes to another, and Git
# Bash's tar takes the drive of a path for the name of a host.
COPY = "`git archive <head> | tar -x -C <folder>`, which leaves"
WINDOWS_COPY = (
    "`git archive -o <folder>/code.tar <head>`, and unpack it with `tar -x -f code.tar` in that folder. It"
    " leaves"
)


def read(name):
    with open(os.path.join(FOLDER, name), encoding="utf-8") as f:
        return f.read()


def parts(frontend):
    """The parts of a frontend's file, by name."""
    pieces = PART.split(read(f"{frontend}.txt"))
    return {name: text.rstrip("\n") for name, text in zip(pieces[1::2], pieces[2::2])}


def request_text(request, command, path_word, word):
    """What a request for a review or an update asks, to print before the guide. `path_word` and `word` make
    one word of a path, and of a branch or commit, for the shell of the agent."""
    if "update" in request:
        return read("update.txt").format(
            review=request["update"],
            root=path_word(request["root"]),
            cmd=command,
            id=request["id"],
        )
    root, base = path_word(request["root"]), word(request["base"])
    head = request.get("head")
    what = "the uncommitted changes" if base == "HEAD" else f"this branch against {base}"
    only = ""
    if head:
        head = word(head)
        # PowerShell ends a word where its double quotes end.
        file = f'{head[:-1]}:<file>"' if head.endswith('"') else f"{head}:<file>"
        what = f"the commits from {base} up to {head}"
        only = (
            "\nOnly the commits are read, and the working tree can hold other code: read a file with\n"
            f"`git -C {root} show {file}`.\n"
        )
    return read("request.txt").format(
        what=what,
        root=root,
        repo=root,
        only=only,
        range=f"--base {base}{f' --head {head}' if head else ''}",
        cmd=command,
        id=request["id"],
    )


def sections(whole):
    """The sections of a guide, by title, each up to the next heading of any level."""
    starts = [(m[1], m.start()) for m in HEADING.finditer(whole)]
    ends = [start for _, start in starts[1:]] + [len(whole)]
    return {title: whole[start:end] for (title, start), end in zip(starts, ends)}


def text(frontend, form, command, only=None, windows=False):
    """The guide for a frontend, or the sections `only` of it. `form` is the review's format, `command` the
    command as typed. `windows`: the agent's shell is one of Windows."""
    whole = read("writing.txt")
    if windows:
        whole = whole.replace(COPY, WINDOWS_COPY)
    for name, part in {**parts(frontend), "format": form, "cmd": command}.items():
        whole = whole.replace("{%s}" % name, part)
    if only:
        found = sections(whole)
        return "".join(found[title] for title in only)
    return whole
