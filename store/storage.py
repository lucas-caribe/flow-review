"""The review store: one SQLite database, and how a review is written and read. docs/store.md
describes it. Everything of the command that reads or writes the database goes through this module.
A write is one transaction: it is there as a whole, or not at all."""

import contextlib
import datetime
import hashlib
import json
import os
import re
import sqlite3
import zlib

from core import shell
from core.errors import Refused

# The format of the documents in the store, and that of its tables.
FORMAT = 1
LAYOUT = 2
LOCK_WAIT = 30
REVIEW_ID = re.compile(r"fr-[1-9][0-9]*")
DIFF_ID = re.compile(r"[0-9a-f]{16}")

# The two kinds of change a page tells apart: of the reviews and requests, and of the feedback.
REVIEWS = "reviews"
FEEDBACK = "feedback"

TABLES = (
    "CREATE TABLE changes (kind TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE counts (name TEXT PRIMARY KEY, last INTEGER NOT NULL)",
    "CREATE TABLE reviews (id TEXT PRIMARY KEY, root TEXT NOT NULL, updated TEXT NOT NULL,"
    " version TEXT NOT NULL, unseen INTEGER NOT NULL, archived INTEGER NOT NULL, body TEXT NOT NULL)",
    "CREATE INDEX reviews_by_root ON reviews (root)",
    "CREATE TABLE feedback (review TEXT PRIMARY KEY, body TEXT NOT NULL)",
    "CREATE TABLE sends (review TEXT NOT NULL, id TEXT NOT NULL, text TEXT NOT NULL,"
    " PRIMARY KEY (review, id))",
    "CREATE TABLE diffs (review TEXT NOT NULL, id TEXT NOT NULL, files TEXT NOT NULL,"
    " PRIMARY KEY (review, id))",
    "CREATE TABLE diff_rows (review TEXT NOT NULL, diff TEXT NOT NULL, name TEXT NOT NULL,"
    " size INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY (review, diff, name))",
    "CREATE TABLE requests (id TEXT PRIMARY KEY, root TEXT NOT NULL, at TEXT NOT NULL,"
    " review TEXT, body TEXT NOT NULL)",
)
# The tables that hold a part of a review, by its id.
PARTS = ("feedback", "sends", "diffs", "diff_rows")

PRAGMAS = (
    # A commit is on disk, with the folder's entry of its journal, when the command answers.
    "synchronous = EXTRA",
)

# The open database, by path.
connections = {}


def store():
    home = os.environ.get("FLOW_REVIEW_HOME")
    if not home:
        return os.path.join(os.path.expanduser("~"), ".local", "share", "flow-review")
    if not os.path.isabs(home):
        raise Refused(f"FLOW_REVIEW_HOME must be an absolute path, not {home}")
    return home


def database():
    return os.path.join(store(), "reviews.db")


def failure(error):
    if isinstance(error, sqlite3.OperationalError) and "locked" in str(error):
        return Refused(
            f"another command held the store for {LOCK_WAIT}s; nothing was changed, try again"
        )
    return Refused(f"cannot use {database()}: {error}")


def check_format(db):
    """The database's format: 0 while it has no tables. Another one is refused, not guessed."""
    found = db.execute("PRAGMA user_version").fetchone()[0]
    if found > LAYOUT:
        raise Refused(f"{database()} is in a later format ({found}); update the plugin")
    if 0 < found < LAYOUT:
        raise Refused(
            f"{database()} is from an earlier version of Flow Review, which this one cannot read."
            " Move or delete that file to start with an empty store"
        )
    return found


def connect(create=False):
    """The open database, or None when there is none and `create` does not ask for it."""
    path = database()
    if path in connections:
        return connections[path]
    if not os.path.isfile(path):
        if not create:
            return None
        # On Windows Python makes a folder of mode 0700 its owner's alone, and that is the administrators when an
        # administrator's terminal makes it: the user's own programs could not open it.
        os.makedirs(store(), mode=0o777 if shell.WINDOWS else 0o700, exist_ok=True)
        # SQLite gives the files it keeps beside the database the mode of the database.
        os.close(os.open(path, os.O_RDWR | os.O_CREAT, 0o600))
    db = None
    try:
        db = sqlite3.connect(path, timeout=LOCK_WAIT, isolation_level=None)
        for pragma in PRAGMAS:
            db.execute(f"PRAGMA {pragma}")
        ready = check_format(db)
    except sqlite3.Error as e:
        if db:
            db.close()
        raise failure(e) from None
    except Refused:
        db.close()
        raise
    if not ready and not create:
        db.close()
        return None
    connections[path] = db
    return db


def disconnect():
    """Closes the database, which rolls back a transaction that is open."""
    db = connections.pop(database(), None)
    if db:
        db.close()


@contextlib.contextmanager
def transaction(db, begin):
    try:
        db.execute(begin)
        yield
        db.execute("COMMIT")
    except (sqlite3.Error, UnicodeError) as e:
        disconnect()
        raise failure(e) from None
    except BaseException:
        disconnect()
        raise


@contextlib.contextmanager
def writing():
    """One write of the store: all of it, or nothing when it does not come to its end. It waits up to
    LOCK_WAIT seconds for another one. Inside a write it is a part of that one."""
    db = connect(create=True)
    if db.in_transaction:
        yield
        return
    with transaction(db, "BEGIN IMMEDIATE"):
        if not check_format(db):
            for table in TABLES:
                db.execute(table)
            db.execute(f"PRAGMA user_version = {LAYOUT}")
        yield


@contextlib.contextmanager
def reading():
    """Reads of one moment. Inside another transaction it is a part of that one."""
    db = connect()
    if db is None or db.in_transaction:
        yield
        return
    with transaction(db, "BEGIN"):
        yield


def query(sql, *values):
    """The rows a SELECT answers: none while there is no database."""
    db = connect()
    if db is None:
        return []
    try:
        return db.execute(sql, values).fetchall()
    except sqlite3.Error as e:
        raise failure(e) from None
    except UnicodeError:
        # A path that is not UTF-8. The store holds none.
        return []


def execute(sql, *values):
    """Runs a statement of a write. Answers the number of rows it changed."""
    return connect().execute(sql, values).rowcount


def changed(kind):
    """Gives `kind` a new value, for the pages that follow it. It is random: a number could come back
    after a write that was cut short, or in a database made anew."""
    execute("INSERT OR REPLACE INTO changes (kind, value) VALUES (?, ?)", kind, token())


def token():
    return os.urandom(8).hex()


def now():
    """The time in UTC, as JavaScript's toISOString writes it."""
    at = datetime.datetime.now(datetime.timezone.utc)
    return at.strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def dumps(data, indent=None):
    return json.dumps(
        data, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":")
    )


def parse(text, what):
    """The object in `text`. One that another version wrote in a later format is refused."""
    try:
        data = json.loads(text)
    except ValueError as e:
        raise Refused(f"cannot read {what}: {e}") from None
    if not isinstance(data, dict) or not isinstance(data.get("format"), int):
        raise Refused(f"cannot read {what}: it is malformed")
    if data["format"] > FORMAT:
        raise Refused(f"{what} is in a later format ({data['format']}); update the plugin")
    return data


def empty_feedback():
    return {
        "format": FORMAT,
        "overall": "",
        "overallUpdated": "",
        "comments": [],
        "tests": {},
        "reviewed": {},
        "ranges": [],
        "replies": [],
        "sends": [],
        "rounds": [],
        "pages": [],
    }


def compact(feedback):
    """The feedback as it is stored and printed: these lists are absent while there is nothing in them."""
    late = ("ranges", "replies", "rounds", "pages")
    return {k: v for k, v in feedback.items() if v or k not in late}


def is_row(row):
    kinds = (str, (int, type(None)), (int, type(None)), str)
    return isinstance(row, list) and len(row) == 4 and all(map(isinstance, row, kinds))


def is_comment(c):
    if not isinstance(c, dict) or not all(isinstance(c.get(k), str) for k in ("file", "text")):
        return False
    lines, code = c.get("lines"), c.get("code")
    return (
        c.get("side") in ("new", "old")
        and isinstance(lines, list)
        and len(lines) == 2
        and all(type(n) is int for n in lines)
        and isinstance(code, list)
        and all(map(is_row, code))
    )


def is_send(s):
    return (
        isinstance(s, dict)
        and all(isinstance(s.get(k), str) for k in ("id", "at", "outcome"))
        and all(isinstance(s.get(k), dict) for k in ("to", "comments", "tests"))
    )


def is_range(m):
    if not isinstance(m, dict) or not all(
        isinstance(m.get(k), str) for k in ("diff", "file", "at")
    ):
        return False
    rows = m.get("rows")
    return isinstance(rows, list) and len(rows) == 2 and all(type(n) is int for n in rows)


def is_reply(r):
    return (
        isinstance(r, dict)
        and all(isinstance(r.get(k), str) for k in ("of", "status", "text", "at"))
        and isinstance(r.get("comment", r.get("test")), str)
    )


def is_round(r):
    return (
        isinstance(r, dict)
        and all(isinstance(r.get(k), str) for k in ("id", "at"))
        and type(r.get("round")) is int
    )


def is_page(p):
    return isinstance(p, dict) and all(isinstance(p.get(k), str) for k in ("diff", "at"))


# The lists of the feedback, with the name of one item of each and what tells a good one.
LISTS = {
    "comments": ("comment", is_comment),
    "ranges": ("range mark", is_range),
    "replies": ("reply", is_reply),
    "sends": ("send", is_send),
    "rounds": ("round", is_round),
    "pages": ("page", is_page),
}


def parse_feedback(review_id, text):
    what = f"the feedback of review {review_id}"
    data = {**empty_feedback(), **parse(text, what)}
    shape = {
        "overall": str,
        "overallUpdated": str,
        "tests": dict,
        "reviewed": dict,
        **dict.fromkeys(LISTS, list),
    }
    for key, kind in shape.items():
        if not isinstance(data[key], kind):
            raise Refused(f'cannot read {what}: "{key}" is malformed')
    for key, (name, is_good) in LISTS.items():
        for number, item in enumerate(data[key], 1):
            if not is_good(item):
                raise Refused(f"cannot read {what}: {name} number {number} is malformed")
    for key in ("tests", "reviewed"):
        for name, value in data[key].items():
            if not isinstance(value, dict):
                raise Refused(f'cannot read {what}: "{name}" in "{key}" is malformed')
    return data


def field(review_id, table, column):
    """A column of a review's row in `reviews` or `feedback`."""
    key = "id" if table == "reviews" else "review"
    found = (
        query(f"SELECT {column} FROM {table} WHERE {key} = ?", review_id)
        if REVIEW_ID.fullmatch(review_id)
        else []
    )
    if not found:
        raise Refused(
            f'no review "{review_id}" in {store()} (flow-review list --all --finished shows them)'
        )
    return found[0][0]


def check(review_id):
    """Refuses an id the store has no review of."""
    field(review_id, "reviews", "1")


def read_review(review_id):
    return parse(field(review_id, "reviews", "body"), f"review {review_id}")


def read_feedback(review_id):
    return parse_feedback(review_id, field(review_id, "feedback", "body"))


def write_feedback(review_id, feedback):
    execute("UPDATE feedback SET body = ? WHERE review = ?", dumps(compact(feedback)), review_id)
    changed(FEEDBACK)


def pack_diff(files):
    """(id, file list, rows by name): the diff as stored, each file's rows as JSON. The id is a hash of
    the content, so the same code gives the same diff."""
    listed, parts = [], {}
    for number, path in enumerate(sorted(files), 1):
        f = files[path]
        rows = f["rows"]
        name = f"files/{number:05d}.json" if rows else None
        if name:
            parts[name] = dumps(rows).encode()
        listed.append(
            {
                **{k: f[k] for k in ("path", "old", "status", "oldMode", "newMode", "binary")},
                "noFinalNewline": f["noFinalNewline"],
                "added": sum(1 for r in rows if r[0] == "+"),
                "removed": sum(1 for r in rows if r[0] == "-"),
                "rowCount": len(rows),
                "rows": name,
            }
        )
    digest = hashlib.sha256(dumps(listed).encode())
    for body in parts.values():
        digest.update(body)
    return digest.hexdigest()[:16], listed, parts


def write_diff(review_id, packed):
    """Adds the diff to the review, unless it has it."""
    diff_id, listed, parts = packed
    if read_files(review_id, diff_id) is not None:
        return
    execute(
        "INSERT INTO diffs (review, id, files) VALUES (?, ?, ?)", review_id, diff_id, dumps(listed)
    )
    for name, body in parts.items():
        execute(
            "INSERT INTO diff_rows (review, diff, name, size, body) VALUES (?, ?, ?, ?, ?)",
            review_id,
            diff_id,
            name,
            len(body),
            # A third of the size, for little time.
            zlib.compress(body, 1),
        )


def read_files(review_id, diff_id):
    """The file list of a review's diff, or None when it has no such diff."""
    found = query("SELECT files FROM diffs WHERE review = ? AND id = ?", review_id, diff_id)
    return json.loads(found[0][0]) if found else None


def read_rows(review_id, diff_id, name):
    """The rows of one file of a review's diff as JSON, or None when it does not have them."""
    found = query(
        "SELECT body FROM diff_rows WHERE review = ? AND diff = ? AND name = ?",
        review_id,
        diff_id,
        name,
    )
    return zlib.decompress(found[0][0]) if found else None


def next_review_id():
    """The id of a new review, as a part of the write that stores it. The count outlives the reviews, so
    the id of a deleted one is never given again."""
    execute(
        "INSERT INTO counts (name, last) VALUES ('review', 1)"
        " ON CONFLICT (name) DO UPDATE SET last = last + 1"
    )
    [(number,)] = query("SELECT last FROM counts WHERE name = 'review'")
    return f"fr-{number}"


def create(review, packed):
    """Stores a new review; answers it with its id, times and diff."""
    with writing():
        stamp = now()
        review_id = next_review_id()
        head = {"format": FORMAT, "id": review_id, "created": stamp, "updated": stamp}
        review = {**head, "diff": packed[0], "written": packed[0], **review}
        write_diff(review_id, packed)
        execute(
            "INSERT INTO feedback (review, body) VALUES (?, ?)",
            review_id,
            dumps(compact(empty_feedback())),
        )
        execute(
            "INSERT INTO reviews (id, root, updated, version, unseen, archived, body)"
            " VALUES (?, ?, ?, ?, 1, 0, ?)",
            review_id,
            review["root"],
            stamp,
            token(),
            dumps(review),
        )
        changed(REVIEWS)
    return review


def replace(before, after, packed, feedback, moved, always=False):
    """Replaces the review `before` with `after` and its feedback with `moved`, in a write that is under
    way, and only what differs (`always`: the review too). `packed` is its new diff, None when it keeps
    its own; `feedback` is None when it is malformed, and is then left alone. Answers (the review,
    whether anything changed)."""
    review_id = before["id"]
    review_changed = always or after != before or (packed and packed[0] != before["diff"])
    if not review_changed and moved == feedback:
        return before, False
    if packed:
        write_diff(review_id, packed)
        after["diff"] = packed[0]
    if after["diff"] != before["diff"]:
        after["previous"] = before["diff"]
    elif "previous" in before:
        after["previous"] = before["previous"]
    if moved != feedback:
        write_feedback(review_id, moved)
    if review_changed:
        after["updated"] = now()
        execute(
            "UPDATE reviews SET updated = ?, version = ?, body = ? WHERE id = ?",
            after["updated"],
            token(),
            dumps(after),
            review_id,
        )
        changed(REVIEWS)
    if moved is not None:
        drop_diffs(after, moved)
    return after, True


def drop_diffs(review, feedback):
    """Removes the diffs that neither the review nor its feedback names."""
    marks = [m for steps in feedback["reviewed"].values() for m in steps.values()]
    entries = [
        *feedback["comments"],
        *feedback["ranges"],
        *feedback["pages"],
        *feedback["tests"].values(),
        *marks,
    ]
    named = {e.get("diff") for e in entries if isinstance(e, dict)}
    refs = [r for f in review["flows"] for s in f["steps"] for r in s["refs"]]
    named |= {
        review["diff"],
        review["written"],
        review.get("previous"),
        *(r.get("diff") for r in refs),
    }
    for (diff_id,) in query("SELECT id FROM diffs WHERE review = ?", review["id"]):
        if diff_id not in named:
            execute("DELETE FROM diff_rows WHERE review = ? AND diff = ?", review["id"], diff_id)
            execute("DELETE FROM diffs WHERE review = ? AND id = ?", review["id"], diff_id)


def flag(review_id, assignment, condition):
    """Sets the marks of a review when `condition` holds. Answers whether it did."""
    done = execute(f"UPDATE reviews SET {assignment} WHERE id = ? AND {condition}", review_id)
    if done:
        changed(REVIEWS)
    return bool(done)


def mark_seen(review_id):
    check(review_id)
    with writing():
        check(review_id)
        flag(review_id, "unseen = 0", "unseen = 1")


def is_finished(review_id):
    """The column is named `archived`."""
    return bool(field(review_id, "reviews", "archived"))


def set_finished(review_id, finished):
    """Finishes a review, or reopens it. Answers whether that changed anything."""
    check(review_id)
    with writing():
        check(review_id)
        return flag(review_id, f"archived = {int(finished)}", f"archived = {int(not finished)}")


def bring_back(review_id):
    """An agent updated the review: a finished one is open again, as new. Part of a write."""
    flag(review_id, "archived = 0, unseen = 1", "archived = 1")


def delete(review_id):
    """Removes a review for good, with all its parts. SQLite uses their space for what is written later."""
    check(review_id)
    with writing():
        check(review_id)
        for table in PARTS:
            execute(f"DELETE FROM {table} WHERE review = ?", review_id)
        execute("DELETE FROM reviews WHERE id = ?", review_id)
        changed(REVIEWS)


def read_whole(review_id):
    """(review, the diff's file list, feedback), all of the same moment."""
    with reading():
        review = read_review(review_id)
        return review, read_files(review_id, review["diff"]), read_feedback(review_id)


def read_open(review_id, limit):
    """What a page shows of a review as it opens it, of one moment: (version, review, file list, names,
    rows). The rows, as JSON, are those of the files in `names`: first the files of the flows in their
    order, then the others, each while `limit` bytes hold it."""
    with reading():
        version = field(review_id, "reviews", "version")
        review = read_review(review_id)
        diff_id = review["diff"]
        files = read_files(review_id, diff_id)
        sizes = dict(
            query(
                "SELECT name, size FROM diff_rows WHERE review = ? AND diff = ?",
                review_id,
                diff_id,
            )
        )
        named = {f["path"]: f["rows"] for f in files}
        refs = [r["file"] for f in review["flows"] for s in f["steps"] for r in s["refs"]]
        names, rows = [], []
        for name in dict.fromkeys([*map(named.get, refs), *named.values()]):
            if name in sizes and sizes[name] <= limit:
                limit -= sizes[name]
                names.append(name)
                rows.append(read_rows(review_id, diff_id, name))
        return version, review, files, names, rows


def read_all(roots=None):
    """The reviews of the repositories `roots`, or of all, last updated first, each as (review,
    feedback, whether it is new, whether it is finished); and the problem of each unreadable one."""
    where = ""
    if roots is not None:
        where = f" WHERE root IN ({', '.join('?' * len(roots))})"
    found, problems = [], []
    for review_id, body, answers, unseen, finished in query(
        "SELECT id, reviews.body, feedback.body, unseen, archived FROM reviews"
        f" JOIN feedback ON review = id{where} ORDER BY updated DESC, reviews.rowid DESC",
        *(roots or ()),
    ):
        try:
            review = parse(body, f"review {review_id}")
            found.append((review, parse_feedback(review_id, answers), bool(unseen), bool(finished)))
        except Refused as e:
            problems.append(str(e))
    return found, problems


def state():
    """What the plugin's worker follows: where the database is, a value that changes with the reviews and
    requests and one that changes with the feedback, and the reviews there are."""
    with reading():
        values = dict(query("SELECT kind, value FROM changes"))
        reviews = query("SELECT id, version, archived FROM reviews ORDER BY id")
    return {
        "database": database(),
        "stamp": values.get(REVIEWS, ""),
        "notes": values.get(FEEDBACK, ""),
        "reviews": [{"id": i, "version": v, "finished": bool(a)} for i, v, a in reviews],
    }
