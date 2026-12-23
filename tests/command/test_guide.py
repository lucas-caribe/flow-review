"""`flow-review guide`, and `show --source`, which it sends agents to."""

import os
import re

from tests.support.case import CLI, HOME, Case, Repo, cli, ref, review_of, temp

NAMED = {
    "orca": "archive changes feedback list refresh reply restore save show todo",
    "html": "archive changes export feedback list paste refresh reply restore save show",
}


def with_launcher(store):
    """A store that has the launcher the plugin writes. Answers its path."""
    file = os.path.join(store, "bin", "flow-review")
    os.makedirs(os.path.dirname(file))
    with open(file, "w", encoding="utf-8"):
        return file


class Guide(Case):
    def test_it_names_the_command_by_the_launcher_else_by_its_own_path_and_holds_the_format(self):
        store = temp()
        out = self.ok(store, ["guide"])
        self.assertIn(f"`{CLI} save <file>`", out)
        self.assertIn('"requirements"', out)
        self.assertNotRegex(out, r"\{(cmd|format)\}")
        launcher = with_launcher(store)
        self.assertIn(f"`{launcher} save <file>`", self.ok(store, ["guide"]))

    def test_it_shortens_the_home_folder_and_quotes_a_path_the_shell_would_split(self):
        store = os.path.join(HOME, "my store")
        with_launcher(store)
        self.assertIn("`~/'my store/bin/flow-review' save <file>`", self.ok(store, ["guide"]))

    def test_every_command_and_option_it_names_exists(self):
        for frontend, commands in NAMED.items():
            out = self.ok(temp(), ["guide", "--for", frontend])
            named = re.findall(r"`[^`\n]*/flow-review ([a-z]+)([^`]*)`", out)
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
        launcher = with_launcher(store)
        out = self.ok(store, ["guide", "--for", "html"])
        self.assertIn(f"`{CLI} save <file>`", out)
        self.assertNotIn(launcher, out)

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
