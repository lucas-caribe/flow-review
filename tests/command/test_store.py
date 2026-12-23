"""The store under trouble: a write that fails, writers at once, the lock, and what tells the worker that
something changed. Files of the store are the user's alone."""

import json
import os
import shutil
import sqlite3
import stat
import threading
import types
from unittest import mock

from cli import main
from store import storage
from tests.support.case import (
    DURABLE,
    Case,
    Repo,
    cli,
    contents,
    fixed,
    inside,
    ref,
    review_of,
    temp,
    text,
)

REQUEST = "r-0123456789abcdef"
TO = {"kind": "chat", "chat": "c"}


class Stopped(BaseException):
    """The process ends here."""


def spec(title):
    return review_of([ref("a.txt", 2)], title=title, tests=[{"id": "t1", "title": "T"}])


def watching(before):
    """A connection that calls `before` with each statement, ahead of running it."""

    class Watched(sqlite3.Connection):
        def execute(self, sql, *values):
            before(sql)
            return super().execute(sql, *values)

    def connect(*args, **more):
        return sqlite3.connect(*args, **more, factory=Watched)

    names = {n: getattr(sqlite3, n) for n in ("Error", "OperationalError")}
    return types.SimpleNamespace(connect=connect, **names)


class Store(Case):
    def setUp(self):
        """A store with a request and a review: a comment, a mark and a send. The code has changed since."""
        super().setUp()
        self.store = temp()
        self.repo = Repo().write("a.txt", text("line 1", "one", "line 3"))
        self.repo.commit()
        self.repo.write("a.txt", text("line 1", "two", "line 3"))
        with fixed():
            self.review_id = self.save(self.store, self.repo.dir, spec("First"))
            self.diff = self.show(self.store, self.review_id)["diff"]
            self.run_all(
                (["answer", self.review_id], self.comment("c1")),
                (
                    ["answer", self.review_id],
                    {"do": "mark", "flow": "f", "step": "s", "diff": self.diff},
                ),
                (["request"], self.request(REQUEST)),
            )
            self.run_all((["send", self.review_id], self.send("s-aaaaaaaa")))
        self.repo.write("a.txt", text("new", "line 1", "two", "line 3"))

    def run_all(self, *commands):
        for args, given in commands:
            self.ok(self.store, args, given, self.repo.dir)

    def comment(self, name):
        about = {"id": name, "diff": self.diff, "file": "a.txt", "rows": [0, 0]}
        return {"do": "comment-add", **about, "text": f"Why {name}?"}

    def send(self, name):
        key = self.data(self.store, ["send", self.review_id, "--preview"])["all"]["key"]
        return {"do": "start", "send": name, "scope": "all", "key": key, "to": TO}

    def request(self, name):
        return {"do": "start", "id": name, "root": self.repo.dir, "base": "HEAD", "to": TO}

    def writes(self):
        return (
            (["save", "-", "--request", REQUEST], spec("Second")),
            (["save", "-", "--update", self.review_id], spec("Updated")),
            (["refresh", self.review_id], ""),
            (["answer", self.review_id], self.comment("c2")),
            (["send", self.review_id], self.send("s-bbbbbbbb")),
            (["user-delete", self.review_id], ""),
        )

    def copy(self):
        return shutil.copytree(self.store, os.path.join(temp(), "store"))

    def run_watched(self, store, args, given, before):
        """Runs a command with `before` called ahead of each statement, and the same times and ids."""
        with fixed(1000), mock.patch.object(storage, "sqlite3", watching(before)):
            return cli(store, args, given, self.repo.dir)

    def test_a_write_that_stops_at_any_statement_leaves_the_store_as_it_was(self):
        before = contents(self.store)
        for args, given in self.writes():
            said, whole = [], self.copy()
            done = self.run_watched(whole, args, given, said.append)
            self.assertEqual(done.code, 0, done.err)
            after = contents(whole)
            self.assertNotEqual(after, before)
            first, last = said.index("BEGIN IMMEDIATE"), len(said) - 1 - said[::-1].index("COMMIT")
            self.assertGreater(last, first + 1)
            for at in range(first, last + 1):
                self.stop_at(at, Stopped, args, given, before, after)
                if not said[at].startswith("SELECT"):
                    error = sqlite3.OperationalError("disk I/O error")
                    self.stop_at(at, error, args, given, before, after)

    def stop_at(self, at, error, args, given, before, after):
        store, count = self.copy(), [0]

        def stop(_):
            count[0] += 1
            if count[0] == at + 1:
                raise error

        with self.subTest(args=args[:3], statement=at, error=error):
            if error is Stopped:
                with self.assertRaises(Stopped):
                    self.run_watched(store, args, given, stop)
            else:
                done = self.run_watched(store, args, given, stop)
                self.assertEqual((done.code, done.out), (1, ""))
                self.assertRegex(done.err, "^flow-review: cannot use .*: disk I/O error\n$")
            self.assertEqual(contents(store), before)
            # Nothing is left to repair: the same command does its work now.
            again = self.run_watched(store, args, given, lambda _: None)
            self.assertEqual(again.code, 0, again.err)
            self.assertEqual(contents(store), after)
        shutil.rmtree(os.path.dirname(store))

    def test_a_change_that_lands_while_a_command_waits_for_its_turn_stays(self):
        other = {"do": "test", "test": "t1", "diff": self.diff, "result": "fail", "note": "Broke"}
        for args, given in self.writes()[1:5]:
            store, landed = self.copy(), []

            def land(sql, store=store, landed=landed):
                if sql == "BEGIN IMMEDIATE" and not landed:
                    landed.append(sql)
                    # Another process: its connection is its own.
                    with mock.patch.dict(storage.connections, clear=True):
                        with mock.patch.object(storage, "sqlite3", sqlite3):
                            self.ok(store, ["answer", self.review_id], other)

            done = self.run_watched(store, args, given, land)
            self.assertEqual((done.code, landed), (0, ["BEGIN IMMEDIATE"]), done.err)
            feedback = self.show(store, self.review_id)["feedback"]
            self.assertEqual(feedback["tests"]["t1"]["result"], "fail", args)
            self.assertEqual(feedback["comments"][0]["id"], "c1")

    def test_a_write_waits_for_the_one_under_way(self):
        other = sqlite3.connect(
            os.path.join(self.store, "reviews.db"), isolation_level=None, check_same_thread=False
        )
        other.execute("BEGIN IMMEDIATE")
        released = []

        def release():
            released.append(True)
            other.execute("COMMIT")

        later = threading.Timer(0.15, release)
        later.start()
        self.ok(self.store, ["archive", self.review_id])
        self.assertTrue(released)
        later.join()
        other.close()
        [listed] = self.data(self.store, ["list", "--all", "--archived", "--json"])
        self.assertTrue(listed["archived"])

    def test_a_write_that_waited_too_long_says_so_and_changes_nothing(self):
        before = contents(self.store)
        self.patch(storage, "LOCK_WAIT", 0.1)
        other = sqlite3.connect(os.path.join(self.store, "reviews.db"), isolation_level=None)
        other.execute("BEGIN IMMEDIATE")
        said = r"another command held the store for 0\.1s; nothing was changed, try again"
        self.refused(said, self.store, ["archive", self.review_id])
        other.close()
        self.assertEqual(contents(self.store), before)

    def test_a_commit_is_on_disk_when_the_command_answers(self):
        self.assertEqual(DURABLE, ("synchronous = EXTRA",))
        self.patch(storage, "PRAGMAS", DURABLE)
        with inside(self.store):
            self.assertEqual(storage.query("PRAGMA synchronous"), [(3,)])

    def test_the_files_of_the_store_are_the_users_alone(self):
        def modes(store):
            names = sorted(os.listdir(store))
            return {n: stat.S_IMODE(os.stat(os.path.join(store, n)).st_mode) for n in names}

        store = os.path.join(temp(), "new", "store")
        was = os.umask(0)
        try:
            with inside(store), storage.writing():
                storage.changed("reviews")
                # The file SQLite keeps beside the database too.
                self.assertEqual(modes(store), {"reviews.db": 0o600, "reviews.db-journal": 0o600})
        finally:
            os.umask(was)
        self.assertEqual(stat.S_IMODE(os.stat(store).st_mode), 0o700)

    def test_a_change_gives_a_new_value_to_the_stamp_or_the_notes_each_only_for_its_own_kind(self):
        def state():
            now = self.data(self.store, ["state"])
            return now["stamp"], now["notes"]

        last = state()
        answer, request = ["answer", self.review_id], ["request"]
        done = {"do": "finish", "send": "s-aaaaaaaa", "outcome": "delivered"}
        for args, given, expected in (
            (answer, self.comment("c2"), "notes"),
            (answer, self.comment("c2"), ""),
            (answer, {"do": "unmark", "flow": "f", "step": "s"}, "notes"),
            (["send", self.review_id], done, "notes"),
            (request, {"do": "end", "id": REQUEST}, "stamp"),
            (request, {"do": "dismiss", "id": REQUEST}, "stamp"),
            (request, {"do": "dismiss", "id": REQUEST}, ""),
            (["save", "-"], spec("Second"), "stamp"),
            (["seen", self.review_id], "", "stamp"),
            (["seen", self.review_id], "", ""),
            (["archive", self.review_id], "", "stamp"),
            (["restore", self.review_id], "", "stamp"),
            # The comments move to the new diff.
            (["refresh", self.review_id], "", "stamp notes"),
            (["refresh", self.review_id], "", ""),
            (["save", "-", "--update", self.review_id], spec("Updated"), "stamp"),
            (["show", self.review_id, "--json"], "", ""),
            (["user-delete", self.review_id], "", "stamp"),
        ):
            self.run_all((args, given))
            now = state()
            news = [k for k, a, b in zip(("stamp", "notes"), last, now) if a != b]
            self.assertEqual(" ".join(news), expected, args)
            last = now

    def test_reading_leaves_the_file_of_the_database_as_it_is(self):
        def file():
            with open(os.path.join(self.store, "reviews.db"), "rb") as f:
                return f.read()

        self.ok(self.store, ["refresh", self.review_id])
        self.ok(self.store, ["seen", self.review_id])
        before = file()
        name = self.show(self.store, self.review_id)["files"][0]["rows"]
        diff = self.show(self.store, self.review_id)["diff"]
        for args in (
            ["show", self.review_id],
            ["show", self.review_id, "--rows"],
            ["rows", self.review_id, diff, name],
            ["ranges", self.review_id],
            ["feedback", self.review_id],
            ["send", self.review_id, "--preview"],
            ["list", "--archived"],
            ["requests"],
            ["state"],
            ["seen", self.review_id],
            ["refresh", self.review_id, "--check"],
            ["refresh", self.review_id],
        ):
            self.ok(self.store, args, cwd=self.repo.dir)
            self.assertEqual(file(), before, args)

    def test_a_review_opens_with_the_rows_that_fit_those_of_its_flows_first(self):
        repo = Repo().write("a.txt", "one\n")
        repo.commit()
        for name in "bcd":
            repo.write(f"{name}.txt", text(*(f'{i} "é\t\\{name}' for i in range(300))))
        review_id = self.save(self.store, repo.dir, review_of([ref("d.txt", 1)]))
        review = self.show(self.store, review_id)
        names = {f["path"]: f["rows"] for f in review["files"]}
        rows = {
            path: self.ok(self.store, ["rows", review_id, review["diff"], name]).strip()
            for path, name in names.items()
        }
        size = len(rows["d.txt"].encode())
        for limit, fit in ((size * 2, "db"), (size, "d"), (size - 1, "")):
            self.patch(main, "ROWS_BYTES", limit)
            head, *printed = self.ok(self.store, ["show", review_id, "--rows"]).splitlines()
            fit = [f"{name}.txt" for name in fit]
            self.assertEqual(json.loads(head)["rows"], [names[p] for p in fit])
            self.assertEqual(printed, [rows[p] for p in fit])
