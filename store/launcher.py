"""The command as an agent types it."""

import os
import re
import shlex
import sys

from core import shell
from core.errors import Refused

from . import storage

# The names the plugin's worker tries on Windows, in its order (PYTHONS in frontends/orca/src/python.ts).
PYTHONS = ("python", "py", "python3")


def launcher_path():
    return os.path.join(
        storage.store(), "bin", "flow-review.py" if shell.WINDOWS else "flow-review"
    )


def command():
    """This command as an agent types it: the launcher the plugin keeps, or this copy."""
    launcher = launcher_path()
    return typed(launcher) if os.path.isfile(launcher) else own_command()


def own_command():
    """This copy of the command as an agent types it, or only its name where no command can hold its path:
    what prints it, the HTML page among others, works without."""
    try:
        return typed(os.path.abspath(sys.argv[0]))
    except Refused:
        return "flow-review"


def typed(path):
    if shell.WINDOWS:
        return f"{python_name()} -I {shell.windows_path(os.path.normpath(path))}"
    home = os.path.expanduser("~") + os.sep
    if path.startswith(home):
        return "~/" + shlex.quote(path[len(home) :])
    return shlex.quote(path)


def python_name():
    """Windows only: the name agents run Python under. The launcher says which one the worker found.
    Without a launcher it is the first on PATH that is not empty, as the Microsoft Store's stubs are."""
    try:
        with open(launcher_path(), encoding="utf-8") as f:
            named = re.search(r'^PYTHON = "(\w+)"$', f.read(), re.M)
    except (OSError, ValueError):
        named = None
    if named and named[1] in PYTHONS:
        return named[1]
    for name in PYTHONS:
        for folder in filter(os.path.isabs, os.get_exec_path()):
            path = os.path.join(folder, f"{name}.exe")
            if os.path.isfile(path) and os.path.getsize(path):
                return name
    return PYTHONS[0]
