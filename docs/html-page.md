# The HTML page

The reviews in the store can also be written as one self-contained HTML file that looks like VS Code, for use without Orca. The page comes from [Hercilio1/flow-review](https://github.com/Hercilio1/flow-review). It needs `git`, `python3` 3.9 or later and a browser.

![Flows tab of the HTML page: the chart on the right, the code behind the selected step on the left](flows.webp)

## Install

It is a [Claude Code](https://docs.claude.com/en/docs/claude-code) skill:

```bash
git clone https://github.com/lucas-caribe/flow-review ~/.claude/skills/flow-review
```

That's it. Claude Code picks up skills in `~/.claude/skills/`. To use it in one project only, clone it into `<project>/.claude/skills/flow-review` instead.

To update it:

```bash
git -C ~/.claude/skills/flow-review pull
```

Then ask Claude Code for a flow review, inside a git repo with changes. With the Orca plugin installed too, the review shows in Orca unless you ask for an HTML page. `flow-review export <id> --out page.html` writes the page of any stored review ([the command](cli.md)).

## Try it without an agent

Make and save the demo review as in [the command's page](cli.md#try-it-without-an-agent), and open the HTML file that `export` writes. The pictures here show that review. Leave a comment and press **Submit** in the Review tab. Save what it copied as `~/prompt.md`, and read it back the way an agent does:

```bash
cli/flow-review paste ~/prompt.md       # stores your comments, test results and marks
cli/flow-review feedback <id>           # prints them
```

## What's on the page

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

![Classes view: the flow's classes and modules, with untouched ones in gray](classes.webp)

| Overview | Tests | Review |
| --- | --- | --- |
| ![Overview](overview.webp) | ![Tests](tests.webp) | ![Review](review.webp) |

The page is plain HTML, CSS and JS: no CDN, no network, and it works offline.

## The Submit prompt

Submit copies something like this (full sample in [`prompt-example.md`](prompt-example.md)):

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

## Review rounds

Send the review, let the agent fix things, ask for the page again. **What you already reviewed stays reviewed** unless its code changed.

![Round 2: the steps whose code changed show ↻, the rest keep their ✓](rounds.webp)

- **A ✓ is tied to the code, not the line numbers.** A step stays reviewed while its code is the same, even if it moved. If the code changed, the step shows ↻ "Changed since you reviewed it". Steps new this round show +.
- **Comments come back answered.** Last round's comments show with the agent's reply (fixed, replied or question), inline when the code is still there. Click **follow up** to answer on the same lines.
- **Tests:** a pass stays until the code of its flow changes. A failed check shows your note and the agent's reply, so you know to run it again.
- **The Overview opens with a summary:** "10 steps still reviewed · 2 changed · 1 new · 1/1 comments answered", with links to each changed step.
- **Commits in between are fine.** The next page compares with the same base, so committed code stays in the review.
- **Copy state** (Review tab) hands over your progress without sending comments. The next page has your drafts, pinned to the same code.
