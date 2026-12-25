"""The repositories of a workspace, and the commands that name the one a review is of."""

import os
import shlex

from core import shell
from tests.support.case import Case, Repo, temp


def repo_at(*parts):
    repo = Repo(os.path.join(*parts)).write("a.py", "one\ntwo\nthree\n")
    repo.commit()
    return repo


class Repos(Case):
    def setUp(self):
        """An outer repository that ignores the two it holds and links to a third one outside it; a broken
        link, and a repository among the dependencies."""
        super().setUp()
        self.store, self.dir = temp(), temp()
        outer = Repo(self.dir)
        outer.write(".gitignore", "red-backend/\nred-frontend/\nredstone\nnode_modules/\n").commit()
        repo_at(self.dir, "red-backend")
        repo_at(self.dir, "red-frontend")
        repo_at(self.dir, "node_modules", "dep")
        self.linked = repo_at(temp(), "redstone").write("a.py", "one\nTWO\nthree\n")
        os.symlink(self.linked.dir, os.path.join(self.dir, "redstone"))
        os.symlink(os.path.join(self.dir, "gone"), os.path.join(self.dir, "broken"))

    def found(self, folder):
        return self.data(self.store, ["repos", "--repo", folder, "--json"])

    def test_a_workspaces_own_those_it_holds_and_links_to_each_once(self):
        os.symlink(os.path.join(self.dir, "red-backend"), os.path.join(self.dir, "again"))
        repo_at(self.dir, ".hidden", "repo")
        repo_at(self.dir, "vendor", "lib")
        repo_at(self.dir, "vendor", "deep", "er", "too-far")
        repo_at(self.dir, "red-frontend", "inner")
        found = self.found(self.dir)
        expected = [
            (os.path.basename(self.dir), True),
            ("again", False),
            ("red-frontend", False),
            ("redstone", False),
            ("vendor/lib", False),
        ]
        self.assertEqual([(r["name"], r["own"]) for r in found], expected)
        self.assertEqual(found[1]["path"], os.path.join(self.dir, "red-backend"))
        self.assertEqual(found[3]["path"], self.linked.dir)

        plain = temp()
        repo_at(plain, "one")
        self.assertEqual([(r["name"], r["own"]) for r in self.found(plain)], [("one", False)])
        self.assertEqual(self.found(temp()), [])

    def test_a_command_printed_for_an_agent_names_the_repository(self):
        """The agent works in the workspace's folder."""
        name, to = "r-0123456789abcdef", {"kind": "chat", "chat": "c"}
        root = self.linked.dir
        typed = shell.path_word(root)
        asked = {"do": "start", "id": name, "root": root, "base": "HEAD", "to": to}
        self.ok(self.store, ["request"], asked)
        guide = self.ok(self.store, ["guide", "--request", name], cwd=self.dir)
        self.assertIn(f"in the repository {typed}, which need not be", guide)
        commands = [
            shlex.split(line)
            for line in guide.split("\n")
            if line.startswith("    ") and f"--repo {typed} " in line
        ]
        # On Windows the command is a program with its arguments.
        named = [[w for w in words if w in ("changes", "save")] for words in commands[:2]]
        self.assertEqual(named, [["changes"], ["save"]])
        changes, save = (words[words.index(n) :] for words, [n] in zip(commands, named))
        self.assertIn("a.py", self.ok(self.store, changes, cwd=self.dir))
        with open(os.path.join(self.dir, "review.json"), "w", encoding="utf-8") as f:
            f.write('{"title": "T", "flows": [{"id": "f", "name": "F", "steps": [{"id": "s",')
            f.write(' "label": "S", "refs": [{"file": "a.py", "lines": [2, 2]}]}]}]}')
        self.ok(self.store, save, cwd=self.dir)

        # The list of the workspace holds it, and so does that of its own repository.
        for folder in (self.dir, root):
            [listed] = self.data(self.store, ["list", "--repo", folder, "--json"])
            self.assertEqual(listed["root"], root)
        self.assertEqual(self.data(self.store, ["requests", "--repo", self.dir, "--json"]), [])
        self.ok(self.store, ["answer", listed["id"]], {"do": "overall", "text": "Fine."})
        said = self.ok(self.store, ["feedback", listed["id"]], cwd=self.dir)
        self.assertIn(f"The repository of this review is {typed},", said)
        self.assertIn(f"update review {listed['id']}: `", said)
