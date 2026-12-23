"""The command as an agent types it."""

import os
import shlex
import sys

from . import storage


def command():
    """This command as an agent types it: the launcher the plugin keeps, or this copy."""
    launcher = os.path.join(storage.store(), "bin", "flow-review")
    return typed(launcher) if os.path.isfile(launcher) else own_command()


def own_command():
    """This copy of the command as an agent types it."""
    return typed(os.path.abspath(sys.argv[0]))


def typed(path):
    home = os.path.expanduser("~") + os.sep
    if path.startswith(home):
        return "~/" + shlex.quote(path[len(home) :])
    return shlex.quote(path)
