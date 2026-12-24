"""The class graph of a change (core/classes.py), over a small PHP, Python and TypeScript change."""

import json
import os

from core import classes, gitdiff
from tests.support.case import Case, Repo, ref, review_of, temp, text

PAY = text("    public function pay(): void", "    {", "        $this->go();", "    }")
REFUND = text("    private function refund(): void", "    {", "    }")
GATEWAY = text("<?php", "namespace App\\Base;", "", "abstract class Gateway", "{", "}")


def card(body):
    head = text("<?php", "namespace App\\Pay;", "", "use App\\Base\\Gateway;", "")
    return f"{head}class Card extends Gateway implements Refunds\n{{\n{body}}}\n"


def php():
    repo = Repo()
    repo.write("composer.json", '{"autoload": {"psr-4": {"App\\\\": "src/"}}}')
    repo.write("src/Base/Gateway.php", GATEWAY)
    refunds = text("<?php", "namespace App\\Pay;", "", "interface Refunds", "{", "}")
    repo.write("src/Pay/Refunds.php", refunds).write("src/Pay/Card.php", card(PAY))
    repo.commit()
    return repo


class Classes(Case):
    def graph(self, repo, base="HEAD", end=None):
        """({node: by name}, ["A kind B"], the files read beside the change, the changed files)."""
        _, head, commit = gitdiff.resolve(repo.dir, base, end)
        end = head if end else None
        files, _ = gitdiff.collect(repo.dir, commit, end)
        graph, _, extra = classes.build(repo.dir, files, end)
        nodes = graph["nodes"]
        edges = [f"{nodes[a]['name']} {kind} {nodes[b]['name']}" for a, b, kind in graph["edges"]]
        return {n["name"]: n for n in nodes}, sorted(edges), sorted(extra), sorted(files)

    def test_php_a_changed_class_its_new_member_and_the_untouched_ones_it_extends_and_implements(
        self,
    ):
        repo = php().write("src/Pay/Card.php", card(PAY + REFUND))
        nodes, edges, extra, files = self.graph(repo)
        self.assertEqual(edges, ["Card ext Gateway", "Card impl Refunds"])
        about = {
            name: (nodes[name]["kind"], nodes[name]["change"], nodes[name]["ctx"])
            for name in ("Card", "Gateway", "Refunds")
        }
        expected = {
            "Card": ("class", "changed", False),
            "Gateway": ("abstract", "same", True),
            "Refunds": ("interface", "same", True),
        }
        self.assertEqual(about, expected)
        members = [(m[0], m[2], m[5]) for m in nodes["Card"]["members"]]
        self.assertEqual(members, [("pay", "+", "same"), ("refund", "-", "new")])
        # The files pulled in are answered beside the change, which stays as it was.
        self.assertEqual(extra, ["src/Base/Gateway.php", "src/Pay/Refunds.php"])
        self.assertEqual(files, ["src/Pay/Card.php"])

    def test_a_range_reads_the_untouched_classes_from_its_end_not_from_the_working_tree(self):
        repo = php().switch("feature", new=True)
        repo.write("src/Pay/Card.php", card(PAY + REFUND)).commit()
        repo.switch("main")
        repo.remove("src/Pay/Card.php", "src/Pay/Refunds.php", "src/Base/Gateway.php")
        _, edges, _, _ = self.graph(repo, "main", "feature")
        self.assertEqual(edges, ["Card ext Gateway", "Card impl Refunds"])

    def test_python_and_typescript_classes_modules_of_functions_and_what_tests_them(self):
        repo = Repo().write("readme.txt", "x\n")
        repo.commit()
        job = "from app.base import Base\n\nclass Job(Base):\n    def _go(self):\n        pass\n"
        tests = "from app.job import Job\n\ndef test_job():\n    Job()\n"
        page = "export class Page extends View {\n  open() {\n  }\n}\n"
        repo.write("app/base.py", "class Base:\n    def run(self):\n        pass\n")
        repo.write("app/job.py", job).write("tests/test_job.py", tests)
        repo.write("web/view.ts", "export class View {\n  draw() {\n  }\n}\n")
        nodes, edges, _, _ = self.graph(repo.write("web/page.ts", page))
        for edge in ("Job ext Base", "test_job.py tests Job", "Page ext View"):
            self.assertIn(edge, edges)
        self.assertEqual(nodes["test_job.py"]["kind"], "module")

    def test_a_link_that_leaves_the_repository_is_not_followed(self):
        outside = Repo().write("Gateway.php", GATEWAY)
        repo = php().remove("src/Base/Gateway.php")
        repo.commit()
        os.makedirs(repo.path("src/Base"), exist_ok=True)
        os.symlink(outside.path("Gateway.php"), repo.path("src/Base/Gateway.php"))
        repo.commit()
        _, edges, _, _ = self.graph(repo.write("src/Pay/Card.php", card(PAY + REFUND)))
        self.assertEqual(edges, ["Card impl Refunds"])


class Command(Case):
    """`flow-review classes`."""

    def stored(self, repo, path, *args, **more):
        store = temp()
        review = self.save(store, repo.dir, review_of([ref(path, 1, **more)]), *args)
        return store, review

    def read(self, store, review):
        graph = json.loads(self.ok(store, ["classes", review]))
        nodes = graph["nodes"]
        edges = [f"{nodes[a]['name']} {kind} {nodes[b]['name']}" for a, b, kind in graph["edges"]]
        return graph, {n["name"]: n for n in nodes}, sorted(edges)

    def test_the_change_is_the_stored_one_whatever_its_files_hold_now(self):
        repo = php().write("src/Pay/Card.php", card(PAY + REFUND))
        store, review = self.stored(repo, "src/Pay/Card.php")
        repo.write("src/Pay/Card.php", "<?php\n")
        graph, nodes, edges = self.read(store, review)
        self.assertEqual(graph["diff"], self.show(store, review)["diff"])
        self.assertEqual(edges, ["Card ext Gateway", "Card impl Refunds"])
        self.assertEqual([m[0] for m in nodes["Card"]["members"]], ["pay", "refund"])
        self.assertTrue(nodes["Gateway"]["ctx"])
        self.assertFalse(nodes["Card"]["ctx"])

    def test_a_deleted_class_keeps_the_lines_it_had(self):
        repo = php().remove("src/Pay/Card.php")
        store, review = self.stored(repo, "src/Pay/Card.php", side="old")
        _, nodes, _ = self.read(store, review)
        card = nodes["Card"]
        self.assertEqual((card["change"], card["line"]), ("removed", 6))

    def test_a_range_takes_the_untouched_classes_from_its_end(self):
        repo = php().switch("feature", new=True)
        repo.write("src/Pay/Card.php", card(PAY + REFUND)).commit()
        repo.switch("main")
        repo.remove("src/Pay/Refunds.php", "src/Base/Gateway.php")
        store, review = self.stored(repo, "src/Pay/Card.php", "--base", "main", "--head", "feature")
        _, _, edges = self.read(store, review)
        self.assertEqual(edges, ["Card ext Gateway", "Card impl Refunds"])

    def test_a_change_without_code_has_no_classes_and_an_unknown_review_is_refused(self):
        repo = Repo().write("a.txt", "one\n")
        repo.commit()
        store, review = self.stored(repo.write("a.txt", "two\n"), "a.txt")
        graph, _, _ = self.read(store, review)
        self.assertEqual((graph["nodes"], graph["edges"]), ([], []))
        self.refused("fr-99", store, ["classes", "fr-99"])
