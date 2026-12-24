# The flow-review command

Agents write and read reviews with one command. The Orca plugin puts it at `~/.local/share/flow-review/bin/flow-review`; in a clone of this repository it is `cli/flow-review`, as below. It needs `git` and `python3` 3.9 or later (standard library only).

`cli/flow-review -h` lists every command, and `-h` after one explains it. `cli/flow-review guide` prints the guide agents follow.

## Commands

```bash
cli/flow-review changes --repo <repo>                       # the changed files and line ranges
cli/flow-review save review.json --repo <repo>              # check a review and store it
cli/flow-review save review.json --repo <repo> --base main  # a whole branch, uncommitted changes included
cli/flow-review save review.json --repo <repo> --base main --head my-branch   # commits only, without a checkout
cli/flow-review list --repo <repo>                          # the stored reviews and their ids
cli/flow-review export <id> --out page.html                 # write the HTML page

# next round
cli/flow-review refresh <id>                                # load the present code
cli/flow-review todo <id>                                   # what the changed code needs in the review
cli/flow-review show <id> --source > review.json            # the review as save takes it
cli/flow-review save review.json --update <id>              # replace it, and keep the reviewer's part
cli/flow-review show <id> --source --flow <flow id>         # one flow of it
cli/flow-review save flow.json --update <id> --part         # replace only what the file holds
```

`save` checks every reference against the diff. It refuses lines that don't exist, and lists the changed lines that no flow covers. A reference can also point at unchanged code, to show context.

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
