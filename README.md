# flow-review

Review code by the flows it changes, not file by file.

An agent reads your diff and writes a short review as JSON: what was built, which requirements it covers, the runtime flows it touches and how to test it by hand. The `flow-review` command checks it against the diff and stores it. You read it in one of two places:

| | HTML page | Orca plugin |
| --- | --- | --- |
| **What it is** | One self-contained file that looks like VS Code | A sidebar and a review tab inside [Orca](#the-orca-plugin) |
| **Comments go back** | **Submit** copies them as a prompt you paste to the agent | **Send to agent** hands them to a chat |
| **Only here** | Works without Orca, and draws the classes of the whole change | Opens the real file in the editor, shows what the agent is doing, notifies you when it is done |
| **Needs** | Claude Code and a browser | Orca 1.4.291 or later |

Click a step in a flow chart and the editor jumps to the exact lines behind it. Leave comments the way you would on a PR.

![Flows tab of the HTML page: the chart on the right, the code behind the selected step on the left](docs/flows.png)

## Install

Both need `git` and `python3` 3.9 or later (standard library only). You can install one or both: they read the same reviews.

### The HTML page

It is a [Claude Code](https://docs.claude.com/en/docs/claude-code) skill:

```bash
git clone https://github.com/lucas-caribe/flow-review ~/.claude/skills/flow-review
```

That's it. Claude Code picks up skills in `~/.claude/skills/`. To use it in one project only, clone it into `<project>/.claude/skills/flow-review` instead.

To update it:

```bash
git -C ~/.claude/skills/flow-review pull
```

### The Orca plugin

1. Turn on plugins in Orca, under **Settings → Plugins**.
2. Ask Orca to install it:

   ```bash
   orca plugin install lucas-caribe/flow-review
   ```

   The plugin runs its own code, so this first run installs nothing. It lists the access the plugin asks for and prints the same command with `--approve <fingerprint>`. Run that one to agree.

3. Open the **Flow Review** panel in the right sidebar:

   ```bash
   orca plugin open lucas-caribe.flow-review
   ```

4. Press **Turn on** in the card **Let agents write reviews**. It adds a small skill, `orca-flow-review`, for Claude Code and other agents that read skills. The switch at the bottom of the panel removes it.

To update it, run `orca plugin update lucas-caribe.flow-review`.

The plugin reviews workspaces on your own machine, not on a remote host.

## Use

Ask your agent, inside a git repo with changes:

```text
> flow review my changes
> flow review this branch against main
```

The agent reads the diff and looks for the story or ACs (the ticket key in the branch name, specs, commits, your tracker). Then it writes the review and tells you where to read it. It never invents requirements. If it finds none, the review says so.

By default it reviews **uncommitted changes**, including new files. Name a base branch to review a whole branch.

In Orca you can also press **New review** in the sidebar. With both installed, the review shows in Orca unless you ask for an HTML page.

## Try it without an agent

The repo ships a small demo: a checkout app where a soft card decline queues one retry. `make-demo.sh` deletes the folder you give it, so give it a new one.

```bash
cd ~/.claude/skills/flow-review
bash example/make-demo.sh ~/checkout-demo                                      # a repo with uncommitted changes
cli/flow-review save example/flows.example.json --repo ~/checkout-demo         # prints the review's id
cli/flow-review export <id> --out ~/checkout-demo.html
```

Open `~/checkout-demo.html` in a browser. The demo has one real bug for you to find. The screenshots on this page show it.

Leave a comment and press **Submit** in the Review tab. Save what it copied as `~/prompt.md`, and read it back the way an agent does:

```bash
cli/flow-review paste ~/prompt.md       # stores your comments, test results and marks
cli/flow-review feedback <id>           # prints them
```

## The HTML page

| Tab | What you get |
| --- | --- |
| **Overview** | What the change does, in 3 to 5 bullets. Each AC or request is marked `covered`, `partial`, `missing` or `later`, with a short example. |
| **Flows** | A library of flow charts (entry → decisions → data → output). Click a step: its code is highlighted and the rest dims. The inspector says what changed and what to check. |
| **Tests** | Functional checks for you to run by hand, not the unit tests the agent already ran. Real values: setup, steps, expected result. Commands to run show as code blocks with a Copy button. Mark each one pass or fail and add a note. |
| **Review** | Your comments grouped by file, an overall note and **Submit · copy prompt**. |

Around the tabs:

- An **explorer** on the left lists only the changed files and the ones a flow points at. Each file shows how many flow steps touch it, and a ✓ for the selected step's ranges in it.
- **Classes view:** switch the explorer to Classes for a class diagram of the selected step (block), the flow or the whole change: what extends, implements and uses what, in PHP, Python and JS/TS. New and changed members are colored. Untouched classes the change relies on show in gray. Click a class or a method to open it.
- **Comments:** click the `+` in the gutter, drag across lines, or select text and click **Comment**. They stay in your browser, even after a reload.
- A **"Not in any flow"** list catches changed lines no flow explains, so nothing slips by.
- **Reviewed marks per range:** each step lists the line ranges it covers, each with its own ✓. Check them one by one (or press `v`), and the step is reviewed when all are. Marking the step reviewed (`r`) checks them all.

![Classes view: the flow's classes and modules, with untouched ones in gray](docs/classes.png)

| Overview | Tests | Review |
| --- | --- | --- |
| ![Overview](docs/overview.png) | ![Tests](docs/tests.png) | ![Review](docs/review.png) |

The page is plain HTML, CSS and JS: no CDN, no network, and it works offline.

### The Submit prompt

Submit copies something like this (full sample in [`docs/prompt-example.md`](docs/prompt-example.md)):

````md
Please work through my code review of the uncommitted changes in `checkout-demo` ...

### 1. `app/payments/charge.py` L19
_Flow: Declined card at checkout › charge(): paid or declined?_

```python
   19 +     result = gateway.charge(card, order.total, key=f"{order.id}:charge")
```

**Comment:** Use a key per attempt ...

### Manual checks that failed

**F1. The retry can succeed** (AC1)
- Expected: The order is `paid`, with one charge on the card.
- What happened: Order went to failed. The gateway returned the cached decline.

---

To work through this with flow-review, save this whole prompt to a file and run `... flow-review paste <file>`. ...

```flow-review-state
{"v":2,"review":"fr-12","created":"2026-12-23T09:30:00.000Z","round":1,"steps":{"checkout/charge":"bsb78wfs7t", ...},"comments":[...]}
```
````

Paste it to your agent. It fixes or replies to each comment by number. The block at the end is your progress for the next round.

### Review rounds

Send the review, let the agent fix things, ask for the page again. **What you already reviewed stays reviewed** unless its code changed.

![Round 2: the steps whose code changed show ↻, the rest keep their ✓](docs/rounds.png)

- **A ✓ is tied to the code, not the line numbers.** A step stays reviewed while its code is the same, even if it moved. If the code changed, the step shows ↻ "Changed since you reviewed it". Steps new this round show +.
- **Comments come back answered.** Last round's comments show with the agent's reply (fixed, replied or question), inline when the code is still there. Click **follow up** to answer on the same lines.
- **Tests:** a pass stays until the code of its flow changes. A failed check shows your note and the agent's reply, so you know to run it again.
- **The Overview opens with a summary:** "10 steps still reviewed · 2 changed · 1 new · 1/1 comments answered", with links to each changed step.
- **Commits in between are fine.** The next page compares with the same base, so committed code stays in the review.
- **Copy state** (Review tab) hands over your progress without sending comments. The next page has your drafts, pinned to the same code.

## The Orca plugin's pages

- The **sidebar** lists the reviews of the workspace. An open one has the requirements, each flow as a chart of its steps or a diagram of its classes, and the manual tests.
- The **review tab** has the files, the diff with the selected step's lines highlighted, a ✓ for each range, and your comments with the agent's replies. Both pages share one selection.
- **Send to agent** shows what the agent will read, then sends it to an open chat or a new agent.
- When the code changes, **Refresh** loads the present code. Your comments and marks follow their code. **Update review** asks an agent to bring the flows and texts along.

## Run it by hand

Everything goes through one command: `cli/flow-review` in the clone, or `~/.local/share/flow-review/bin/flow-review` with the Orca plugin.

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

`cli/flow-review -h` has every command. `cli/flow-review guide --for html` and `guide --for orca` print the guide the agents follow.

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

`cli/flow-review save -h` has the full format, and [`example/flows.example.json`](example/flows.example.json) is a whole review.

## How it works

```text
git diff ─────┐                                 ┌── export ──> one .html file
              ├── flow-review save ──> store ───┤
review.json ──┘                                 └── Orca's sidebar and tab
```

The store is `~/.local/share/flow-review`, outside your repositories. It keeps each review with its own copy of the diff, your comments, test results and marks, and the agent's replies. [`docs/store.md`](docs/store.md) describes it.

To work on the code, start with [`AGENTS.md`](AGENTS.md).

## Credits and license

The skill and the HTML page come from [Hercilio1/flow-review](https://github.com/Hercilio1/flow-review), by Hercilio Martins Ortiz.

[MIT](LICENSE)
