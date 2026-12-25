# Flow Review

[![CI](https://github.com/lucas-caribe/flow-review/actions/workflows/ci.yml/badge.svg)](https://github.com/lucas-caribe/flow-review/actions/workflows/ci.yml)

Review code by the flows it changes, not file by file. Flow Review is an Orca plugin: an agent maps your diff to flow charts, and each step opens the code behind it.

**Works with** ![Claude Code](https://img.shields.io/badge/Claude_Code-B5562F?logo=claude&logoColor=white) ![Codex](https://img.shields.io/badge/Codex-555555) ![Gemini CLI](https://img.shields.io/badge/Gemini_CLI-4C5FD5?logo=googlegemini&logoColor=white) ![Copilot CLI](https://img.shields.io/badge/Copilot_CLI-555555?logo=githubcopilot&logoColor=white) ![OpenCode](https://img.shields.io/badge/OpenCode-555555?logo=opencode&logoColor=white) ![Cursor](https://img.shields.io/badge/Cursor-555555?logo=cursor&logoColor=white) and any other agent that reads skills from `~/.agents/skills`.

![The Flow Review icon, name and tagline "Review code by the flows it changes, not file by file", beside the sidebar with a flow chart and its selected step](images/cover.webp)

| | |
|---|---|
| ![An agent chat asking for a flow review, beside the sidebar's Overview: what was built, and the requirements with one marked Missing](images/ask.webp) | ![The review tab with the lines of the step charge() highlighted in charge.py, beside the sidebar with that step selected in the flow chart](images/flows.webp) |
| ![The sidebar with the flow "Declined card at checkout" as a diagram of its classes and files, the ones of the selected step highlighted](images/classes.webp) | ![The sidebar's Tests tab: a passed test, and a failed one open with its setup, steps, expected result and a note on what happened](images/tests.webp) |
| ![The Send to agent dialog: the chat that wrote the review as the target, what the agent reads, the prompt and a field to add to it](images/send.webp) | ![The Comments view of the review tab: two comments on charge.py, one answered by the agent as Fixed and one as Replied](images/replies.webp) |

## How it works

1. **Ask for a review.** Say "flow review my changes" or "flow review this branch against main" to your agent, or press **New review** in the sidebar. The agent reads the diff and the story behind it, then writes the review.
2. **Walk the flows.** Click a step and the review tab goes to its lines. Mark what you have read, comment on the code and try the manual tests. Changed lines that no flow explains are listed too, so nothing slips by.
3. **Send it back.** **Send to agent** hands your comments and failed tests to a chat or a new agent, and the answers show under your comments. When the code changes, your comments and marks follow it.

## Install

In a terminal inside Orca:

```sh
orca plugin install lucas-caribe/flow-review
```

In other terminals on Linux the command is `orca-ide`. Orca lists the access the plugin asks for and prints the command that approves it. Approving lets the plugin run with your user's access, so it can read your diffs, keep your reviews and hand them to your agents. It needs Orca 1.4.291 or later with plugins turned on (**Settings → Plugins**), `git`, and Python 3.9 or later on your `PATH`: as `python3`, or on Windows as `python`, `py` or `python3`. It works on local workspaces, not on a remote host.

To update the plugin, run `orca plugin update lucas-caribe.flow-review`. To remove it, turn [the skill](#get-started) off first, then run `orca plugin uninstall lucas-caribe.flow-review`. Your reviews stay either way. To delete them too, run `rm -r ~/.local/share/flow-review ~/.cache/flow-review` after uninstalling. In PowerShell that is `Remove-Item -Recurse ~/.local/share/flow-review, ~/.cache/flow-review`.

## Get started

1. **Turn on the skill.** Open the **Flow Review** panel in Orca's right sidebar. Under **Let agents write reviews**, press **Turn on**. That adds a small skill, `orca-flow-review`, to `~/.claude/skills` for Claude Code and to `~/.agents/skills` for the other agents. The switch at the bottom of the panel removes it.
2. **Ask an agent for a review.** In a workspace with changes, tell your agent "flow review my changes". Orca notifies you when the review is ready.
3. **Open the review.** Pick it from the list in the panel, then press **Open tab** at the top to see the code beside it. In a narrow panel that button is only an icon.

[Using the plugin](docs/orca-plugin.md) covers the rest.

## Your data

Reviews live in `~/.local/share/flow-review`, outside your repos. A workspace gets only a small `.flow-review` folder that keeps itself out of git.

The command keeps its compiled Python, and nothing of a review, in `~/.cache/flow-review`. The skill is written to your agents' folders only once you turn it on.

## Learn more

- [Using the plugin](docs/orca-plugin.md): the sidebar, the review tab, sending to agents and updates.
- [The `flow-review` command](docs/cli.md): its commands by task, the review's JSON, and a demo to try without an agent.
- [The HTML page](docs/html-page.md): the same reviews in a browser, without Orca.

## Develop

Working on the plugin? Start with [AGENTS.md](AGENTS.md).

## Credits and license

The original skill and the HTML page come from [Hercilio1/flow-review](https://github.com/Hercilio1/flow-review), by Hercilio Martins Ortiz.

MIT, see [LICENSE](LICENSE).
