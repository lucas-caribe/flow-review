"""The command as an agent types it."""

import os
import shlex
import sys

from . import storage


def command():
    """This command as an agent types it: the launcher the plugin keeps, or this copy."""
    launcher = os.path.join(storage.store(), "bin", "flow-review")
    path = launcher if os.path.isfile(launcher) else os.path.abspath(sys.argv[0])
    home = os.path.expanduser("~") + os.sep
    if path.startswith(home):
        return "~/" + shlex.quote(path[len(home) :])
    return shlex.quote(path)
