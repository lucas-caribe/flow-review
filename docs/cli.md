# The flow-review command

Agents write and read reviews with one command. The Orca plugin puts it at `~/.local/share/flow-review/bin/flow-review`; in a clone of this repository it is `cli/flow-review`, as below. It needs `git` and `python3` 3.9 or later (standard library only).

On Windows the plugin puts `flow-review.py` in that folder, and Python runs it, in PowerShell, CMD and Git Bash alike: `python -I C:/Users/you/.local/share/flow-review/bin/flow-review.py`. In a clone it is `python -I cli/flow-review`. The Python can also be there as `py` or `python3`.

What agents are given on Windows holds the repository's folder and the branches of the review. A folder or a branch with a character that a shell there could act on, such as `&`, `%`, `$`, `^`, `!`, `"` or a backtick, is refused with a message that names it when a review is asked for. Comments on a review of such a folder can still be sent. Spaces, `'`, `(`, `)`, `,`, `#` and `@` are fine.

## Commands

`cli/flow-review -h` lists every command, also those that only the plugin runs, and `-h` after a command explains its options.

- `<repo>` is the repository's folder. Without `--repo`, a command takes the folder it runs in.
- `<id>` is a review's id, like `fr-12`. `save` prints it, and `list` shows it.
- A file that a command reads can be `-`, for standard input.

### Write a review

| Command | Does |
|---|---|
| `cli/flow-review guide` | Prints the guide agents follow to write, update and answer a review |
| `cli/flow-review changes --repo <repo>` | Lists the changed files and line ranges, uncommitted changes only |
| `cli/flow-review save review.json --repo <repo>` | Checks a review of those changes, stores it and prints its id |
| `cli/flow-review save review.json --repo <repo> --base main` | The same for a whole branch, uncommitted changes included |
| `cli/flow-review save review.json --repo <repo> --base main --head my-branch` | The same for the commits alone, without a checkout |

`changes` takes `--base` and `--head` too. Give both commands the same ones.

`save` checks every reference against the diff. It refuses lines that don't exist, and lists the changed lines that no flow covers. A reference can also point at unchanged code, to show context.

### Read reviews

| Command | Does |
|---|---|
| `cli/flow-review list --repo <repo>` | Lists the reviews of a workspace or repository, last updated first |
| `cli/flow-review list --all` | Lists the reviews of every workspace |
| `cli/flow-review show <id>` | Prints a review: its flows, files and how much is reviewed |
| `cli/flow-review show <id> --json` | Prints all of it as JSON, with your comments, test results and marks |

### Answer the comments

| Command | Does |
|---|---|
| `cli/flow-review feedback <id>` | Prints your comments, the failed tests and the overall note, as a prompt for an agent |
| `cli/flow-review feedback <id> --send <send id>` | Prints one send, as it was when it went to the agent |
| `cli/flow-review reply <id> replies.json --send <send id>` | Stores the agent's replies, which show under your comments and failed tests |

A send is one round of comments that went to an agent. The prompt the agent gets names its id, and so does [`paste`](#use-the-html-page). The replies name the numbers in that send, with `F1` for the first failed test:

```json
[
  { "n": 1, "status": "fixed", "text": "The key is made per attempt." },
  { "n": "F1", "status": "question", "text": "Which card did you use?" }
]
```

A reply's `status` is `fixed`, `replied` or `question`.

### Update a review

| Command | Does |
|---|---|
| `cli/flow-review guide --update` | Prints only how to update a review |
| `cli/flow-review refresh <id> --check` | Says whether the code differs from the review's, and changes nothing |
| `cli/flow-review refresh <id>` | Loads the present code into the review |
| `cli/flow-review todo <id>` | Lists what the changed code needs in the review |
| `cli/flow-review show <id> --source --flow <flow id> --out flow.json` | Writes one flow to a file, to edit it |
| `cli/flow-review show <id> --source --about --out about.json` | Writes the title, summary, overview and tests to a file |
| `cli/flow-review save flow.json --update <id> --part` | Replaces only what the file holds |
| `cli/flow-review show <id> --source --out review.json` | Writes the whole review to a file, as `save` takes it |
| `cli/flow-review save review.json --update <id>` | Replaces the whole review, which can also remove parts of it |

`--out` writes the file as UTF-8 in any shell. A redirect (`>`) in Windows PowerShell does not, and garbles letters such as `é`.

An update keeps your comments, test results and marks.

### Finish a review

| Command | Does |
|---|---|
| `cli/flow-review finish <id>` | Takes a review out of the list and keeps all of it, with the code it has now |
| `cli/flow-review list --repo <repo> --finished` | Lists the finished reviews too |
| `cli/flow-review reopen <id>` | Puts a finished review back in the list |

To delete a review for good, use its menu in the sidebar.

### Use the HTML page

| Command | Does |
|---|---|
| `cli/flow-review guide --for html` | Prints the guide for reviews read on the HTML page |
| `cli/flow-review export <id> --out page.html` | Writes a review as one HTML file |
| `cli/flow-review paste prompt.md` | Stores what you did on the page, from a file with the prompt that **Submit** copied |

[The HTML page](html-page.md) shows how it works.

## The review in short

```json
{
  "title": "Checkout: retry soft declines once",
  "summary": "One sentence on the change.",
  "overview": {
    "source": "story SHOP-42",
    "built": ["What the change does, in plain words"],
    "requirements": [
      { "id": "AC1", "title": "Retry a soft decline once", "status": "covered", "flows": ["checkout"] }
    ]
  },
  "flows": [{
    "id": "checkout", "name": "Declined card at checkout", "emoji": "💳",
    "why": "Why this flow matters",
    "steps": [
      {
        "id": "charge", "label": "charge(): paid or declined?", "kind": "decision", "change": "changed",
        "note": "What changed", "check": "What the reviewer should check",
        "refs": [{ "file": "app/payments/charge.py", "lines": [1, 22] }]
      },
      { "id": "pending", "label": "Order → payment_pending", "kind": "data", "change": "new" }
    ],
    "edges": [["charge", "pending", "declined"]]
  }],
  "tests": [{ "id": "T1", "title": "...", "covers": ["AC1"], "setup": "...", "steps": ["..."], "expect": "..." }]
}
```

- Step `kind` is one of `entry`, `step`, `decision`, `data`, `config`, `output` or `test`.
- Step `change` is one of `new`, `changed` or `same`.
- Line numbers are new-side. Use `"side": "old"` for removed code.

`cli/flow-review save -h` has the full format, and [`example/flows.example.json`](../example/flows.example.json) is a whole review.

## Try it without an agent

`example/` has a small demo: a checkout app where a soft card decline queues one retry. It has one real bug for you to find. `make-demo.sh` deletes the folder you give it, so give it a new one. Run these in a clone of this repository:

```bash
bash example/make-demo.sh ~/checkout-demo                                 # a repo with uncommitted changes
cli/flow-review save example/flows.example.json --repo ~/checkout-demo    # prints the review's id
cli/flow-review feedback <id>                                             # your comments, test results and marks
```

To read it, open `~/checkout-demo` as a workspace in Orca, or write [the HTML page](html-page.md) with `cli/flow-review export <id> --out ~/checkout-demo.html`.

## How it fits together

```text
git diff ─────┐                                 ┌── Orca's sidebar and tab
              ├── flow-review save ──> store ───┤
review.json ──┘                                 └── export ──> one .html file
```

The store is `~/.local/share/flow-review`. It keeps each review with its own copy of the diff, your comments, test results and marks, and the agent's replies. [store.md](store.md) describes it.
