"""Takes the steps that the plugin's and the page's tests save in tests/fixtures/command, with the command
itself: each test's repositories, runs of the command and looks into the store, as data. Folders are named
`{tmp}/t1`, and every time and id is the same in each run, so an answer can be compared as it is.

    python3 -m tests.support.player <requests> <answers>

answers requests from one pipe on another, for the tests that write those files (`npm run fixtures`)."""

import base64
import json
import os
import re
import sys
import traceback
import types
import zlib
from unittest import mock

import guide
from core import gitdiff
from store import sends, storage

from . import case, standin
from .case import HOME, ROOT, WINDOWS, cli, contents, fixed, inside, rewrite, temp

FOLDER = re.compile(r"\{tmp\}/t\d+")
# A value that is a path, with the option it is given to.
PATH = re.compile(r"(--[a-z]+=|)\{(?:tmp|home|root)\}[^{}]*")
# On Windows: what can part two names of a path, in a text or in JSON, what comes below a named folder, and
# what the command starts with there.
PARTED = r"(?:/|\\\\?)"
STARTED = re.compile(r"\b(?:python|py|python3) -I (?=\{root\}/cli/flow-review\b)")
BELOW = rf"((?:{PARTED}(?:it's a store|[\w.-]+))*)"


def raw_of(content):
    return base64.b64decode(content["base64"]) if isinstance(content, dict) else content


def mapped(value, change):
    """A value of JSON with `change` made to each text in it."""
    if isinstance(value, str):
        return change(value)
    if isinstance(value, list):
        return [mapped(v, change) for v in value]
    if isinstance(value, dict):
        return {change(k): mapped(v, change) for k, v in value.items()}
    return value


class Player:
    """The steps of one test. Used as a context, in which git is the stand-in."""

    def __init__(self):
        self.tmp, self.repos, self.stack = temp(), {}, []

    def __enter__(self):
        # The key of a send is made from a text that names folders.
        plain = types.SimpleNamespace(
            sha256=lambda raw: case.hashlib.sha256(self.named(raw.decode()).encode())
        )
        self.stack = [
            fixed(),
            mock.patch.object(gitdiff, "run_git", standin.run_git),
            mock.patch.object(sends, "hashlib", plain),
        ]
        for context in self.stack:
            context.__enter__()
        return self

    def __exit__(self, *error):
        while self.stack:
            self.stack.pop().__exit__(*error)

    def named(self, text):
        """`text` with the test's folders by name, spelled as it is on Linux."""
        for folder, name in ((self.tmp, "{tmp}"), (HOME, "{home}"), (ROOT, "{root}")):
            if WINDOWS:
                spelled = PARTED.join(map(re.escape, folder.split(os.sep)))
                text = re.sub(
                    spelled + BELOW, lambda m: name + re.sub(PARTED, "/", m.group(1)), text
                )
            else:
                text = text.replace(folder, name)
        return STARTED.sub("", text).replace(guide.WINDOWS_COPY, guide.COPY) if WINDOWS else text

    def run(self, request):
        """What a step answers. It is JSON, as the request is."""
        for folder in FOLDER.findall(json.dumps(request)):
            os.makedirs(folder.replace("{tmp}", self.tmp), exist_ok=True)
        answer = self.answer(mapped(request, self.placed))
        return mapped(json.loads(json.dumps(answer, ensure_ascii=False)), self.named)

    def placed(self, text):
        """`text` with the test's folders in place of their names."""
        whole = PATH.fullmatch(text)
        for name, folder in (("{tmp}", self.tmp), ("{home}", HOME), ("{root}", ROOT)):
            # Windows takes / too, which JSON in a text needs no escape for.
            text = text.replace(name, standin.slashed(folder))
        return whole[1] + os.path.normpath(text[len(whole[1]) :]) if whole else text

    def answer(self, asked):
        if "repo" in asked:
            return self.change(asked["repo"], asked["do"], asked["args"])
        store = asked["store"]
        if "args" in asked:
            return self.command(store, asked)
        if "contents" in asked:
            rows = contents(store, asked["contents"])
            # Compressed rows as the text they hold: zlib has versions that write other bytes for it.
            return json.loads(json.dumps(rows, default=lambda raw: zlib.decompress(raw).decode()))
        if "sql" in asked:
            with inside(store), storage.writing():
                storage.execute(asked["sql"])
            return None
        return rewrite(store, *asked["rewrite"])

    def command(self, store, asked):
        args, page = asked["args"], None
        if args[0] == "export":
            page = os.path.join(temp(), "page.html")
            args = [*args, "--out", page]
        done = cli(store, args, asked.get("given", ""), asked.get("cwd"), asked.get("env"))
        out = {"code": done.code, "out": done.out, "err": done.err}
        if page and done.code == 0:
            with open(page, encoding="utf-8") as f:
                out["data"] = re.search(r"^const D = (.*);$", f.read(), re.M).group(1)
            # The page names folders, so its size depends on where the repository and the store are.
            out["out"] = re.sub(r"\(\d+ KB\)", "({size} KB)", done.out.replace(page, "{page}"))
        return out

    def change(self, folder, what, args):
        if what == "new":
            self.repos[folder] = standin.Repo(folder)
            return None
        repo = self.repos[folder]
        if what == "write":
            args = [args[0], raw_of(args[1])]
        if what == "link":
            os.symlink(os.path.normpath(args[0]), repo.path(args[1]))
            return None
        done = getattr(repo, what)(*args)
        return done if isinstance(done, str) else None

    def marks(self):
        """By store, how many commits its database counts (docs/store.md, "Noticing a change")."""
        found = {}
        for folder, _, names in os.walk(self.tmp):
            if "reviews.db" in names:
                with open(os.path.join(folder, "reviews.db"), "rb") as f:
                    found[self.named(folder)] = int.from_bytes(f.read(28)[24:], "big")
        return found


def serve(requests, answers):
    player = None
    while True:
        with open(requests, encoding="utf-8") as f:
            request = json.load(f)
        if request == "begin":
            if player:
                player.__exit__(None, None, None)
            player = Player().__enter__()
            told = None
        else:
            try:
                told = {"got": player.run(request), "marks": player.marks()}
            except BaseException:  # the test on the other end waits for an answer
                told = {"error": traceback.format_exc()}
        with open(answers, "w", encoding="utf-8") as f:
            json.dump(told, f)


if __name__ == "__main__":
    serve(*sys.argv[1:])
