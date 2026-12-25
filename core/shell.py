"""Values as an agent types them in a command: one word that its shell neither splits, expands nor runs.
A path or a branch can come from a repository that someone else wrote."""

import os
import re
import shlex

from .errors import Refused

WINDOWS = os.name == "nt"
# On Windows the agent's shell can be PowerShell, CMD or Git Bash, and some agents hand a command to a batch
# file, which reads it again without its quotes. Letters, digits and these mean nothing to any of them, or
# mean nothing in double quotes. (tests/windows/words.json has the cases that this rule and the plugin's own
# copy of it are held to.)
BARE = "._/+~-"
QUOTED = " '(),#@"
DRIVE = re.compile(r"[A-Za-z]:(?=/)|/(?=/)")


def word(value):
    """A branch or commit as one word."""
    return windows_word(value) if WINDOWS else shlex.quote(value)


def path_word(path):
    """An absolute path as one word."""
    return windows_path(path) if WINDOWS else shlex.quote(path)


def windows_word(value):
    # PowerShell reads a bare word that starts with a digit as a number.
    return windows_quoted(value, value, value[:1].isdecimal())


def windows_path(path):
    """The path with forward slashes, which Git Bash does not take out."""
    path = path.replace("\\", "/")
    drive = DRIVE.match(path)
    if not drive:
        raise Refused(f"{path!r} is not a full path, so no command on Windows can name it")
    return windows_quoted(path, path[drive.end() :])


def windows_quoted(whole, checked, quoted=False):
    """`whole` as a word, once `checked`, the part of it that is not a drive, is safe in each shell."""
    # A shell can put the home folder in place of a leading ~, and a program take a leading - as an option.
    if checked[:1] in ("", "~", "-") or not all(
        c.isalpha() or c.isdecimal() or c in BARE + QUOTED for c in checked
    ):
        raise Refused(
            f"{whole!r} cannot go in a command on Windows, where a shell could split or run it."
            f" Letters, digits, spaces and {BARE}{QUOTED.strip()} can"
        )
    return f'"{whole}"' if quoted or any(c in QUOTED for c in checked) else whole
