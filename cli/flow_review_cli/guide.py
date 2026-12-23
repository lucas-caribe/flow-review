"""The guide an agent follows: writing a review, updating one, and working through what the reviewer
answered. The skill the plugin installs (src/agents.ts) sends agents here, so the guide always fits the
command that prints it."""

import os
import shlex
import sys

from . import storage

GUIDE = """\
# Flow Review

A flow review explains a change by the runtime flows it touches. You write it as JSON and save it with
the command below. The user reads it in Orca, in the Flow Review sidebar and its tab: flow charts beside
the code, the requirements, and manual tests to run. They comment on the code there, and the comments come
back to you.

Pick the part you need. A workspace can hold several repositories, and a review is of one of them:
`changes` and `save` take it with `--repo <its folder>`, without which they take the current folder's.
`{cmd} list` shows the reviews of every repository of the current folder with their ids.

- A change to review: "Write a review".
- A review that no longer fits the code, or that the user wants corrected or extended: "Update a review".
- Comments or failed tests to act on: "Work through the comments".
- A review the user is done with, or wants back: "Archive a review".

## Write a review

Change no code while you write a review, and write nothing in the repository. A problem you notice goes in
the review: say it in the step's `note` or ask about it in its `check`.

1. **Pick what to compare.** The default is the uncommitted changes, new files included. For a whole
   branch, or work that is already committed, give `changes` and `save` the same `--base <branch>`.
   When an earlier review is of this same change, update it instead, unless the user wants a new one.
2. **Read the change.** `{cmd} changes` lists the changed lines of each file, as
   the ranges to reference. Read the diff against the base commit it prints, the new files, and enough of
   the code around them to know what calls the change and what it calls.
3. **Find what it was meant to do:** a story, acceptance criteria, a spec, a pull request, or the user's
   request. Look at the ticket key in the branch name, specs and plans in the repository, commit messages,
   and a tracker when you have one. When you find none, say so in `source`, leave `requirements` empty,
   and do not invent any.
4. **Write the JSON** to a file in a temporary folder. The format is at the end.
   - **flows:** 4 to 8, fewer for a small change. A flow is a runtime path someone would trace, from entry
     through decisions and data to output, not a list of files. Give each 4 to 8 steps, joined by `edges`,
     with a label on each way out of a decision. Its automated tests go in a last step of kind `test`.
   - **steps:** reference the tightest ranges that show the step. A step the change leaves as it was
     (`"change": "same"`) keeps a path readable.
   - **built:** 3 to 5 points on what the change does for the product.
   - **requirements:** one for each criterion or request, with the flows that implement it. `covered`: the
     change does it. `partial`: some of it is done, and `note` says what is missing. `missing`: it was asked
     for in this change and is not there. `later`: it is not meant for this change.
   - **tests:** 5 to 10 checks a person can run by hand in the running app or a shell: the data to have
     first, short steps, and what to see. Use real values, and commands of one line they can paste. A check
     that needs a script or stand-ins belongs in the automated tests: leave it out, even if few remain.
5. **Save it:** `{cmd} save <file>`. When it lists problems, nothing was
   saved: fix them all and save again. Then look at the lines it lists as in no flow. Add each to the step
   it belongs to, a blank line to the range beside it, and save again with `--update <id>`. Lines that are
   part of no flow, such as formatting or a lockfile, can stay out: do not make up a flow to hold them.
6. **Reply in a few lines:** that the review is in Orca's Flow Review sidebar, its coverage, the
   requirements that are partial or missing, and the 2 to 4 things most worth checking. Do not repeat the
   review.

### The text

People scan a review, so keep every text short and plain.

- One idea a sentence, about 20 words at most. `why` is one sentence, `note` one or two, `check` one
  question that reading or running the code can answer.
- Plain words. Name code only when the reader will see that name in the code; otherwise say what it does.
- Where a rule is hard to follow, add an `example` with real values: "`24-CI-77` and `24CI00077` -> the
  same case".
- Put code, values and commands in single backticks. `**bold**` works too; other Markdown, such as code
  blocks and lists, shows as plain text.

## Update a review

The new version replaces the whole review and its copy of the code. The reviewer's comments, test results
and marks stay, and follow their code.

1. `{cmd} refresh <id>` loads the code as it is now and moves the review's
   ranges with it.
2. `{cmd} show <id> --source` prints the review as `save` takes it. Put it in
   a file in a temporary folder.
3. Edit it. Keep the ids of the flows, steps, tests and requirements that are still there: the reviewer's
   marks and results are tied to them.
   - A ref with a `diff` is outdated: its code changed or is gone, and its lines are those of earlier code.
     Give it the lines of the present code and take the `diff` out, or remove the ref.
   - Correct the texts and requirement statuses that no longer hold.
   - `{cmd} changes --repo <folder> --base <commit>` lists the present lines, with
     the base commit and the `workspace` folder that `show <id>` prints.
4. `{cmd} save <file> --update <id>`. It compares with the review's own base,
   also when the work was committed since. Then look at the lines it lists as in no flow, as for a new review.

## Work through the comments

1. Read what the reviewer sent. When you were sent here with a command, run it as it was given:
   `{cmd} feedback <id> --send <send id>` prints that send, with everything
   the reviewer saw in it, whatever they changed since. Without one, `{cmd} feedback <id>`
   prints the overall note, comments and failed tests of now; without an id, take the newest review of
   `list` that has any. The text says how many comments and failed checks it holds: when your tool cuts
   the output, write it to a file in a temporary folder and read all of that.
2. Go through them one by one. Make the change a comment asks for, answer its question, or say why the code
   should stay as it is. For a failed test, find the cause and fix it, or say why the result is right.
   Change only what they ask for.
3. Check your changes the way that repository does: its tests, linters and types.
4. When you changed code, update the review, so that it shows the code as it is now. Leave the reviewer's
   comments and results in place: they are theirs to remove, and `answer` is not for you.
5. Reply to each by its number in the text you read (1, 2, F1): what you changed, or your answer. Each send
   counts from 1 again.

## Archive a review

Only when the user asks. `{cmd} archive <id>` takes a review out of the list and
keeps all of it, and `{cmd} restore <id>` brings it back. So does `save --update`,
but not `refresh`. `{cmd} list --archived` lists the archived ones too. Removing
a review for good is the user's alone, with Delete in the review's menu in Flow
Review's sidebar: leave the store's files alone.

## The format

{format}"""


def command():
    """This command as an agent types it: the launcher the plugin keeps, or this copy."""
    launcher = os.path.join(storage.store(), "bin", "flow-review")
    path = launcher if os.path.isfile(launcher) else os.path.abspath(sys.argv[0])
    home = os.path.expanduser("~") + os.sep
    if path.startswith(home):
        return "~/" + shlex.quote(path[len(home) :])
    return shlex.quote(path)


REQUEST = """\
# What Flow Review asks for

The user asked for a new flow review of {what} in the repository {root}, which need not be your
current folder. Read and search the code there. Write the review as "Write a review" below says, with
these two commands:

    {cmd} changes --repo {repo} --base {base}
    {cmd} save review.json --repo {repo} --base {base} --request {id}

`review.json` is your file, in a temporary folder. Keep `--request {id}`: it tells Flow Review that
this is the review it asked for. Write a new review, also when an earlier one is of this change.

"""


def request_text(request):
    base = request["base"]
    what = (
        "the uncommitted changes" if base == "HEAD" else f"this branch against {shlex.quote(base)}"
    )
    return REQUEST.format(
        what=what,
        root=shlex.quote(request["root"]),
        repo=shlex.quote(request["root"]),
        base=shlex.quote(base),
        cmd=command(),
        id=request["id"],
    )


def text(form):
    return GUIDE.replace("{cmd}", command()).replace("{format}", form)
