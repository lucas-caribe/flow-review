"""The changes that git tells in its own ways: renames, links, binaries, modes, odd names, the user's own
settings and a merge under way. Each case is built once in a repository of git's, in tests/git, which also
writes what git answered to tests/fixtures/git (`npm run fixtures`). tests/command reads the changes from
those answers."""

import json
import os

from core import gitdiff

from .case import ROOT, numbered, ref, review_of, temp, text
from .standin import UnknownGit

SAVED = os.path.join(ROOT, "tests", "fixtures", "git")

SETTINGS = {
    "diff.noprefix": "true",
    "diff.mnemonicPrefix": "true",
    "diff.suppressBlankEmpty": "true",
    "diff.renames": "false",
    "diff.relative": "true",
    "diff.context": "0",
    "diff.external": "false",
    "color.ui": "always",
    "core.quotePath": "false",
    "core.splitIndex": "true",
}


def every_kind(repo):
    repo.write("edited.txt", text(*numbered(20))).write("deleted.txt", "a\nb\n")
    repo.write("moved.txt", text(*numbered(9))).write("mode.sh", "x\n")
    repo.write("image.bin", b"\0\1\2").commit()
    lines = ["new" if n == 12 else f"line {n}" for n in range(1, 21) if n != 4]
    repo.write("edited.txt", text(*lines)).remove("deleted.txt").move("moved.txt", "to.txt")
    os.chmod(repo.path("mode.sh"), 0o755)
    repo.write("image.bin", b"\0\t").write("staged.txt", "s\n").git("add", "staged.txt")
    repo.write("untracked.txt", "one\ntwo\n").write("empty.txt", "")


def odd_names(repo):
    repo.write('dir b/é "q".txt', "a\n\nb\n").write("x b/y.txt", text(*numbered(5))).commit()
    repo.write('dir b/é "q".txt', "a\n\nc\n").write("new b/ñ.txt", "n\n").write("tab\there", "t\n")
    repo.remove("x b/y.txt").write("z b/y.txt", text(*numbered(5), "more"))


def own_settings(repo):
    odd_names(repo)
    for name, value in SETTINGS.items():
        repo.git("config", name, value)


def links(repo):
    repo.write("was-file", "text\n").write(".gitignore", "ignored.env\n").commit()
    # The folder with the target is beside the repository, so that its path is as long each time.
    target = "/outside/secret.txt"
    os.symlink(target, repo.path("link"))
    repo.remove("was-file")
    os.symlink(target, repo.path("was-file"))
    repo.write("ignored.env", "TOKEN\n")


def endings(repo):
    repo.write("crlf.txt", "a\r\nb\rc\r\n").write("bare.txt", "one\ntwo\n").commit()
    repo.write("crlf.txt", "a\nb\rc\r\n").write("bare.txt", "one\ntwo\nlast")


def merging(repo):
    repo.write("f.txt", "1\n").write("kept.txt", "k\n").commit()
    repo.switch("x", new=True).write("f.txt", "2\n").commit()
    repo.switch("main").write("f.txt", "3\n").commit()
    repo.git("merge", "x", code=1)
    type(repo)(repo.path("nested"))
    repo.git("rm", "-q", "--cached", "kept.txt")
    repo.write("kept.txt", "k\nmore\n")


BUILT = {f.__name__: f for f in (every_kind, odd_names, own_settings, links, endings, merging)}


def key_of(args, data):
    return json.dumps([*map(os.fsdecode, args), os.fsdecode(data)], ensure_ascii=True)


class Saved:
    """git's answers in one repository, by what was asked."""

    def __init__(self, name):
        self.file = os.path.join(SAVED, f"{name}.json")
        self.dir, self.answers = temp(), {}

    def load(self):
        with open(self.file, encoding="utf-8") as f:
            self.answers = json.load(f)
        os.mkdir(os.path.join(self.dir, "dir b"))
        return self

    def run_git(self, folder, *args, env=None, data=b""):
        key = key_of(args, data)
        if key not in self.answers:
            raise UnknownGit(f"no saved answer in {self.file}: git {' '.join(map(str, args))}")
        code, out, err = self.answers[key]
        out = os.fsencode(out.replace("{root}", self.dir))
        return gitdiff.subprocess.CompletedProcess(args, code, out, err.encode())


class Odd:
    """The checks of the cases above. `built` answers the folder of a case, with git answering in it."""

    def changes(self, folder, **more):
        """What `changes` prints, below the line that names the folder."""
        return self.ok(temp(), ["changes", "--repo", folder], **more).splitlines()[1:]

    def lines(self, wanted, out):
        for line in wanted:
            self.assertIn(line, out)

    def test_added_deleted_renamed_binary_untracked_empty_and_mode_only_files_are_all_there(self):
        folder = self.built("every_kind")
        self.lines(
            (
                "edited.txt [modified, +1 -2] old 4, 11",
                "deleted.txt [deleted, +0 -2] old 1-2",
                "to.txt [renamed from moved.txt, no changed lines]",
                "mode.sh [modified, mode 100644 to 100755, no changed lines]",
                "image.bin [modified, binary, no changed lines]",
                "staged.txt [added, +1 -0] 1",
                "untracked.txt [added, +2 -0] 1-2",
                "empty.txt [added, no changed lines]",
                "8 files, +4 -4",
            ),
            self.changes(folder),
        )
        store = temp()
        refs = [
            ref("edited.txt", 11),
            ref("edited.txt", 4, side="old"),
            ref("deleted.txt", 1, 2, side="old"),
            ref("to.txt", 2, 3),
            ref("untracked.txt", 1, 2),
            ref("staged.txt", 1),
        ]
        review_id = self.save(store, folder, review_of(refs))
        stored = self.show(store, review_id)
        self.assertEqual(stored["coverage"], {"changed": 8, "inFlows": 8, "leftOut": []})
        files = {f["path"]: f for f in stored["files"]}
        self.assertEqual(files["to.txt"]["old"], "moved.txt")
        self.assertTrue(files["image.bin"]["binary"])
        self.assertIsNone(files["empty.txt"]["rows"])
        # A referenced rename keeps its text.
        self.assertEqual(len(self.rows_of(store, review_id, "to.txt")), 9)
        around = [[" ", 3, 3, "line 3"], ["-", 4, None, "line 4"], [" ", 5, 4, "line 5"]]
        self.assertEqual(self.rows_of(store, review_id, "edited.txt")[2:5], around)

    def test_odd_names_and_the_users_diff_settings_do_not_change_what_is_read(self):
        plain = self.changes(self.built("odd_names"))
        self.lines(
            (
                r'"dir b/é \"q\".txt" [modified, +1 -1] 3',
                "new b/ñ.txt [added, +1 -0] 1",
                r'"tab\there" [added, +1 -0] 1',
                "z b/y.txt [renamed from x b/y.txt, +1 -0] 6",
            ),
            plain,
        )
        folder = self.built("own_settings")
        self.assertEqual(self.changes(folder), plain)
        # A subfolder stands for the whole repository.
        self.assertEqual(self.changes(os.path.join(folder, "dir b")), plain)
        # A git hook runs with these set to its own repository, and GIT_DIFF_OPTS changes the context.
        env = {"GIT_DIR": "/nowhere", "GIT_INDEX_FILE": "/nowhere/i", "GIT_DIFF_OPTS": "-u0"}
        self.assertEqual(self.changes(folder, env=env), plain)

    def test_a_link_is_stored_as_its_target_and_an_ignored_file_is_not_read(self):
        folder, store = self.built("links"), temp()
        review_id = self.save(store, folder, review_of([ref("link", 1)]))
        target = "/outside/secret.txt"
        self.assertEqual(self.rows_of(store, review_id, "link"), [["+", None, 1, target]])
        was = [["-", 1, None, "text"], ["+", None, 1, target]]
        self.assertEqual(self.rows_of(store, review_id, "was-file"), was)
        said = r"ignored\.env is neither in the diff nor in the base commit"
        args = ["save", "-", "--repo", folder]
        self.refused(said, store, args, review_of([ref("ignored.env", 1)]))

    def test_line_endings_and_a_last_line_without_one_are_kept(self):
        folder, store = self.built("endings"), temp()
        review_id = self.save(store, folder, review_of([ref("bare.txt", 3)]))
        rows = [["-", 1, None, "a\r"], ["+", None, 1, "a"], [" ", 2, 2, "b\rc\r"]]
        self.assertEqual(self.rows_of(store, review_id, "crlf.txt"), rows)
        self.assertEqual(self.rows_of(store, review_id, "bare.txt")[2], ["+", None, 3, "last"])
        files = {f["path"]: f["noFinalNewline"] for f in self.show(store, review_id)["files"]}
        self.assertEqual(files, {"bare.txt": ["new"], "crlf.txt": []})

    def test_a_file_in_a_merge_one_out_of_the_index_and_a_nested_repository_are_read(self):
        self.lines(
            (
                "f.txt [modified, +4 -0] 1-5",
                "kept.txt [modified, +1 -0] 2",
                "left out, a repository of its own: nested/",
            ),
            self.changes(self.built("merging")),
        )
