# Using the Orca plugin

A review shows in two places that share one selection: the **Flow Review** panel in the right sidebar and the review tab, which **Open tab** opens.

## Start a review

Ask your agent for a flow review, or press **New review** in the sidebar and pick what to review: your uncommitted changes, the workspace against a branch, or a range of commits. The agent can be an open chat or a new one. It never invents requirements: when it finds no story or ticket, the review says so.

The sidebar lists the workspace's reviews and shows which ones an agent is working on. Orca notifies you when a review is ready. A review's menu finishes or deletes it. A finished review leaves the list and keeps the code it was finished with, until you reopen it.

## The sidebar

| Tab | What it shows |
|---|---|
| **Overview** | What was built, and each requirement as covered, partial, missing or later. |
| **Flows** | One flow at a time, as a chart of its steps or a diagram of its classes and files. The selected step says what changed and what to check. |
| **Tests** | Checks to run by hand. Mark each one pass or fail; a failed one takes a note for the agent. |

Changed lines that no step covers are in the menu of the flows, under **Not in any flow**.

## The review tab

- The files and the diff, with the lines of the selected step highlighted. **Focus** dims the rest.
- Select lines to comment on them. **Comments** lists every comment with an overall note.
- Each range of lines has a check. A step is reviewed when all of its ranges are.
- A file opens in Orca's editor at the line.

Keys in the tab: `c` comments, `v` checks the range, `r` marks the step reviewed, `f` turns **Focus** on or off, `[` and `]` go to the block before or after, and `o` on a line opens it in the editor.

## Send to agent

**Send to agent** shows what the agent will read before anything goes out: your new comments, the failed tests and the overall note. It goes to an open chat or a new agent, never to an agent already running in a terminal. The tab then shows what that agent is doing, and Orca notifies you when it is done. Its answers show under your comments and failed tests.

## When the code changes

The review keeps its own copy of the diff, and a strip says when the code has moved on.

- **Refresh** in the review tab loads the present code. Comments and marks follow their lines; the ones whose lines changed are kept as outdated.
- **Update review** asks an agent to bring the flows, the texts and the tests up to date.
