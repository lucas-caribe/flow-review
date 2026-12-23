"""The review store: where it is, its lock, and how a review is written and read. docs/store.md
describes every file. Writes happen under the exclusive lock, and each becomes visible in one rename."""

import contextlib
import datetime
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import tempfile
import time

from core.errors import Refused

FORMAT = 1
LOCK_WAIT = 30
REVIEW_ID = re.compile(r"[0-9]{8}-[0-9a-f]{6}")
DIFF_ID = re.compile(r"[0-9a-f]{16}")
# Folders being built. The lock is held while one exists, so any that is found is a leftover.
BUILDING = ".new-"
WRITING = ".tmp-"
# In a review's folder until a page has shown the review.
UNSEEN = "unseen"
# In a review's folder while the review is archived.
ARCHIVED = "archived"


def store():
    home = os.environ.get("FLOW_REVIEW_HOME")
    if not home:
        return os.path.join(os.path.expanduser("~"), ".local", "share", "flow-review")
    if not os.path.isabs(home):
        raise Refused(f"FLOW_REVIEW_HOME must be an absolute path, not {home}")
    return home


def reviews_folder():
    return os.path.join(store(), "reviews")


def review_folder(review_id):
    """The review's folder. The id is checked first, so it cannot name a folder elsewhere."""
    folder = os.path.join(reviews_folder(), review_id)
    if not REVIEW_ID.fullmatch(review_id) or not os.path.isdir(folder):
        raise Refused(
            f'no review "{review_id}" in {store()} (flow-review list --all --archived shows them)'
        )
    return folder


@contextlib.contextmanager
def lock(shared=False):
    """Holds the store's lock: one writer, or any number of readers. Waits up to LOCK_WAIT seconds."""
    os.makedirs(store(), mode=0o700, exist_ok=True)
    fd = os.open(os.path.join(store(), ".lock"), os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
    try:
        deadline = time.monotonic() + LOCK_WAIT
        while True:
            try:
                fcntl.flock(fd, (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise Refused(
                        f"another command held the store for {LOCK_WAIT}s; nothing was changed, try again"
                    ) from None
                time.sleep(0.05)
        yield
    finally:
        os.close(fd)


def now():
    """The time in UTC, as JavaScript's toISOString writes it."""
    at = datetime.datetime.now(datetime.timezone.utc)
    return at.strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def sync_folder(folder):
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def dumps(data, indent=None):
    return json.dumps(
        data, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":")
    )


def write_json(path, data, indent=2):
    write_text(path, dumps(data, indent) + "\n")


def write_text(path, text):
    """Replaces `path` in one rename, with the content on disk first (mkstemp makes it 0600)."""
    folder = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=WRITING)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    sync_folder(folder)


def read_json(path):
    """The object in `path`. A file another version wrote in a later format is refused, not guessed."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise Refused(f"cannot read {path}: {e}") from None
    if not isinstance(data, dict) or not isinstance(data.get("format"), int):
        raise Refused(f"cannot read {path}: it is not a Flow Review file")
    if data["format"] > FORMAT:
        raise Refused(f"{path} is in a later format ({data['format']}); update the plugin")
    return data


def read_list(path):
    """The list in `path`: one file's rows."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise Refused(f"cannot read {path}: {e}") from None
    if not isinstance(data, list) or not all(map(is_row, data)):
        raise Refused(f"cannot read {path}: it is not a list of rows")
    return data


def empty_feedback():
    return {
        "format": FORMAT,
        "overall": "",
        "overallUpdated": "",
        "comments": [],
        "tests": {},
        "reviewed": {},
        "sends": [],
    }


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


def read_feedback(folder):
    path = os.path.join(folder, "feedback.json")
    if not os.path.lexists(path):
        return empty_feedback()
    data = {**empty_feedback(), **read_json(path)}
    shape = {
        "overall": str,
        "overallUpdated": str,
        "comments": list,
        "tests": dict,
        "reviewed": dict,
        "sends": list,
    }
    for key, kind in shape.items():
        if not isinstance(data[key], kind):
            raise Refused(f'cannot read {path}: "{key}" is malformed')
    for number, comment in enumerate(data["comments"], 1):
        if not is_comment(comment):
            raise Refused(f"cannot read {path}: comment number {number} is malformed")
    for number, send in enumerate(data["sends"], 1):
        if not is_send(send):
            raise Refused(f"cannot read {path}: send number {number} is malformed")
    for key in ("tests", "reviewed"):
        for name, value in data[key].items():
            if not isinstance(value, dict):
                raise Refused(f'cannot read {path}: "{name}" in "{key}" is malformed')
    return data


def diff_folder(folder, diff_id):
    return os.path.join(folder, "diffs", diff_id)


def pack_diff(files):
    """(id, index, rows by file name): the diff as stored. The id is a hash of the content, so the
    same code gives the same diff."""
    listed, parts = [], {}
    for number, path in enumerate(sorted(files), 1):
        f = files[path]
        rows = f["rows"]
        name = f"files/{number:05d}.json" if rows else None
        if name:
            parts[name] = rows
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
    for name in parts:
        digest.update(dumps(parts[name]).encode())
    diff_id = digest.hexdigest()[:16]
    return diff_id, {"format": FORMAT, "id": diff_id, "files": listed}, parts


def write_diff(folder, packed):
    """Writes the diff into the review's `diffs`, unless it is there. Answers its id."""
    diff_id, index, parts = packed
    final = diff_folder(folder, diff_id)
    if os.path.isdir(final):
        return diff_id
    diffs = os.path.dirname(final)
    os.makedirs(diffs, mode=0o700, exist_ok=True)
    building = os.path.join(diffs, BUILDING + diff_id)
    os.mkdir(building, 0o700)
    os.mkdir(os.path.join(building, "files"), 0o700)
    for name, rows in parts.items():
        write_json(os.path.join(building, name), rows, indent=None)
    write_json(os.path.join(building, "index.json"), index)
    os.rename(building, final)
    sync_folder(diffs)
    return diff_id


def clean(folder):
    """Removes what an interrupted write left in `folder`."""
    with contextlib.suppress(FileNotFoundError):
        for name in os.listdir(folder):
            path = os.path.join(folder, name)
            if name.startswith(BUILDING):
                shutil.rmtree(path, ignore_errors=True)
            elif name.startswith(WRITING):
                os.unlink(path)


def create(review, packed):
    """Stores a new review; answers it with its id, times and diff."""
    with lock():
        reviews = reviews_folder()
        os.makedirs(reviews, mode=0o700, exist_ok=True)
        clean(reviews)
        stamp = now()
        while True:
            review_id = f"{stamp[:10].replace('-', '')}-{secrets.token_hex(3)}"
            if not os.path.lexists(os.path.join(reviews, review_id)):
                break
        building = os.path.join(reviews, BUILDING + review_id)
        os.mkdir(building, 0o700)
        head = {"format": FORMAT, "id": review_id, "created": stamp, "updated": stamp}
        review = {**head, "diff": write_diff(building, packed), **review}
        write_json(os.path.join(building, "feedback.json"), empty_feedback())
        write_text(os.path.join(building, UNSEEN), "")
        write_json(os.path.join(building, "review.json"), review)
        os.rename(building, os.path.join(reviews, review_id))
        sync_folder(reviews)
    return review


def replace(folder, before, after, packed, feedback, moved, always=False):
    """Replaces the review `before` with `after` and its feedback with `moved`, under the store's
    lock, writing only what differs (`always`: the review too). `packed` is its new diff, None when it
    keeps its own; `feedback` is None when it cannot be read, and is then left alone. The feedback
    goes first: until review.json is replaced the review is still on the old diff, so a refresh does
    the rest of an interrupted write. Answers (the review, whether anything changed)."""
    review_changed = always or after != before or (packed and packed[0] != before["diff"])
    if not review_changed and moved == feedback:
        return before, False
    clean(folder)
    clean(os.path.join(folder, "diffs"))
    if packed:
        after["diff"] = write_diff(folder, packed)
    if after["diff"] != before["diff"]:
        after["previous"] = before["diff"]
    elif "previous" in before:
        after["previous"] = before["previous"]
    if moved != feedback:
        write_json(os.path.join(folder, "feedback.json"), moved)
    if review_changed:
        after["updated"] = now()
        write_json(os.path.join(folder, "review.json"), after)
    drop_diffs(folder, after)
    return after, True


def drop_diffs(folder, review):
    """Removes the diffs that neither the review nor its feedback names. When the feedback cannot be
    read, all of them stay."""
    try:
        feedback = read_feedback(folder)
    except Refused:
        return
    marks = [m for steps in feedback["reviewed"].values() for m in steps.values()]
    entries = [*feedback["comments"], *feedback["tests"].values(), *marks]
    named = {e.get("diff") for e in entries if isinstance(e, dict)}
    refs = [r for f in review["flows"] for s in f["steps"] for r in s["refs"]]
    named |= {review["diff"], review.get("previous"), *(r.get("diff") for r in refs)}
    diffs = os.path.join(folder, "diffs")
    for name in os.listdir(diffs):
        if DIFF_ID.fullmatch(name) and name not in named:
            shutil.rmtree(os.path.join(diffs, name), ignore_errors=True)


def is_new(review_id):
    return os.path.lexists(os.path.join(reviews_folder(), review_id, UNSEEN))


def mark_seen(review_id):
    review_folder(review_id)
    with lock():
        with contextlib.suppress(FileNotFoundError):
            os.unlink(os.path.join(review_folder(review_id), UNSEEN))


def is_archived(review_id):
    return os.path.lexists(os.path.join(reviews_folder(), review_id, ARCHIVED))


def set_archived(review_id, archived):
    """Puts a review in the archive, or takes it out. Answers whether that changed anything."""
    review_folder(review_id)
    with lock():
        folder = review_folder(review_id)
        if is_archived(review_id) == archived:
            return False
        if archived:
            write_text(os.path.join(folder, ARCHIVED), "")
        else:
            os.unlink(os.path.join(folder, ARCHIVED))
            sync_folder(folder)
    return True


def bring_back(folder):
    """An agent updated the review in `folder`: an archived one leaves the archive, as new. Runs under
    the store's lock."""
    if os.path.lexists(os.path.join(folder, ARCHIVED)):
        write_text(os.path.join(folder, UNSEEN), "")
        os.unlink(os.path.join(folder, ARCHIVED))
        sync_folder(folder)


def delete(review_id):
    """Removes a review for good. One rename takes it out of sight, under a name that `clean` removes
    should this be cut short. A symlink in place of `reviews` or of the review is refused, and one
    inside the review is removed, never followed."""
    reviews = reviews_folder()
    folder = os.path.join(reviews, review_id)
    review_folder(review_id)
    with lock():
        review_folder(review_id)
        for path in (reviews, folder):
            if os.path.islink(path):
                raise Refused(f"{path} is a symlink; nothing was deleted")
        clean(reviews)
        leftover = os.path.join(reviews, f"{BUILDING}{review_id}-{secrets.token_hex(3)}")
        os.rename(folder, leftover)
        sync_folder(reviews)
        shutil.rmtree(leftover, ignore_errors=True)


def read_review(review_id):
    return read_json(os.path.join(review_folder(review_id), "review.json"))


def read_whole(review_id):
    """(folder, review, the diff's file list, feedback), all of the same moment."""
    if not os.path.isdir(reviews_folder()):
        review_folder(review_id)
    with lock(shared=True):
        folder = review_folder(review_id)
        review = read_review(review_id)
        index = read_json(os.path.join(diff_folder(folder, review["diff"]), "index.json"))
        return folder, review, index["files"], read_feedback(folder)


def read_all():
    """Every review with its feedback, last updated first, and the problem of each unreadable one."""
    if not os.path.isdir(reviews_folder()):
        return [], []
    found, problems = [], []
    with lock(shared=True):
        for name in sorted(os.listdir(reviews_folder())):
            if not REVIEW_ID.fullmatch(name):
                continue
            try:
                found.append((read_review(name), read_feedback(review_folder(name))))
            except Refused as e:
                problems.append(str(e))
    found.sort(key=lambda pair: (pair[0]["updated"], pair[0]["id"]), reverse=True)
    return found, problems
