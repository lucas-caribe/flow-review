"""`flow-review guide`, and `show --source`, which it sends agents to."""

import json
import os
import re
from unittest import mock

import guide
from store import launcher
from tests.support.case import (
    CLI,
    HOME,
    LAUNCHER,
    WINDOWS,
    Case,
    Repo,
    cli,
    ref,
    review_of,
    temp,
    typed,
)

NAMED = {
    "orca": "changes feedback finish list refresh reopen reply save show todo",
    "html": "changes export feedback finish list paste refresh reopen reply save show todo",
}


def with_launcher(store, text=""):
    """A store that has the launcher the plugin writes. Answers its path."""
    file = os.path.join(store, "bin", LAUNCHER)
    os.makedirs(os.path.dirname(file))
    with open(file, "w", encoding="utf-8") as f:
        f.write(text)
    return file


class Guide(Case):
    def test_it_names_the_command_by_the_launcher_else_by_its_own_path_and_holds_the_format(self):
        store = temp()
        out = self.ok(store, ["guide"])
        self.assertIn(f"`{typed(CLI)} save <file>`", out)
        self.assertIn('"requirements"', out)
        self.assertNotRegex(out, r"\{(cmd|format)\}")
        file = with_launcher(store)
        self.assertIn(f"`{typed(file)} save <file>`", self.ok(store, ["guide"]))

    def test_it_shortens_the_home_folder_and_quotes_a_path_the_shell_would_split(self):
        store = os.path.join(HOME, "my store")
        with_launcher(store)
        named = "~/'my store/bin/flow-review'"
        if WINDOWS:
            # Only a Unix shell takes a home folder written as ~.
            named = f'python -I "{HOME}/my store/bin/flow-review.py"'.replace("\\", "/")
        self.assertIn(f"`{named} save <file>`", self.ok(store, ["guide"]))

    def test_on_windows_python_goes_by_the_name_in_the_launcher_else_by_the_first_on_the_path(self):
        store, folders = temp(), [temp(), temp()]
        for folder, name, text in (
            (folders[0], "python.exe", ""),  # the Microsoft Store's stub is an empty file
            (folders[1], "py.exe", "x"),
            (folders[1], "python3.exe", "x"),
        ):
            with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
                f.write(text)
        self.patch(launcher.shell, "WINDOWS", True)
        env = {"FLOW_REVIEW_HOME": store, "PATH": os.pathsep.join(["bin", *folders])}
        with mock.patch.dict(os.environ, env):
            self.assertEqual(launcher.python_name(), "py")
            os.makedirs(os.path.join(store, "bin"))
            for said, name in (("python3", "python3"), ("python", "python"), ("evil", "py")):
                with open(launcher.launcher_path(), "w", encoding="utf-8") as f:
                    f.write(f'import sys\n\nPYTHON = "{said}"\nCLI = "x"\n')
                self.assertEqual(launcher.python_name(), name)

    def test_a_copy_in_a_folder_no_windows_command_can_name_goes_by_its_name(self):
        self.patch(launcher.shell, "WINDOWS", True)
        for path, named in (
            (r"C:\my tools\flow-review", ' -I "C:/my tools/flow-review"'),
            (r"C:\Tom&Jerry\flow-review", "flow-review"),
        ):
            self.patch(launcher.os.path, "abspath", lambda _, path=path: path)
            self.patch(launcher.os.path, "normpath", lambda path: path)
            self.assertTrue(launcher.own_command().endswith(named))
        self.assertEqual(launcher.own_command(), "flow-review")

    def test_the_guide_for_windows_has_no_pipe_between_two_programs(self):
        for frontend in guide.FRONTENDS:
            plain, windows = (guide.text(frontend, "", "c", None, on) for on in (False, True))
            self.assertIn("`git archive <head> | tar -x -C <folder>`", plain)
            self.assertNotRegex(windows, r"`[^`\n]* \| [^`\n]*`")
            self.assertIn("`git archive -o <folder>/code.tar <head>`", windows)

    def test_every_command_and_option_it_names_exists(self):
        for frontend, commands in NAMED.items():
            out = self.ok(temp(), ["guide", "--for", frontend])
            named = re.findall(r"`[^`\n]*[/\\]flow-review['\"]? ([a-z]+)([^`]*)`", out)
            self.assertEqual(sorted({command for command, _ in named}), commands.split())
            for command, rest in named:
                usage = self.ok(temp(), [command, "-h"])
                for option in re.findall("--[a-z]+", rest):
                    self.assertIn(option, usage, command)

    def test_it_is_for_orca_unless_the_page_is_asked_for_and_each_names_its_own_frontend(self):
        store = temp()
        plain = self.ok(store, ["guide"])
        self.assertEqual(plain, self.ok(store, ["guide", "--for", "orca"]))
        self.assertNotRegex(plain, "HTML|flow-review-state| (export|paste) <")
        html = self.ok(store, ["guide", "--for", "html"])
        self.assertNotRegex(html, "(?i)sidebar|Orca's Flow Review")
        self.assertIn("flow-review-state", html)
        self.assertNotRegex(html, r"\{[a-z]+\}")
        self.assertEqual(cli(store, ["guide", "--for", "other"]).code, 2)

    def test_the_one_for_the_page_names_the_command_by_its_own_path_whatever_launcher_there_is(
        self,
    ):
        store = temp()
        file = with_launcher(store)
        out = self.ok(store, ["guide", "--for", "html"])
        self.assertIn(f"`{typed(CLI)} save <file>`", out)
        self.assertNotIn(typed(file), out)

    def test_show_source_answers_what_save_takes_and_saving_it_changes_nothing(self):
        store = temp()
        repo = Repo().write("a.txt", "1\n")
        repo.commit()
        repo.write("a.txt", "2\n")
        tests = [{"id": "t", "title": "Test", "flow": "f"}]
        more = {"summary": "One line.", "overview": {"source": "none"}, "tests": tests}
        review_id = self.save(store, repo.dir, review_of([ref("a.txt", 1)], **more))
        source = self.data(store, ["show", review_id, "--source"])
        before = self.show(store, review_id)
        self.save(store, repo.dir, source, "--update", review_id)
        after = self.show(store, review_id)
        self.assertGreaterEqual(after.pop("updated"), before.pop("updated"))
        self.assertEqual(after, before)
        self.assertEqual(cli(store, ["show", review_id, "--source", "--json"]).code, 2)

    def test_show_source_out_writes_what_it_prints_and_a_refusal_leaves_the_file_as_it_is(self):
        store = temp()
        repo = Repo().write("a.txt", "1\n")
        repo.commit()
        repo.write("a.txt", "2\n")
        review = review_of([ref("a.txt", 1)], title="caf\u00e9 \u65e5\u672c\u8a9e \u2713")
        review_id = self.save(store, repo.dir, review)
        show = ["show", review_id, "--source"]
        file = os.path.join(temp(), "new folder", "review.json")
        for more in ([], ["--flow", "f"], ["--about"]):
            said = self.ok(store, [*show, *more, "--out", file])
            self.assertEqual(said, f"wrote {file}\n")
            with open(file, "rb") as f:
                self.assertEqual(f.read(), self.ok(store, [*show, *more]).encode())
        with open(file, "rb") as f:
            before = f.read()
        self.refused('no flow "z"', store, [*show, "--flow", "z", "--out", file])
        with open(file, "rb") as f:
            self.assertEqual(f.read(), before)
        # A name with no folder is of the current one.
        folder = temp()
        self.ok(store, [*show, "--out", "review.json"], cwd=folder)
        before = self.show(store, review_id)
        self.save(store, repo.dir, {}, "--update", review_id, "--part")
        self.ok(store, ["save", "review.json", "--update", review_id], cwd=folder)
        after = self.show(store, review_id)
        self.assertEqual({**after, "updated": ""}, {**before, "updated": ""})

    def test_show_source_has_a_line_for_each_step_and_prints_the_parts_asked_for(self):
        store = temp()
        repo = Repo().write("a.txt", "1\n")
        repo.commit()
        repo.write("a.txt", "2\n")
        steps = [{"id": n, "label": "Caf\u00e9", "refs": [ref("a.txt", 1)]} for n in "st"]
        flows = [{"id": n, "name": n, "steps": steps, "edges": [["s", "t"]]} for n in "fgh"]
        tests = [{"id": "t", "title": "Test", "steps": ["one", "two"]}]
        needs = [{"id": "A", "title": "Need", "status": "later"}]
        given = review_of([], flows=flows, tests=tests, overview={"requirements": needs})
        review_id = self.save(store, repo.dir, given)
        show = ["show", review_id, "--source"]
        out = self.ok(store, show)
        whole = json.loads(out)
        stored = self.show(store, review_id)
        self.assertEqual(whole, {k: stored[k] for k in ("title", "overview", "flows", "tests")})
        lines = [line.strip().rstrip(",") for line in out.splitlines()]
        items = [s for f in whole["flows"] for s in f["steps"]] + whole["tests"]
        for item in [*items, *whole["overview"]["requirements"]]:
            self.assertIn(json.dumps(item, ensure_ascii=False), lines)
        part = self.data(store, [*show, "--flow", "h", "--flow", "f"])
        self.assertEqual(part, {"flows": [whole["flows"][0], whole["flows"][2]]})
        about = {k: v for k, v in whole.items() if k != "flows"}
        self.assertEqual(self.data(store, [*show, "--about"]), about)
        both = self.data(store, [*show, "--about", "--flow", "g"])
        self.assertEqual(both, {**about, "flows": [whole["flows"][1]]})
        self.refused(r'no flow "z" \(it has f, g, h\)', store, [*show, "--flow", "z"])
        for more in (["--about"], ["--flow", "f"], ["--out", "x.json"]):
            self.assertEqual(cli(store, ["show", review_id, *more]).code, 2)
