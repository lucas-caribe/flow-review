"""The guide an agent follows. `writing.txt` is how to write a review, the same for every frontend. Each
frontend has a file of its own (`orca.txt`, `html.txt`), with the parts that depend on where the review is
read: how it is introduced, handed over, updated and answered. A `{name}` in `writing.txt` stands for the part
of that name."""

import os
import re
import shlex

FOLDER = os.path.dirname(os.path.realpath(__file__))
# Each has a file here. The first is the one `flow-review guide` prints when none is named.
FRONTENDS = ("orca", "html")
PART = re.compile(r"^=== ([a-z]+)\n", re.M)
HEADING = re.compile(r"^##+ (.+)\n", re.M)
# The sections that an update of a review takes.
UPDATING = ("Update a review", "The text", "The format")


def read(name):
    with open(os.path.join(FOLDER, name), encoding="utf-8") as f:
        return f.read()


def parts(frontend):
    """The parts of a frontend's file, by name."""
    pieces = PART.split(read(f"{frontend}.txt"))
    return {name: text.rstrip("\n") for name, text in zip(pieces[1::2], pieces[2::2])}


def request_text(request, command):
    """What a request for a review or an update asks, to print before the guide."""
    if "update" in request:
        return read("update.txt").format(
            review=request["update"],
            root=shlex.quote(request["root"]),
            cmd=command,
            id=request["id"],
        )
    root, base = shlex.quote(request["root"]), shlex.quote(request["base"])
    head = request.get("head")
    what = "the uncommitted changes" if base == "HEAD" else f"this branch against {base}"
    only = ""
    if head:
        head = shlex.quote(head)
        what = f"the commits from {base} up to {head}"
        only = (
            "\nOnly the commits are read, and the working tree can hold other code: read a file with\n"
            f"`git -C {root} show {head}:<file>`.\n"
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


def text(frontend, form, command, only=None):
    """The guide for a frontend, or the sections `only` of it. `form` is the review's format, `command` the
    command as typed."""
    whole = read("writing.txt")
    for name, part in {**parts(frontend), "format": form, "cmd": command}.items():
        whole = whole.replace("{%s}" % name, part)
    if only:
        found = sections(whole)
        return "".join(found[title] for title in only)
    return whole
