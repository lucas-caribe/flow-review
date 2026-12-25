"""Reads a workspace's changes from git: every changed file, untracked ones included, as rows.

A row is (type, old line, new line, text), with type " ", "+" or "-" and None for the side a line is
not on. A changed file's rows hold the whole file, so a line number is always found in them."""

import os
import re
import shutil
import subprocess
import tempfile

from .errors import Refused

# More context lines than any file has, so each file comes as one hunk that holds all of it.
WHOLE_FILE = 1_000_000_000
HUNK = re.compile(rb"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
STATUS = {"A": "added", "D": "deleted", "M": "modified", "R": "renamed", "T": "modified"}
# The user's settings that would change which files are listed or how the patch is written.
DIFF_CONFIG = (
    "core.fsmonitor=false",
    "core.splitIndex=false",
    "diff.autoRefreshIndex=true",
    "diff.suppressBlankEmpty=false",
)
# A repository's own config can name programs that git starts as it reads the files: a file monitor and
# hooks. Its clean filters stay on, since the diff is wrong without them (Git LFS is one).
NO_PROGRAMS = ("-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}")
DIFF_FLAGS = (
    "--raw",
    "-p",
    "-z",
    "-M",
    f"-U{WHOLE_FILE}",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-relative",
    "--submodule=short",
    "--src-prefix=a/",
    "--dst-prefix=b/",
)


def git_env(extra=None):
    """The environment for git: without the variables a hook or a wrapper sets, which name another
    repository or index or change the diff. The ones that pick the config files stay."""
    keep = ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM")
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") or k in keep}
    env.update({"LC_ALL": "C", "GIT_OPTIONAL_LOCKS": "0"})
    env.update(extra or {})
    return env


def git_program():
    """The git to run. Only the absolute folders on PATH count, never the current folder, where a
    repository could have put a program of its own: Windows looks there first for a bare name."""
    name = "git.exe" if os.name == "nt" else "git"
    for folder in filter(os.path.isabs, os.get_exec_path()):
        path = os.path.join(folder, name)
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    raise Refused("git is not on PATH")


def run_git(folder, *args, env=None, data=b""):
    try:
        return subprocess.run(
            [git_program(), "-C", folder, *NO_PROGRAMS, *args],
            input=data,
            capture_output=True,
            env=env or git_env(),
        )
    except FileNotFoundError:
        raise Refused("git is not on PATH") from None


def git(folder, *args, env=None, data=b""):
    """What git prints, as bytes: decoded text would turn the \\r of a line ending into a new line."""
    done = run_git(folder, *args, env=env, data=data)
    if done.returncode:
        why = done.stderr.decode("utf-8", "replace").strip()
        name = next((a for a in args if not a.startswith("-") and "=" not in a), "")
        raise Refused(f"git {name} failed in {folder}: {why or 'no message'}")
    return done.stdout


def line_of(raw):
    return os.fsdecode(raw[:-1] if raw.endswith(b"\n") else raw)


def root_of(folder):
    """The top folder of the working tree that holds `folder`, with symlinks resolved."""
    return os.path.realpath(line_of(git(folder, "rev-parse", "--show-toplevel")))


def shown(raw):
    """A path as text. Bytes that are not UTF-8 show as \\xNN, so two such names stay apart."""
    return raw.decode("utf-8", "backslashreplace")


def commit_of(root, ref):
    done = run_git(root, "rev-parse", "--quiet", "--verify", ref + "^{commit}")
    return None if done.returncode else line_of(done.stdout)


def resolve_range(root, base, end):
    """What `resolve` answers for the commits from where `end` left `base` up to `end`: `end` stands for
    the branch and its commit for HEAD."""
    if base == "HEAD":
        raise Refused("--head needs --base: the branch or commit the range starts from")
    found = {}
    for option, ref in (("--base", base), ("--head", end)):
        found[option] = None if ref.startswith("-") or not ref else commit_of(root, ref)
        if found[option] is None:
            raise Refused(f"{option} {ref}: no such branch, tag or commit in {root}")
    done = run_git(root, "merge-base", found["--base"], found["--head"])
    if done.returncode:
        raise Refused(f"--base {base}: it shares no commit with {end}")
    return end, found["--head"], line_of(done.stdout)


def resolve(root, base, end=None):
    """(branch, HEAD commit, commit to diff against). The branch is None on a detached HEAD; both
    commits are None in a repository with no commits yet. `end`: see `resolve_range`."""
    if end is not None:
        return resolve_range(root, base, end)
    done = run_git(root, "symbolic-ref", "--quiet", "--short", "HEAD")
    branch = None if done.returncode else line_of(done.stdout)
    head = commit_of(root, "HEAD")
    if base == "HEAD":
        return branch, head, head
    if head is None:
        raise Refused(f"this repository has no commits yet, so there is no base {base}")
    commit = None if base.startswith("-") or not base else commit_of(root, base)
    if commit is None:
        raise Refused(f"--base {base}: no such branch, tag or commit in {root}")
    done = run_git(root, "merge-base", commit, head)
    if done.returncode:
        raise Refused(f"--base {base}: it shares no commit with HEAD")
    return branch, head, line_of(done.stdout)


# The most branches a menu offers, the latest committed first.
BRANCHES = 500


def is_behind(root, commit, other):
    """Whether `other` holds `commit` and more."""
    return (
        commit != other
        and not run_git(root, "merge-base", "--is-ancestor", commit, other).returncode
    )


def branches(root):
    """{current, default, branches}: local branches, and remote ones unless the local branch of the
    same name is at the same commit. The default branch comes first: what origin/HEAD names, else
    main or master; of its local and remote one, the remote unless the local one holds it."""
    current, _, _ = resolve(root, "HEAD")
    out = git(
        root,
        "for-each-ref",
        "--sort=-committerdate",
        "--format=%(objectname) %(refname)",
        "refs/heads",
        "refs/remotes",
    )
    local, remote, names = {}, {}, []
    refs = [shown(line).split(" ", 1) for line in out.split(b"\n") if line]
    for commit, ref in refs:
        if ref.startswith("refs/heads/"):
            local[ref[len("refs/heads/") :]] = commit
    for commit, ref in refs:
        if ref.startswith("refs/heads/"):
            names.append(ref[len("refs/heads/") :])
        elif not ref.endswith("/HEAD"):
            name = ref[len("refs/remotes/") :]
            remote[name] = commit
            if local.get(name.partition("/")[2]) != commit:
                names.append(name)
    done = run_git(root, "symbolic-ref", "--quiet", "refs/remotes/origin/HEAD")
    head = "" if done.returncode else line_of(done.stdout)[len("refs/remotes/origin/") :]
    default = next(
        filter(None, (newest(root, n, local, remote) for n in (head, "main", "master"))), None
    )
    if default is None and names:
        default = names[0]
    if default:
        names = [default] + [n for n in names if n != default]
    return {"current": current, "default": default, "branches": names[:BRANCHES]}


def newest(root, name, local, remote):
    """Which of the local branch `name` and origin's to compare with, or None when there is neither.
    A local branch behind origin's is out of date, and one that diverged from it holds commits that
    are not shared: the remote one is the base then."""
    theirs = f"origin/{name}"
    if not name or theirs not in remote:
        return name if name in local else None
    mine = local.get(name)
    if mine is None:
        return theirs
    return name if mine == remote[theirs] or is_behind(root, remote[theirs], mine) else theirs


def count_changed(root, base, end=None):
    """How many files a review against `base` would hold: of the working tree, or of the commits up to
    `end`."""
    _, head, commit = resolve(root, base, end)
    against = commit or line_of(git(root, "hash-object", "-t", "tree", "--stdin"))
    config = [a for c in DIFF_CONFIG for a in ("-c", c)]
    names = ("diff", "--name-only", "-z", "-M", "--no-relative", against)
    if end is not None:
        return sum(1 for n in git(root, *config, *names, head, "--").split(b"\0") if n)
    tracked = git(root, *config, *names, "--")
    untracked = git(root, "ls-files", "--others", "--exclude-standard", "-z")
    names = {n for n in tracked.split(b"\0") if n}
    names |= {n for n in untracked.split(b"\0") if n and not n.endswith(b"/")}
    return len(names)


def add_untracked(root, tmp):
    """Copies the index into `tmp` and marks every untracked file there as about to be added, so git
    itself diffs them (links as links, binaries, renames). The repository is not written to: a git
    object this makes goes to `tmp` too. Answers (environment, nested repositories left out)."""
    index = os.path.join(tmp, "index")
    real = os.path.join(root, line_of(git(root, "rev-parse", "--git-path", "index")))
    if os.path.exists(real):
        shutil.copy2(real, index)  # its times too: git compares them with the files'
    names = git(root, "ls-files", "--others", "--exclude-standard", "-z").split(b"\0")
    files = [n for n in names if n and not n.endswith(b"/")]
    env = {"GIT_INDEX_FILE": index}
    if files:
        objects = os.path.join(root, line_of(git(root, "rev-parse", "--git-path", "objects")))
        made = os.path.join(tmp, "objects")
        os.mkdir(made)
        add = {
            **env,
            "GIT_OBJECT_DIRECTORY": made,
            # Quoted, since git splits the plain form at each colon.
            "GIT_ALTERNATE_OBJECT_DIRECTORIES": '"%s"'
            % objects.replace("\\", "\\\\").replace('"', '\\"'),
            "GIT_LITERAL_PATHSPECS": "1",
        }
        git(
            root,
            *("-c", "core.splitIndex=false", "-c", "core.fsmonitor=false"),
            *("-c", "core.sparseCheckout=false"),
            *("add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"),
            env=git_env(add),
            data=b"\0".join(files),
        )
    return git_env(env), [shown(n) for n in names if n.endswith(b"/")]


def collect(root, commit, end=None):
    """({path: file}, nested repositories left out) for the working tree, or the commit `end`, against
    `commit`, or against nothing when it is None. A file holds path, old, status, oldMode, newMode, binary,
    noFinalNewline, rows, and source: where its unchanged text is at the base, as git's own bytes."""
    against = commit or line_of(git(root, "hash-object", "-t", "tree", "--stdin"))
    config = [a for c in DIFF_CONFIG for a in ("-c", c)]
    if end is not None:
        nested = []
        out = git(root, *config, "diff", *DIFF_FLAGS, against, end, "--")
    else:
        with tempfile.TemporaryDirectory(prefix="flow-review-") as tmp:
            env, nested = add_untracked(root, tmp)
            out = git(root, *config, "diff", *DIFF_FLAGS, against, "--", env=env)
    entries, patch = split_raw(out)
    sections = parse_patch(patch)
    files = {}
    for old_mode, new_mode, letter, old, new in entries:
        # A file that became a link (or the reverse) comes as a deletion and an addition.
        parts = [sections.pop(0) for _ in range(2 if letter == "T" else 1) if sections]
        if letter not in STATUS or not parts:
            raise Refused(f"cannot read git's diff of {shown(new)} (status {letter})")
        path = shown(new)
        files[path] = {
            "path": path,
            "old": shown(old) if letter == "R" else None,
            "status": STATUS[letter],
            "oldMode": None if letter == "A" else old_mode,
            "newMode": None if letter == "D" else new_mode,
            "binary": any(p["binary"] for p in parts),
            "noFinalNewline": sorted({s for p in parts for s in p["bare"]}),
            "rows": [r for p in parts for r in p["rows"]],
            "source": None if letter == "A" else old,
        }
    if sections:
        raise Refused("cannot read git's diff: it holds more files than it lists")
    return files, nested


def split_raw(out):
    """The --raw entries, as (old mode, new mode, letter, old path, new path), and the patch."""
    entries, at = [], 0

    def field():
        nonlocal at
        end = out.index(b"\0", at)
        value, at = out[at:end], end + 1
        return value

    while out[at : at + 1] == b":":
        old_mode, new_mode, _, _, status = field()[1:].decode("ascii").split(" ")
        old = field()
        new = field() if status[0] in "RC" else old
        entries.append((old_mode, new_mode, status[0], old, new))
    return entries, out[at + 1 :]  # a NUL ends the list


def parse_patch(patch):
    """One {rows, binary, bare} per file section of the patch, in its order. Hunks are read by the
    counts in their header, so no line of code is taken for a header. `bare` names the sides whose
    last line has no newline."""
    lines = patch.split(b"\n")
    sections, i = [], 0
    while i < len(lines):
        line = lines[i]
        if line.startswith(b"diff --git "):
            sections.append({"rows": [], "binary": False, "bare": set()})
        elif line.startswith((b"Binary files ", b"GIT binary patch")):
            sections[-1]["binary"] = True
        elif line.startswith(b"@@ "):
            i = parse_hunk(lines, i, sections[-1])
            continue
        i += 1
    return sections


def parse_hunk(lines, i, section):
    """Reads the hunk whose header is at `i` into the section; answers the index after it."""
    m = HUNK.match(lines[i])
    if m is None:
        raise Refused("cannot read git's diff: a hunk header is malformed")
    o, n = int(m.group(1)), int(m.group(3))
    old_left = int(m.group(2) or 1)
    new_left = int(m.group(4) or 1)
    rows = section["rows"]
    i += 1
    # git writes no empty line in a hunk: the empty item here is where the text stops.
    while i < len(lines) and lines[i] and (old_left or new_left or lines[i].startswith(b"\\")):
        kind, text = lines[i][:1], lines[i][1:].decode("utf-8", "replace")
        i += 1
        if kind == b"\\":
            section["bare"].update({"-": ["old"], "+": ["new"]}.get(rows[-1][0], ["old", "new"]))
        elif kind == b"+":
            rows.append(("+", None, n, text))
            n, new_left = n + 1, new_left - 1
        elif kind == b"-":
            rows.append(("-", o, None, text))
            o, old_left = o + 1, old_left - 1
        else:
            rows.append((" ", o, n, text))
            o, n, old_left, new_left = o + 1, n + 1, old_left - 1, new_left - 1
    # A line read as the last item has no newline after it, so it may be cut short.
    if old_left or new_left or i == len(lines):
        raise Refused("cannot read git's diff: it ends inside a hunk")
    return i


def fill_unchanged(root, commit, f):
    """Gives a file with no changed line its text at the base, as unchanged rows. The text comes from
    git, never from the disk, so no link is followed and no ignored file is read."""
    if f["rows"] or f["binary"] or f["source"] is None or commit is None:
        return
    try:
        name = os.fsdecode(os.fsencode(commit) + b":" + f["source"])
    except UnicodeDecodeError:  # Windows gives a program no name that is not UTF-8
        return
    done = run_git(root, "cat-file", "blob", name)
    if done.returncode:
        return
    if b"\0" in done.stdout[:8000]:
        f["binary"] = True
        return
    lines = done.stdout.split(b"\n")
    if lines[-1]:
        f["noFinalNewline"] = ["new", "old"]
    else:
        lines.pop()
    f["rows"] = [(" ", i, i, t.decode("utf-8", "replace")) for i, t in enumerate(lines, 1)]


def unchanged_file(root, commit, path):
    """A file the change does not touch, with its text at the base, or None when the base has none."""
    if commit is None:
        return None
    source = path.encode("utf-8")
    literal = git_env({"GIT_LITERAL_PATHSPECS": "1"})
    found = git(root, "ls-tree", "-z", commit, "--", path, env=literal)
    entry = next((e for e in found.split(b"\0") if e.partition(b"\t")[2] == source), None)
    if entry is None or entry.split(b" ")[1] != b"blob":
        return None
    mode = entry.split(b" ")[0].decode("ascii")
    f = {
        "path": path,
        "old": None,
        "status": "unchanged",
        "oldMode": mode,
        "newMode": mode,
        "binary": False,
        "noFinalNewline": [],
        "rows": [],
        "source": source,
    }
    fill_unchanged(root, commit, f)
    return f
