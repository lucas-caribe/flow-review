"""The store under trouble: a write that fails, writers at once, the lock, and what tells the worker that
something changed. Files of the store are the user's alone."""

import json
import os
import re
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
    no_modes,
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

    def test_an_update_is_refused_when_the_feedback_cannot_be_read_from_the_database(self):
        args, given = ["save", "-", "--update", self.review_id], spec("Updated")
        before, whole, said = contents(self.store), self.copy(), []
        self.assertEqual(self.run_watched(whole, args, given, said.append).code, 0)
        reads = [i for i, sql in enumerate(said) if sql.startswith("SELECT body FROM feedback")]
        # Once before the write, and again in it.
        begins = said.index("BEGIN IMMEDIATE")
        self.assertEqual([at > begins for at in reads], [False, True])
        for at in reads:
            error = sqlite3.OperationalError("disk I/O error")
            self.stop_at(at, error, args, given, before, contents(whole))

    def test_a_request_that_cannot_be_read_from_the_database_keeps_the_review_and_stays_open(self):
        args, given = ["save", "-", "--request", REQUEST], spec("Second")
        before, failed = contents(self.store), []

        def fail(sql):
            # The read that ties the review to its request, not the check ahead of the save.
            if sql.startswith("SELECT body FROM requests") and "BEGIN IMMEDIATE" in failed:
                failed.append("read")
                raise sqlite3.OperationalError("disk I/O error")
            if sql == "BEGIN IMMEDIATE":
                failed.append(sql)

        done = self.run_watched(self.store, args, given, fail)
        self.assertEqual((done.code, failed), (0, ["BEGIN IMMEDIATE", "read"]), done.err)
        self.assertRegex(done.out, "^saved review fr-2: Second\n")
        self.assertRegex(done.out, "warning: .* not linked to the request: .*disk I/O error\n")
        after = contents(self.store)
        self.assertEqual(after["requests"], before["requests"])
        self.assertEqual([r[0] for r in after["reviews"]], ["fr-1", "fr-2"])
        self.assertEqual(self.show(self.store, "fr-2")["title"], "Second")
        with inside(self.store):
            self.assertEqual(storage.query("PRAGMA integrity_check"), [("ok",)])
        # The store takes writes, and the request a review.
        self.assertEqual(
            self.save(self.store, self.repo.dir, spec("Third"), "--request", REQUEST), "fr-3"
        )
        self.assertEqual(self.data(self.store, ["requests", "--repo", self.repo.dir, "--json"]), [])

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

    def test_a_store_of_an_earlier_version_is_refused_and_left_as_it_is(self):
        path = os.path.join(self.store, "reviews.db")
        commands = (*self.writes(), (["list"], ""), (["state"], ""))
        with inside(self.store):
            storage.connect().execute("PRAGMA user_version = 1")
        with open(path, "rb") as f:
            before = f.read()
        said = f"^flow-review: {re.escape(path)} is from an earlier version .* Move or delete that file"
        for args, given in commands:
            self.refused(said, self.store, args, given, self.repo.dir)
        with open(path, "rb") as f:
            self.assertEqual(f.read(), before)
        os.rename(path, f"{path}.old")
        self.assertEqual(self.save(self.store, self.repo.dir, spec("New")), "fr-1")

    def test_reviews_saved_at_once_get_ids_of_their_own(self):
        landed = []

        def land(sql):
            if sql == "BEGIN IMMEDIATE" and not landed:
                landed.append(None)
                with mock.patch.dict(storage.connections, clear=True):
                    with mock.patch.object(storage, "sqlite3", sqlite3):
                        landed[0] = self.save(self.store, self.repo.dir, spec("Landed"))

        done = self.run_watched(self.store, ["save", "-"], spec("Waited"), land)
        self.assertEqual((self.review_id, landed), ("fr-1", ["fr-2"]))
        self.assertRegex(done.out, "^saved review fr-3: Waited\n")
        listed = self.data(self.store, ["list", "--all", "--json"])
        self.assertEqual({r["id"] for r in listed}, {"fr-1", "fr-2", "fr-3"})

    def test_an_id_is_never_given_again_and_a_refused_save_takes_none(self):
        other = Repo().write("a.txt", text("line 1", "one"))
        # The count is of the whole store, whatever the repository.
        self.assertEqual(self.save(self.store, other.dir, spec("Second")), "fr-2")
        self.run_all((["user-delete", "fr-2"], ""))
        self.assertEqual(self.save(self.store, self.repo.dir, spec("Third")), "fr-3")
        before = contents(self.store)
        bad = review_of([ref("a.txt", 80)])
        self.refused("lines 80", self.store, ["save", "-", "--repo", self.repo.dir], bad)
        self.assertEqual(contents(self.store), before)
        self.run_all((["user-delete", "fr-3"], ""), (["user-delete", "fr-1"], ""))
        self.assertEqual(self.save(self.store, self.repo.dir, spec("Fourth")), "fr-4")

    def test_every_command_takes_an_id_in_any_case(self):
        diff = self.show(self.store, self.review_id)["diff"]
        name = self.show(self.store, self.review_id)["files"][0]["rows"]
        place = {"diff": diff, "file": "a.txt", "rows": [0, 0]}
        self.assertEqual(self.review_id, "fr-1")
        for name_of in ("fr-1", "FR-1"):
            for args, given in (
                (["show", name_of], ""),
                (["rows", name_of, diff, name], ""),
                (["feedback", name_of], ""),
                (["feedback", name_of, "--send", "s-aaaaaaaa"], ""),
                (["ranges", name_of], ""),
                (["send", name_of, "--preview"], ""),
                (["place", name_of], place),
                (["seen", name_of], ""),
                (["finish", name_of], ""),
                (["reopen", name_of], ""),
                (["reply", name_of, "-"], [{"comment": "c1", "status": "replied", "text": "So."}]),
                (["answer", name_of], {"do": "overall", "text": name_of}),
                (["export", name_of, "--out", os.path.join(temp(), "page.html")], ""),
                (["refresh", name_of, "--check"], ""),
                (["save", "-", "--update", name_of], spec("Updated")),
            ):
                self.assertNotIn("FR-", self.ok(self.store, args, given, self.repo.dir), args)
            self.assertEqual(self.show(self.store, "fr-1")["feedback"]["overall"], name_of)
        for wrong in ("1", "fr-", "fr-0", "fr-01", "fr-1 ", "fr-\u0661", "fr-2"):
            self.refused("no review", self.store, ["show", wrong])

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
        self.ok(self.store, ["finish", self.review_id])
        self.assertTrue(released)
        later.join()
        other.close()
        [listed] = self.data(self.store, ["list", "--all", "--finished", "--json"])
        self.assertTrue(listed["finished"])

    def test_a_write_that_waited_too_long_says_so_and_changes_nothing(self):
        before = contents(self.store)
        self.patch(storage, "LOCK_WAIT", 0.1)
        other = sqlite3.connect(os.path.join(self.store, "reviews.db"), isolation_level=None)
        other.execute("BEGIN IMMEDIATE")
        said = r"another command held the store for 0\.1s; nothing was changed, try again"
        self.refused(said, self.store, ["finish", self.review_id])
        other.close()
        self.assertEqual(contents(self.store), before)

    def test_a_commit_is_on_disk_when_the_command_answers(self):
        self.assertEqual(DURABLE, ("synchronous = EXTRA",))
        self.patch(storage, "PRAGMAS", DURABLE)
        with inside(self.store):
            self.assertEqual(storage.query("PRAGMA synchronous"), [(3,)])

    @no_modes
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

    def test_on_windows_the_folder_of_the_store_takes_the_access_of_the_one_it_is_in(self):
        self.patch(storage.shell, "WINDOWS", True)
        store = os.path.join(temp(), "store")
        with mock.patch.object(os, "makedirs", wraps=os.makedirs) as made:
            with inside(store), storage.writing():
                storage.changed("reviews")
        # Python takes 0700, and no other mode, as a folder for its owner alone.
        self.assertEqual([call.kwargs["mode"] for call in made.call_args_list], [0o777])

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
            (["finish", self.review_id], "", "stamp"),
            (["reopen", self.review_id], "", "stamp"),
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
            ["list", "--finished"],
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
