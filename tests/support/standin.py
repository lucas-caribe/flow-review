"""A stand-in for git. A repository's working tree is a temporary folder; its commits, branches and index
are data here. `run_git` takes the place of the one in core/gitdiff.py and answers in git's own output
format, so all that reads that output is under test. tests/git compares it with git itself."""

import atexit
import difflib
import fnmatch
import hashlib
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from collections import Counter

from core import gitdiff

NULL = "0" * 40
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
LINK = "120000"


class UnknownGit(BaseException):
    """The command ran git in a way the stand-in does not know. No handler of the command takes it."""


def slashed(folder):
    """A folder as git prints it."""
    return folder.replace(os.sep, "/")


# Everything the test process and the programs it starts make in the temporary folder goes in this one.
TEST_TMP = tempfile.mkdtemp(prefix="flow-review-tests-")
tempfile.tempdir = os.environ["TMPDIR"] = os.environ["TEMP"] = os.environ["TMP"] = TEST_TMP


def remove_read_only(remove, path, _):
    """Removes what Windows refuses to while it is read-only, as git's object files are."""
    if os.name != "nt":
        raise  # the error that rmtree is handling
    os.chmod(path, stat.S_IWRITE)
    remove(path)


@atexit.register
def remove_test_tmp():
    """Removes the folder when the process ends. KEEP_TEST_TMP=1 keeps it and prints where it is."""
    if os.environ.get("KEEP_TEST_TMP"):
        print(f"test files kept in {TEST_TMP}", file=sys.stderr)
        return
    try:
        shutil.rmtree(TEST_TMP, onerror=remove_read_only)
    except OSError as e:
        print(f"cannot remove the test files in {TEST_TMP}: {e}", file=sys.stderr)


def temp():
    return os.path.realpath(tempfile.mkdtemp(prefix="flow-review-"))


# The repositories of the test process, by the name each keeps in its .git folder.
repositories = {}


class Repo:
    """A repository on `main`, in a new temporary folder or in `folder`."""

    def __init__(self, folder=None):
        self.dir = folder or temp()
        self.commits = {}  # id: (tree, parents, time)
        self.refs = {}
        self.remote_head = None
        self.head = "refs/heads/main"  # a ref, or a commit when detached
        self.index = set()
        self.added = {}  # by index file, the untracked files that go in the diff made with it
        name = f"standin-{len(repositories)}"
        repositories[name] = self
        os.makedirs(os.path.join(self.dir, ".git"))
        for file, text in (("HEAD", "ref: refs/heads/main\n"), ("standin", name)):
            with open(os.path.join(self.dir, ".git", file), "w", encoding="utf-8") as f:
                f.write(text)

    def path(self, *parts):
        return os.path.join(self.dir, *parts)

    def write(self, path, content):
        raw = content if isinstance(content, bytes) else content.encode()
        os.makedirs(os.path.dirname(self.path(path)), exist_ok=True)
        with open(self.path(path), "wb") as f:
            f.write(raw)
        return self

    def remove(self, *paths):
        for path in paths:
            os.unlink(self.path(path))
        return self

    def move(self, old, new):
        os.rename(self.path(old), self.path(new))
        return self

    def id_of(self, ref):
        """The commit a name stands for, or None."""
        name, _, back = ref.partition("~")
        full = [name, f"refs/heads/{name}", f"refs/remotes/{name}"]
        at = self.refs.get(self.head, self.head) if name == "HEAD" else None
        for one in full:
            at = at or self.refs.get(one)
        at = at or name
        for _ in range(int(back or 0)):
            at = (self.commits[at][1] or [None])[0] if at in self.commits else None
        return at if at in self.commits else None

    def commit(self, *merged):
        """Commits the whole working tree; `merged` are the branches it merges. Answers the commit's id."""
        tree = self.tree()
        parents = [p for p in map(self.id_of, ("HEAD", *merged)) if p]
        number = len(self.commits)
        about = repr((number, parents, sorted(tree.items())))
        commit = hashlib.sha1(about.encode()).hexdigest()
        self.commits[commit] = (tree, parents, number)
        self.index = set(tree)
        if self.head in self.commits:
            self.head = commit
        else:
            self.refs[self.head] = commit
        return commit

    def branch(self, name, at="HEAD"):
        self.refs[f"refs/heads/{name}"] = self.id_of(at)
        return self

    def remote(self, name, at="HEAD"):
        self.refs[f"refs/remotes/{name}"] = self.id_of(at)
        return self

    def drop_branch(self, name):
        self.refs.pop(f"refs/heads/{name}", None)
        return self

    def switch(self, name, new=False):
        """Checks out a branch, or detaches HEAD at a commit: changes go, and untracked files stay. A `new`
        branch is made at HEAD, and then all files stay as they are."""
        if new:
            self.branch(name)
            self.head = f"refs/heads/{name}"
            return self
        target = self.commits[self.id_of(name)][0]
        for path in self.index:
            if os.path.lexists(self.path(path)):
                os.unlink(self.path(path))
        for path in target:
            self.restore(path, name)
        self.index = set(target)
        ref = f"refs/heads/{name}"
        self.head = ref if ref in self.refs else self.id_of(name)
        return self

    def restore(self, path, commit="HEAD"):
        mode, raw = self.commits[self.id_of(commit)][0][path]
        if mode == LINK:
            os.symlink(os.fsdecode(raw), self.path(path))
        else:
            self.write(path, raw)
            os.chmod(self.path(path), int(mode, 8) & 0o777)

    def ignored(self, path):
        try:
            with open(self.path(".gitignore"), encoding="utf-8") as f:
                rules = [line.rstrip("/") for line in f.read().split("\n") if line]
        except OSError:
            return False
        return any(fnmatch.fnmatch(part, rule) for part in path.split("/") for rule in rules)

    def found(self):
        """(the files there are, as {path: (mode, bytes)}; the repositories inside, each ending in /)."""
        files, nested = {}, []
        for folder, below, names in os.walk(self.dir):
            at = slashed(os.path.relpath(folder, self.dir))
            shown = "" if at == "." else at + "/"
            if shown and os.path.exists(os.path.join(folder, ".git")):
                nested.append(shown)
                below.clear()
                continue
            links = [d for d in below if os.path.islink(os.path.join(folder, d))]
            below[:] = sorted(d for d in below if d != ".git" and d not in links)
            for name in (*names, *links):
                files[shown + name] = read(os.path.join(folder, name))
        return files, nested

    def tree(self):
        files, _ = self.found()
        return {p: f for p, f in files.items() if p in self.index or not self.ignored(p)}

    def untracked(self):
        files, nested = self.found()
        return sorted(p for p in (*files, *nested) if p not in self.index and not self.ignored(p))

    def ancestors(self, commit):
        out, todo = set(), [commit]
        while todo:
            at = todo.pop()
            if at not in out:
                out.add(at)
                todo += self.commits[at][1]
        return out


def read(file):
    if os.path.islink(file):
        return LINK, os.fsencode(slashed(os.readlink(file)))
    with open(file, "rb") as f:
        raw = f.read()
    # Windows tells a program by the end of its name, and git takes no mode from there.
    runs = os.name != "nt" and os.stat(file).st_mode & stat.S_IXUSR
    return ("100755" if runs else "100644"), raw


def similar(a, b):
    """How much of two files is the same, from 0 to 100."""
    if a == b:
        return 100
    if not a or not b or b"\0" in a[:8000] + b[:8000]:
        return 0
    both = Counter(a.splitlines(True)) & Counter(b.splitlines(True))
    return sum(len(line) * n for line, n in both.items()) * 100 // max(len(a), len(b))


def compare(before, after):
    """[(letter, similarity, old path, new path)] in the order of the new paths."""
    gone = [p for p in before if p not in after]
    come = [p for p in after if p not in before]
    pairs = sorted(
        (-similar(before[a][1], after[b][1]), os.path.basename(a) != os.path.basename(b), a, b)
        for a in gone
        for b in come
        if (before[a][0] == LINK) == (after[b][0] == LINK)
    )
    out = []
    for score, _, a, b in pairs:
        if -score >= 50 and a in gone and b in come:
            gone.remove(a)
            come.remove(b)
            out.append(("R", -score, a, b))
    out += [("D", 0, p, p) for p in gone] + [("A", 0, p, p) for p in come]
    for p in before:
        if p in after and before[p] != after[p]:
            letter = "T" if (before[p][0] == LINK) != (after[p][0] == LINK) else "M"
            out.append((letter, 0, p, p))
    return sorted(out, key=lambda e: e[3].encode())


def lines_of(raw):
    lines = raw.split(b"\n")
    return [line + b"\n" for line in lines[:-1]] + ([lines[-1]] if lines[-1] else [])


def edits(a, b):
    """The changed blocks, as [first, end) of `a` and of `b`, each as far down as it goes, as git has them."""
    start = 0
    while start < min(len(a), len(b)) and a[start] == b[start]:
        start += 1
    end = 0
    while end < min(len(a), len(b)) - start and a[-1 - end] == b[-1 - end]:
        end += 1
    x, y = a[start : len(a) - end], b[start : len(b) - end]
    if len(x) * len(y) <= 250_000:
        same = common(x, y)
    else:
        found = difflib.SequenceMatcher(None, x, y, autojunk=False).get_matching_blocks()
        same = [(m.a + i, m.b + i) for m in found for i in range(m.size)]
    out, i, j = [], 0, 0
    for p, q in (*same, (len(x), len(y))):
        if p > i or q > j:
            out.append([start + i, start + p, start + j, start + q])
        i, j = p + 1, q + 1
    return slide(a, b, out)


def common(x, y):
    """The pairs of indexes of a longest common subsequence."""
    best = [[0] * (len(y) + 1) for _ in range(len(x) + 1)]
    for i in range(len(x) - 1, -1, -1):
        row, below = best[i], best[i + 1]
        for j in range(len(y) - 1, -1, -1):
            row[j] = below[j + 1] + 1 if x[i] == y[j] else max(below[j], row[j + 1])
    out, i, j = [], 0, 0
    while i < len(x) and j < len(y):
        if x[i] == y[j]:
            out.append((i, j))
            i, j = i + 1, j + 1
        elif best[i + 1][j] >= best[i][j + 1]:
            i += 1
        else:
            j += 1
    return out


def slide(a, b, blocks):
    """Moves each block of only added or only deleted lines down while the text stays the same."""
    for n, block in enumerate(blocks):
        i, i2, j, j2 = block
        until = blocks[n + 1][0] if n + 1 < len(blocks) else len(a)
        while i == i2 < until and j < j2 and b[j] == a[i2]:
            i, i2, j, j2 = i + 1, i2 + 1, j + 1, j2 + 1
        while j == j2 and i < i2 < until and a[i] == a[i2]:
            i, i2, j, j2 = i + 1, i2 + 1, j + 1, j2 + 1
        block[:] = [i, i2, j, j2]
    return blocks


def hunk(old, new):
    """The one hunk that holds both files whole."""
    a, b = lines_of(old), lines_of(new)
    if a == b:
        return b""

    def sized(lines):
        return "0,0" if not lines else "1" if len(lines) == 1 else f"1,{len(lines)}"

    def put(sign, lines):
        for line in lines:
            out.append(sign + line)
            if not line.endswith(b"\n"):
                out.append(b"\n\\ No newline at end of file\n")

    out, at = [f"@@ -{sized(a)} +{sized(b)} @@\n".encode()], 0
    for i, i2, j, j2 in edits(a, b):
        put(b" ", a[at:i])
        put(b"-", a[i:i2])
        put(b"+", b[j:j2])
        at = i2
    put(b" ", a[at:])
    return b"".join(out)


def section(old_path, new_path, old, new):
    """One file's part of a patch; `old` or `new` is None when that side has no file."""
    a, b = f"a/{old_path}".encode(), f"b/{new_path}".encode()
    out = [b"diff --git " + a + b" " + b + b"\n"]
    if old is None or new is None:
        side, mode = ("new", new[0]) if old is None else ("deleted", old[0])
        out.append(f"{side} file mode {mode}\n".encode())
    elif old[0] != new[0]:
        out.append(f"old mode {old[0]}\nnew mode {new[0]}\n".encode())
    before, after = old[1] if old else b"", new[1] if new else b""
    if before == after:
        return b"".join(out)
    names = [a if old else b"/dev/null", b if new else b"/dev/null"]
    if b"\0" in before[:8000] + after[:8000]:
        return b"".join([*out, b"Binary files %s and %s differ\n" % tuple(names)])
    return b"".join([*out, b"--- %s\n+++ %s\n" % tuple(names), hunk(before, after)])


def blob_id(raw):
    return hashlib.sha1(b"blob %d\0" % len(raw) + raw).hexdigest()


def diff(before, after):
    """What `git diff --raw -p -z -M` prints with the flags the command gives it."""
    raw, patch = [], []
    for letter, score, a, b in compare(before, after):
        old, new = before.get(a) if letter != "A" else None, after.get(b) if letter != "D" else None
        modes = f":{old[0] if old else '000000'} {new[0] if new else '000000'}"
        ids = f"{blob_id(old[1])[:7] if old else NULL[:7]} {NULL[:7]}"
        names = [a, b] if letter == "R" else [b]
        status = f"R{score:03d}" if letter == "R" else letter
        raw.append("\0".join([f"{modes} {ids} {status}", *names, ""]).encode())
        if letter == "T":
            patch += [section(a, b, old, None), section(a, b, None, new)]
        else:
            patch.append(section(a, b, old, new))
    return b"".join([*raw, b"\0", *patch]) if raw else b""


class Failed(Exception):
    """git ends with this code and these words on stderr."""


def tree_at(repo, ref):
    if ref == EMPTY_TREE:
        return {}
    commit = repo.id_of(ref)
    if commit is None:
        raise Failed(128, f"fatal: bad revision '{ref}'")
    return repo.commits[commit][0]


def rev_parse(repo, args, env, data):
    if args == ("--show-toplevel",):
        return slashed(repo.dir) + "\n"
    if args[:1] == ("--git-path",) and len(args) == 2:
        return f".git/{args[1]}\n"
    if args[:2] == ("--quiet", "--verify") and args[2].endswith("^{commit}"):
        commit = repo.id_of(args[2][: -len("^{commit}")])
        if commit is None:
            raise Failed(1, "")
        return commit + "\n"
    raise UnknownGit(args)


def merge_base(repo, args, env, data):
    if args[0] == "--is-ancestor":
        if args[1] not in repo.ancestors(args[2]):
            raise Failed(1, "")
        return ""
    both = repo.ancestors(args[0]) & repo.ancestors(args[1])
    if not both:
        raise Failed(1, "")
    return max(both, key=lambda c: repo.commits[c][2]) + "\n"


def symbolic_ref(repo, args, env, data):
    if args == ("--quiet", "--short", "HEAD"):
        name = repo.head[len("refs/heads/") :] if repo.head.startswith("refs/") else None
    elif args == ("--quiet", "refs/remotes/origin/HEAD"):
        name = repo.remote_head
    else:
        raise UnknownGit(args)
    if name is None:
        raise Failed(1, "")
    return name + "\n"


def for_each_ref(repo, args, env, data):
    if args != (
        "--sort=-committerdate",
        "--format=%(objectname) %(refname)",
        "refs/heads",
        "refs/remotes",
    ):
        raise UnknownGit(args)
    refs = sorted(repo.refs.items(), key=lambda r: (-repo.commits[r[1]][2], r[0]))
    return "".join(f"{commit} {ref}\n" for ref, commit in refs)


def ls_files(repo, args, env, data):
    if args != ("--others", "--exclude-standard", "-z"):
        raise UnknownGit(args)
    return "".join(f"{p}\0" for p in repo.untracked())


def git_diff(repo, args, env, data):
    *flags, end = args
    if end != "--":
        raise UnknownGit(args)
    if flags[:4] == ["--name-only", "-z", "-M", "--no-relative"]:
        flags, names = flags[4:], True
    elif tuple(flags[: len(gitdiff.DIFF_FLAGS)]) == gitdiff.DIFF_FLAGS:
        flags, names = flags[len(gitdiff.DIFF_FLAGS) :], False
    else:
        raise UnknownGit(args)
    before = tree_at(repo, flags[0])
    if len(flags) == 2:
        after = tree_at(repo, flags[1])
    else:
        there, _ = repo.found()
        added = repo.added.pop(env["GIT_INDEX_FILE"], ()) if env and "GIT_INDEX_FILE" in env else ()
        after = {p: there[p] for p in (*repo.index, *added) if p in there}
    if names:
        return "".join(f"{b}\0" for _, _, _, b in compare(before, after))
    return diff(before, after)


def git_add(repo, args, env, data):
    if args != ("--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"):
        raise UnknownGit(args)
    if not env.get("GIT_LITERAL_PATHSPECS") or not env.get("GIT_OBJECT_DIRECTORY"):
        raise UnknownGit("add writes to the repository", args)
    repo.added = {env["GIT_INDEX_FILE"]: data.decode().split("\0")}
    return ""


def cat_file(repo, args, env, data):
    kind, name = args
    commit, _, path = os.fsdecode(name).partition(":")
    if kind != "blob" or path not in tree_at(repo, commit):
        raise Failed(128, f"fatal: path '{path}' does not exist in '{commit}'")
    return tree_at(repo, commit)[path][1]


def ls_tree(repo, args, env, data):
    if args[:3] == ("-r", "-z", "--name-only"):
        return "".join(f"{p}\0" for p in sorted(tree_at(repo, args[3])))
    if args[0] != "-z" or args[2] != "--" or not env.get("GIT_LITERAL_PATHSPECS"):
        raise UnknownGit(args)
    found = tree_at(repo, args[1]).get(args[3])
    return f"{found[0]} blob {blob_id(found[1])}\t{args[3]}\0" if found else ""


def grep(repo, args, env, data):
    if args[:4] != ("-l", "-z", "-E", args[3]):
        raise UnknownGit(args)
    at = args[4 : args.index("--")]
    pattern = re.compile(args[3].replace("[[:space:]]", r"\s").encode(), re.M)
    if at:
        files = tree_at(repo, at[0])
    else:
        files = {p: f for p, f in repo.found()[0].items() if p in repo.index}
    rules = []
    for spec in args[args.index("--") + 1 :]:
        folder = re.fullmatch(r":\(glob\)(.*?)(\*\*/)?\*\.php", spec)
        if folder:
            rules.append(folder.group(1))
        elif spec not in (":!vendor/**", ":!**/vendor/**"):
            raise UnknownGit(args)
    names = [
        p
        for p, (_, raw) in sorted(files.items())
        if p.endswith(".php") and "vendor" not in p.split("/")[:-1]
        if any(p.startswith(r) if r else "/" not in p for r in rules) and pattern.search(raw)
    ]
    if not names:
        raise Failed(1, "")
    return "".join(f"{at[0] + ':' if at else ''}{p}\0" for p in names)


def hash_object(repo, args, env, data):
    if args != ("-t", "tree", "--stdin") or data:
        raise UnknownGit(args)
    return EMPTY_TREE + "\n"


COMMANDS = {
    "rev-parse": rev_parse,
    "merge-base": merge_base,
    "symbolic-ref": symbolic_ref,
    "for-each-ref": for_each_ref,
    "ls-files": ls_files,
    "diff": git_diff,
    "add": git_add,
    "cat-file": cat_file,
    "ls-tree": ls_tree,
    "grep": grep,
    "hash-object": hash_object,
}


def repository_at(folder):
    """The repository whose working tree holds `folder`, or None."""
    at = os.path.realpath(folder)
    while True:
        try:
            with open(os.path.join(at, ".git", "standin"), encoding="utf-8") as f:
                repo = repositories[f.read()]
                repo.dir = at
                return repo
        except OSError:
            if os.path.dirname(at) == at:
                return None
            at = os.path.dirname(at)


def run_git(folder, *args, env=None, data=b""):
    def done(code, out=b"", err=""):
        out = out if isinstance(out, bytes) else out.encode()
        return subprocess.CompletedProcess(["git", *args], code, out, err.encode())

    if not os.path.isdir(folder):
        return done(128, err=f"fatal: cannot change to '{folder}': No such file or directory")
    repo = repository_at(folder)
    if repo is None:
        return done(128, err="fatal: not a git repository (or any of the parent directories): .git")
    rest = list(args)
    while rest[0] == "-c":
        del rest[:2]
    if rest[0] not in COMMANDS:
        raise UnknownGit(args)
    try:
        return done(0, COMMANDS[rest[0]](repo, tuple(rest[1:]), env, data))
    except Failed as e:
        return done(e.args[0], err=e.args[1])
