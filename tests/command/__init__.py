"""The command's tests, in this process: a program that one of them starts is an error. tests/git runs some
of them over git itself, and starts it."""

import sys

from tests.support.case import raises_on_start

if "tests.git" not in sys.modules:
    sys.addaudithook(raises_on_start)
