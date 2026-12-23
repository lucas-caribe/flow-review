---
name: flow-review
description: Build an IDE-like code review page for a git repo's changes (uncommitted by default, or a whole branch). The page has an Overview (what was built, which requirements are covered), flow charts that highlight the exact code they touch, a Tests tab of manual checks, and PR-style comments that Submit copies as a prompt. Use when the user asks to "review my changes visually", for a "flow review", or to see the flows a diff touches; also when they ask to update or rebuild the review page, or paste a prompt with a `flow-review-state` block (a next review round: keep what they already reviewed).
---

# Flow review

You write a review of a change as JSON. The `flow-review` command checks it, stores it with the code, and
writes it as one HTML page, which the user opens in a browser and answers with a pasted prompt.

The command is `cli/flow-review` in the folder of this file. It needs `git` and Python 3.9 or later, and nothing to
install.

1. Run `<folder of this file>/cli/flow-review guide --for html` and follow the part that fits the request: a new
   review, comments and failed tests to work through, or a page to update. It has the review's JSON format, and every
   command written out with its path.
2. Give `--repo <repository>` when the current folder is not in the repository to review.
3. A prompt or a progress paste with a `flow-review-state` block goes to `flow-review paste` before you change any
   code. That keeps what the user reviewed for the next page.

`example/flows.example.json` is a whole review, of the small repository that `example/make-demo.sh <new folder>`
makes. Run that script only on a folder that is not there yet: it deletes the one it is given.
