"""What the command's tests share: the command run in this process on a temporary store, a small review,
and reading what was stored."""

import contextlib
import datetime
import functools
import hashlib
import io
import itertools
import json
import os
import re
import sys
import time
import types
import unittest
from typing import NamedTuple
from unittest import mock

from cli import main
from core import gitdiff
from store import requests, storage

from . import standin
from .standin import Repo, temp

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
CLI = os.path.join(ROOT, "cli", "flow-review")

# No test reads the user's own files: the home folder is a temporary one, and no variable of git or Orca is
# set. Windows takes the home folder from USERPROFILE.
HOME = temp()
for _name in list(os.environ):
    if _name.startswith(("GIT_", "ORCA_", "XDG_", "FLOW_REVIEW_", "CLAUDE_CODE_")):
        del os.environ[_name]
os.environ["HOME"] = os.environ["USERPROFILE"] = HOME

# Tests write often, and none looks at what a power cut leaves.
DURABLE = storage.PRAGMAS
storage.PRAGMAS = ("synchronous = OFF",)

# The parser is the same for every run, and takes longer to build than most runs take.
main.parser = functools.lru_cache(maxsize=None)(main.parser)


WINDOWS = os.name == "nt"
no_modes = unittest.skipIf(WINDOWS, "Windows keeps no POSIX modes")
# The launcher the plugin writes, by its name in the store.
LAUNCHER = "flow-review.py" if WINDOWS else "flow-review"


def typed(path, python="python"):
    """The command at `path`, outside the home folder, as an agent types it. `path` is of one word."""
    return f"{python} -I {standin.slashed(path)}" if WINDOWS else path


class Ran(NamedTuple):
    out: str
    err: str
    code: int


@contextlib.contextmanager
def inside(store, env=None, cwd=None):
    """The process as a run of the command on `store` finds it. It opens the database anew."""
    was = os.getcwd()
    with mock.patch.dict(os.environ, {"FLOW_REVIEW_HOME": store, **(env or {})}):
        os.chdir(cwd or HOME)
        try:
            yield
        finally:
            os.chdir(was)
            close()


class Clock(datetime.datetime):
    """A clock that is a millisecond further each time it is asked."""

    ticks = 0

    @classmethod
    def now(cls, tz=None):
        cls.ticks += 1
        return START + datetime.timedelta(milliseconds=cls.ticks)


START = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc)


@contextlib.contextmanager
def fixed(start=0):
    """Every time and random value the same in each run, from the `start`th on."""
    made = itertools.count(start)
    Clock.ticks = start

    def chosen(n):
        return hashlib.sha256(str(next(made)).encode()).digest()[:n]

    clock = types.SimpleNamespace(
        datetime=Clock, timezone=datetime.timezone, timedelta=datetime.timedelta
    )
    with (
        mock.patch.object(os, "urandom", chosen),
        mock.patch.object(storage, "datetime", clock),
        mock.patch.object(requests, "datetime", clock),
        mock.patch.object(time, "time", lambda: START.timestamp()),
    ):
        yield


def close():
    while storage.connections:
        storage.connections.popitem()[1].close()


def text_of(value):
    return value if isinstance(value, (str, bytes)) else json.dumps(value)


def cli(store, args, given="", cwd=None, env=None):
    """Runs the command: `given` is its standard input, as text, bytes, or data to write as JSON."""
    raw = text_of(given)
    streams = [io.TextIOWrapper(io.BytesIO(), encoding="utf-8", newline="") for _ in range(3)]
    streams[0].buffer.write(raw if isinstance(raw, bytes) else raw.encode("utf-8", "surrogatepass"))
    streams[0].seek(0)
    stdin, stdout, stderr = streams
    with (
        inside(store, env, cwd),
        mock.patch.multiple(sys, stdin=stdin, stdout=stdout, stderr=stderr, argv=[CLI, *args]),
    ):
        try:
            code = main.main(list(args))
        except SystemExit as e:
            code = e.code
    said = []
    for stream in (stdout, stderr):
        stream.flush()
        said.append(stream.buffer.getvalue().decode())
    return Ran(*said, code)


def review_of(refs, **extra):
    """A review with one flow, `f`, of one step, `s`, that holds `refs`."""
    step = {"id": "s", "label": "Step", "refs": refs}
    return {
        "title": "A change",
        "flows": [{"id": "f", "name": "Flow", "steps": [step]}],
        **extra,
    }


def ref(file, first, last=None, **more):
    return {"file": file, "lines": [first, last or first], **more}


def text(*lines):
    return "".join(f"{line}\n" for line in lines)


def numbered(n, start=1):
    return [f"line {i}" for i in range(start, n + start)]


class Case(unittest.TestCase):
    maxDiff = None
    git = staticmethod(standin.run_git)

    def setUp(self):
        self.patch(gitdiff, "run_git", self.git)

    def patch(self, target, name, value):
        """Replaces an attribute until the end of the test."""
        patch = mock.patch.object(target, name, value)
        patch.start()
        self.addCleanup(patch.stop)

    def ok(self, store, args, given="", cwd=None, env=None):
        done = cli(store, args, given, cwd, env)
        self.assertEqual(done.code, 0, done.err)
        return done.out

    def refused(self, said, store, args, given="", cwd=None, code=1, env=None):
        """Runs a command that must be refused, with words on stderr that match `said`."""
        done = cli(store, args, given, cwd, env)
        self.assertEqual(done.code, code, f"{args} {str(given)[:300]}\n{done.out}{done.err}")
        self.assertRegex(done.err, said)
        self.assertEqual(done.out, "")
        return done.err

    def data(self, store, args, given="", cwd=None):
        return json.loads(self.ok(store, args, given, cwd))

    def save(self, store, folder, review, *args, env=None):
        """Saves a review and answers its id."""
        out = self.ok(store, ["save", "-", "--repo", folder, *args], review, env=env)
        return re.match(r"(?:saved|updated) review (\S+):", out).group(1)

    def show(self, store, review_id):
        return self.data(store, ["show", review_id, "--json"])

    def rows_of(self, store, review_id, path):
        review = self.show(store, review_id)
        name = next(f for f in review["files"] if f["path"] == path)["rows"]
        return self.data(store, ["rows", review_id, review["diff"], name]) if name else []


def rewrite(store, table, review_id, body):
    """Replaces what the store holds of a review: `body` is an object, or a text as it is."""
    key = "id" if table == "reviews" else "review"
    body = body if isinstance(body, str) else json.dumps(body)
    with inside(store), storage.writing():
        assert storage.execute(f"UPDATE {table} SET body = ? WHERE {key} = ?", body, review_id) == 1
        storage.changed(table)


def diffs_of(store, review_id):
    with inside(store):
        return [
            d
            for (d,) in storage.query(
                "SELECT id FROM diffs WHERE review = ? ORDER BY id", review_id
            )
        ]


def contents(store, review_id=None):
    """All that the store holds, by table: the rows of one review, or every row."""
    out = {}
    with inside(store):
        for (table,) in storage.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'"
        ):
            rows = storage.query(f"SELECT * FROM {table}")
            out[table] = sorted((r for r in rows if review_id in (None, r[0])), key=repr)
    return out


def raises_on_start(event, _args):
    if event in STARTS:
        raise StartedProgram(f"a test starts a program ({event} {_args[:1]})")


class StartedProgram(BaseException):
    """No handler of the command takes it."""


STARTS = (
    "subprocess.Popen",
    "os.system",
    "os.exec",
    "os.fork",
    "os.forkpty",
    "os.posix_spawn",
    "os.spawn",
    "os.startfile",
)

__all__ = [
    "CLI",
    "Case",
    "LAUNCHER",
    "Ran",
    "Repo",
    "WINDOWS",
    "cli",
    "close",
    "contents",
    "diffs_of",
    "fixed",
    "inside",
    "no_modes",
    "numbered",
]
__all__ += ["raises_on_start", "ref", "review_of", "rewrite", "temp", "text", "typed"]
