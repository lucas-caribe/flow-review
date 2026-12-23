"""Tests of the command that depend on how git answers, over git itself: ranges of commits, branches, the
refresh of a review and the classes of a change."""

from tests.command import test_classes, test_range, test_refresh, test_request
from tests.support import reviewed
from tests.support.realgit import RealGit


class Range(RealGit, test_range.Range):
    modules = (test_range,)


class Request(RealGit, test_request.Request):
    modules = (test_request,)


class Classes(RealGit, test_classes.Classes):
    modules = (test_classes,)


class Refresh(RealGit, test_refresh.Refresh):
    modules = (test_refresh, reviewed)
