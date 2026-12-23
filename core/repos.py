"""The git repositories of a workspace: the one the folder is in, and those in its folders. The plugin
and `list` share this rule (docs/store.md, "Repositories of a workspace")."""

import os
import time

from . import gitdiff
from .errors import Refused

# How far below the folder a repository is looked for, and what ends a search that runs long.
DEPTH = 2
REPOSITORIES = 50
ENTRIES = 3000
SECONDS = 2.0
SKIPPED = ("node_modules",)


def is_repository(folder):
    """Whether `folder` is the top of a working tree: it holds a `.git` folder, or the file that
    points to one."""
    git = os.path.join(folder, ".git")
    if os.path.isdir(git):
        return os.path.isfile(os.path.join(git, "HEAD"))
    try:
        with open(git, "rb") as f:
            return f.read(7) == b"gitdir:"
    except OSError:
        return False


def folders(folder):
    """The folders in `folder` to search, by name; links to folders too. A broken link or a folder
    that cannot be read is left out."""
    try:
        with os.scandir(folder) as entries:
            found = []
            for e in entries:
                if e.name.startswith(".") or e.name in SKIPPED:
                    continue
                try:
                    if e.is_dir():
                        found.append(e.name)
                except OSError:
                    pass
    except OSError:
        return []
    return sorted(found)


def find(workspace):
    """[{path, at, name, own}]: `path` is the repository's real folder, `at` that folder as reached
    from the workspace (through a link where there is one), `name` how it is told apart, and `own`
    whether it is the repository the workspace folder is in. The own one comes first."""
    workspace = os.path.abspath(workspace)
    found, seen = [], set()

    def add(at, name, own=False):
        path = os.path.realpath(at)
        if path not in seen:
            seen.add(path)
            found.append({"path": path, "at": at, "name": name, "own": own})

    try:
        top = gitdiff.root_of(workspace)
    except (Refused, OSError):
        top = None
    if top:
        add(top, os.path.basename(top), True)
    deadline = time.monotonic() + SECONDS
    left = ENTRIES
    # Level by level, so that the bounds cut the deepest folders first.
    level, visited = [(workspace, "")], {os.path.realpath(workspace)}
    for _ in range(DEPTH):
        below = []
        for folder, prefix in level:
            for name in folders(folder):
                left -= 1
                if left < 0 or len(found) >= REPOSITORIES or time.monotonic() > deadline:
                    return found
                at, shown = os.path.join(folder, name), prefix + name
                if is_repository(at):
                    add(at, shown)
                elif os.path.realpath(at) not in visited:
                    visited.add(os.path.realpath(at))
                    below.append((at, shown + "/"))
        level = below
    return found
