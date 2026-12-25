# How Flow Review works

For people and agents who work on the code. [Using the plugin](orca-plugin.md) covers the pages, [the command's page](cli.md) the commands, [store.md](store.md) the review's JSON and the store, and [AGENTS.md](../AGENTS.md) the checks and the rules of every change. Read the section of the part you change.

The sidebar and the tab are sandboxed pages. They ask the plugin's worker, which runs in Node with the user's access. The worker runs the `flow-review` command for every read and write of the store. Agents run the same command.

In the tables, a file named without its folder is in the folder the section names.

## The command and the store

`core/` says what a review is, whatever keeps or shows it:

| File in `core/` | Does |
|---|---|
| `gitdiff.py` | Reads the change from git. `run_git` in it is the only place the command starts git, taken from the absolute folders on PATH: a repository can hold a `git.exe`, and Windows looks in the current folder first. |
| `repos.py` | Finds the repositories of a workspace |
| `spec.py` | Checks the review an agent wrote |
| `coverage.py` | Works out which changed lines the references reach |
| `ranges.py` | The ranges of a step, and what tells them apart |
| `matching.py` | Finds lines in another version of a text |
| `placing.py` | Finds comments, references and marks in a later diff |
| `classes.py` | The classes and functions of a change and how they connect |
| `feedback.py` | Turns the reviewer's part into a prompt |
| `shell.py` | Writes a path or a name as one word of a command an agent types |
| `errors.py` | `Refused`, the error a command ends with when it says no |

`store/` holds what is kept, and each change to it:

| File in `store/` | Does |
|---|---|
| `storage.py` | The SQLite database, and all that opens it |
| `diffs.py` | The stored diffs, as `placing.py` reads them |
| `refresh.py` | Brings a review to the present code |
| `answers.py` | Changes the reviewer's part |
| `marks.py` | The marks on steps and ranges |
| `replies.py` | The agent's replies |
| `sends.py` | Keeps what went to an agent |
| `rounds.py` | Stores what comes back from an HTML page |
| `requests.py` | The requests for new reviews and updates |
| `todo.py` | Lists what an update has to look at, and tells which lines in no flow are new or edited |
| `launcher.py` | Names the command as an agent types it: the launcher, and on Windows the Python before it |

`cli/` is the command over those: the entry point `flow-review`, `main.py` with the commands, and `session.py`, the Orca session it runs in.

- Only `store/storage.py` opens the database, and nothing but the launcher builds a path into the store (`tests/layers.test.ts`).
- The command keeps its compiled Python in `~/.cache/flow-review`, or under `XDG_CACHE_HOME`, never in the plugin's folder.
- On Windows the entry point sets both streams to what they are elsewhere: UTF-8, LF, and `BrokenPipeError` when the reader is gone (`set_streams`). A path in a repository has `/` on every system, so it is built with `posixpath`, never `os.path`.
- `storage.changed` takes the kind of what a write changed: the reviews and requests, or the feedback. The pages follow the two apart ([Noticing a change](store.md#noticing-a-change)).
- `next_review_id` in `store/storage.py` takes a review's number inside the write that stores the review. Ids are no order: `fr-10` sorts before `fr-9` as text. Two stores have the same ids, so what outlives a store, such as the browser storage of the HTML page, goes by the id and `created`.
- A review has one update asked for at a time, and `save` takes its request only with `--update` and that review.
- What a page says needs work comes from `written`, the diff the agent last wrote the review for ([The review](store.md#the-review)). A refresh never sets it.
- `todo` and `save --update` list the same lines in no flow: `split` in `store/todo.py` alone tells the new and edited ones from the others.
- The class graph is read when the classes are first shown, never with the review. A large change takes the command a second or more, and it runs outside any transaction of the store ([The class graph](store.md#the-class-graph)).

## What agents are told

`guide/` is the guide agents follow, printed by `flow-review guide`:

| File in `guide/` | Holds |
|---|---|
| `writing.txt` | How to write a review and store replies, the same for every frontend |
| `orca.txt`, `html.txt` | The parts that depend on the frontend: intro, tests, Markdown, handing over, the end of an update, comments, finish |
| `request.txt`, `update.txt` | What a request for a new review, or for an update, asks |

`frontends/orca/src/agents.ts` holds the skill `orca-flow-review`, written to `~/.claude/skills` and `~/.agents/skills` when the user turns it on (`review.setAgents`), refreshed on each start while it is on, and removed when they turn it off. It only sends agents to `flow-review guide`.

- What agents are told goes in the guide, which always fits the installed command.
- A change to the skill's own text (`skillText`) raises `SKILL_VERSION`.
- After a change to the guide or the skill, ask a fresh agent for a flow review of a demo repository, with a temporary store.
- `guide --update`, and `guide --request` of an update, print only the sections in `UPDATING` (`guide/__init__.py`). Those sections name no other one.
- A command printed for an agent names the repository with `--repo`: the agent works in the workspace's folder.
- On Windows a printed command is one line that PowerShell, CMD and Git Bash read alike, `python -I <store>/bin/flow-review.py ...`. It has no pipe, no variable and no line continuation, and a word that ends in text of the guide's own, like `<head>:<file>`, is quoted as a whole: PowerShell ends a word at its closing quote.
- A path, a branch or any other value goes into a printed command only through `core/shell.py`. On Windows letters, digits and `._/+~-` go bare, a space and `'(),#@` put the word in double quotes, and any other character is refused, quoted or not: CMD expands `%`, PowerShell `$` and the backtick, inside quotes too. Paths go with forward slashes.
- `tests/windows/words.json` has what each value becomes. `windowsPath` in `frontends/orca/src/send.ts` follows the same rule for the launcher's path, and is tested on the same file.

## The HTML page

`frontends/html/` writes a stored review as a standalone page, for use without Orca or Node: `page.py` writes it, `viewer.html` is the page, and `pasted.py` checks the prompt that comes back. The plugin does not load it. The `flow-review` Claude Code skill at the top of the repository (`SKILL.md`) leads agents to it.

- It needs `python3` 3.9 and `git` only, and makes no request to the network.
- It has its own look, in `viewer.html`, which is no reference for the plugin's pages.
- Every `<script>` tag in it carries `data-cfasync="false"` ([why](store.md#the-html-page)).
- A new field of the `flow-review-state` block is checked in `pasted.py` before anything uses it, and goes into `docs/store.md`.
- A prompt pasted from a page is stored as a send whose `to.kind` is `page`. Nothing asks for its agent (`fromPage` in `frontends/orca/ui/send.ts`).

## The worker

| File in `frontends/orca/src/` | Does |
|---|---|
| `worker.ts` | Writes the launcher when it starts, writes the tab's placeholder, and answers the pages' requests |
| `reviews.ts` | Reads the store through the command, keeps what it read while the database file does not change, and cuts each answer into parts |
| `shown.ts` | The selection both pages show, one for each workspace root. It numbers each choice and posts it as `review.shown`, keeps whether the sidebar showed the list, the finished reviews or a review, which picture of a flow and how high, drops a deleted review, and knows whether the sidebar is in view |
| `sends.ts` | Sends the comments of a review: the preview, the record in the store around the send, and the state of the agent it went to |
| `requests.ts` | New reviews and updates asked for from the pages: the request around the send, and the states the pages show |
| `watch.ts` | What the worker follows with no page in view: saved reviews, saved updates that were asked for, and the agents that hold a send or a request. Shows the notifications |
| `deliver.ts` | Hands a prompt to an open chat or a new agent, whatever it is about, and lists who can take one in a workspace |
| `send.ts`, `live.ts` | The pure parts of that: targets, arguments and what Orca's answers mean; the state of a chat and of a terminal agent |
| `orca.ts`, `env.ts`, `run.ts` | Finds and runs Orca's command-line tool; the environment its runs and the command's get, with no agent session in it; the one place that starts a program, with no console window on Windows |
| `python.ts` | What runs the command: `python3`, and on Windows the first of `python`, `py` and `python3` on PATH that is 3.9 or later |
| `open.ts` | Opens a file of a review at a line, and shows the sidebar panel, through Orca's tool |
| `agents.ts` | [The skill for agents](#what-agents-are-told) |
| `launcher.ts` | The launcher agents call the command by: `<store>/bin/flow-review`, a shell script, or on Windows `<store>/bin/flow-review.py`, which Python runs |
| `protocol.ts` | The types of requests, answers and posts, shared with the pages |

### Requests of the pages

| Requests | For |
|---|---|
| `review.here`, `review.openTab`, `review.openPanel` | The focused workspace's root; writing the placeholder and opening the tab on it; showing the sidebar panel |
| `review.choose`, `review.reveal`, `review.seen`, `review.landed` | Sharing the selection; `review.landed` answers once an opened tab has loaded |
| `review.view` | Keeping whether the sidebar shows its list, the finished reviews or a review, with the picture of a flow and its height |
| `review.stamp`, `review.list`, `review.show`, `review.rows`, `review.classes`, `review.feedback` | Reading the store |
| `review.answer` | Saving one change of the reviewer's |
| `review.changed`, `review.refresh`, `review.place` | Whether the code differs from the review's; loading the present code; finding a draft's lines in it |
| `review.sendPreview`, `review.targets`, `review.setSurface`, `review.send` | Sending the comments to an agent |
| `review.agent`, `review.showAgent` | Following that agent |
| `review.agents`, `review.setAgents` | Reading and turning the skill for agents |
| `review.draft`, `review.branches`, `review.compare`, `review.newTargets`, `review.request`, `review.dismiss` | Asking an agent for a new review or an update |
| `review.board`, `review.markSeen` | The agents' states for the list; taking a review's New mark |
| `review.finish`, `review.deletion`, `review.delete` | Finishing or reopening; what goes with a review and whether an agent is at work on it; deleting it |
| `review.openFile` | Opening a file in Orca |

### Rules of the worker

- A page asks through `orca.plugin.request`, and the types of a request and its answer go in `protocol.ts`. A request that fails shows its message in the page (`errorHtml`).
- An answer stays under Orca's cap of 1 MiB. A document that can grow goes in parts (`reviews.ts`), and the parts of two versions never mix.
- The worker reads the mark of the database file before the state it vouches for, never after (`look` in `reviews.ts`).
- A post reaches every open page of the plugin, so each one carries its root, and a page ignores the others' roots.
- Orca does not tell the worker the plugin's key. `pluginKey` in `open.ts` reads it from the folder the copy runs from: `<publisher>.<id>` for an installed copy, `local.<id>` for a development one.
- On Windows a program is started by the full path of an `.exe`, never by its name or through a shell: Windows looks in the current folder first, and a batch file reads its arguments again. The worker logs which Python and which tool of Orca it found.
- Orca's tool is polled by the worker only while a chat holds a send or a request (`watch.ts`), and by a page only for what is in view.

### Repositories of a workspace

A workspace can hold several repositories ([the search](store.md#repositories-of-a-workspace)).

- A page's `root` is the workspace: selection, tab, placeholder, targets and the agent's workspace. A review's `root` is its repository.
- A check that a review belongs to a page asks `reads.holds`. A repository path from a page is taken only when it is one of `reads.repos`.
- The stamp never searches. A page that asks for a `recent` list takes the last one read while the store has the same reviews. The list searches only when what was found is old, or a review came or went.

## What the pages share

The pages are in `frontends/orca/ui/`: the sidebar (`sidebar.html`, `sidebar.ts`) and the tab (`review.html`, `review.ts`), with the stylesheets ([what each holds](visual-style.md#the-stylesheets)) and the fonts. All modules but `review.ts`, `sidebar.ts`, `page.ts`, `asking.ts`, `cards.ts`, `chart.ts` and `divider.ts` run in Node, where the tests drive them.

| File in `frontends/orca/ui/` | Does |
|---|---|
| `page.ts` | Page helpers: polling, focus across a redraw, keys, copying |
| `follow.ts` | Keeps a page on the shared selection |
| `session.ts` | Follows the workspace's reviews |
| `model.ts` | Works out rows, flows and the lines in no flow |
| `view.ts` | Markup as strings, `esc` and the `ICON` set |
| `panes.ts`, `sheets.ts` | Draw the panes; draw what the reviewer adds |
| `menu.ts`, `modal.ts` | The popover menu; a modal's keys, focus trap, backdrop and paging |
| `folds.ts` | Which requirements and which test are open in the sidebar |
| `tree.ts`, `typography.ts` | The file list; following the editor's font |
| `agents.ts` | The sidebar's switch for the skill |
| `board.ts` | The sidebar's list of reviews and the finished ones |

- The worker holds the selection of each workspace root and numbers it. A page shows the highest number it has heard and never sends back what it was told (`follow.ts`). Pages repeat what they show with each `review.stamp`, so a worker that restarts learns it again.
- A selection can hold a line (`at`), which names its diff. A page goes to it only while its review has that diff (`lineIn` in `follow.ts`), and any other choice drops it.
- A review saved while another is on screen never takes its place, on either page. Nor does another one when the review on screen is finished or deleted: the tab keeps a finished one, and says when one was deleted (`Listing.gone`), until the reader picks another.
- `cards.ts` keeps the element of a box over a redraw, with its text field, the caret and the focus. Keys pressed in a field only type (`inField` in `page.ts`).
- A menu that each row of a list has is defined once, by the name before the colon of its buttons' `data-menu` (`row:<review id>`, `define` in `menu.ts`).
- A page copies text with `copy` in `page.ts`, within a click or key press. Orca denies its frames every permission, `navigator.clipboard` included.

## Comments, marks and replies

| File in `frontends/orca/ui/` | Does |
|---|---|
| `feedback.ts` | Holds what the reviewer adds: stored, on its way and being typed |
| `comments.ts` | Places the comments in the review |
| `cards.ts` | Keeps their boxes on the page |
| `ranges.ts` | Works out what is reviewed of a step, a file and the review, and shows a change of marks before it is stored |
| `replies.ts` | What agents answered |

- Feedback is read on its own path (`review.feedback`): a change of it never reloads rows, scrolls or changes the selection.
- The pages place no comment by its code: `core/placing.py` does, by the rules of [Finding the code again](store.md#finding-the-code-again).
- A comment's number means something only with its send. What is stored about a comment or a failed test names its id.
- A page that knows only steps reads `reviewed`, and one that shows ranges reads `flow-review ranges`. A change of one step never marks another step in `reviewed` ([Marks](store.md#marks)).
- The plugin's pages read the ranges with the feedback and work none out: `core/ranges.py` alone splits references into ranges.
- The pages mark a step, or a file, with one `range-mark` that holds all of its ranges. They use `mark` only for a step that goes by its own mark (`alone`).
- `withMark` in `ranges.ts` shows a change before it is stored and has to match `store/marks.py`: a test compares the two.
- A check of ranges always has its shape and `aria-checked` beside its color, and names its code (`checkHtml` in `view.ts`). Lines in no flow have none: the store marks ranges of steps only.
- A reply is shown with the version it answers: one whose `of` is not the present `updated` says so (`replies.ts`). The replies under a box with a field are set in its `patch`.

## Sends and requests

A send hands the reviewer's comments to an agent, and a request asks one for a new review or an update. [Sends](store.md#sends) and [Requests](store.md#requests) say what is stored. The worker's files are [above](#the-worker); these are the pages':

| File in `frontends/orca/ui/` | Does |
|---|---|
| `send.ts` | What is new since the last send, the send dialog and the agent's state |
| `target.ts` | The picker of an agent and the receipt. It knows nothing of reviews |
| `newreview.ts`, `asking.ts` | What the dialog for a new review or an update holds; running that dialog on both pages |
| `stale.ts`, `update.ts` | Asks whether the code has changed and runs Refresh; draws the strip that says so, with Update review and its agent's state |

- The prompt names the command that prints the text, which is stored with the send and printed as the preview showed it. `withExtra` in `frontends/orca/src/send.ts` puts the words of "Add to the prompt" after it, on the same line.
- An agent that already runs in a terminal is no target. A prompt goes to an open chat or starts a new agent, in the workspace of the page, and the target is looked up again as it goes.
- After a send that may have arrived, the next dialog warns ([what counts as sent](store.md#sends)).
- A chat's turn ends when `orca agent wait` says so for the request id `agent send` gave. Without an id, or when Orca cannot prove the turn, a chat counts as finished only after it was seen at work or its last reply changed, and then found done twice. A turn that failed or was cancelled is not announced.
- A chat's state is asked for while the tab is in view (`AGENT_MS` in `frontends/orca/ui/send.ts`): Orca posts changes of terminal agents only.

## Finished and deleted reviews

`frontends/orca/ui/finish.ts` has a review's menu, the Undo notice and the question before a deletion.

- A finished review keeps its code: `refresh` refuses it, and the pages neither ask whether the code changed nor offer Refresh or Update (`isFinished` in `frontends/orca/ui/session.ts`). The store's column for it is named `archived`.
- The step the worker runs to delete a review is `user-delete` ([Deleting](store.md#deleting)). The command's parser does not know it, so no help or error names it.

## The pictures of a flow

The Flows tab has two pictures of a flow, its steps and its classes (`Picture` in `frontends/orca/src/protocol.ts`).

| File in `frontends/orca/ui/` | Does |
|---|---|
| `layout.ts` | Places a chart's steps |
| `classes.ts` | Reads the class graph and draws the classes and files of a flow: what a step touches, what each box holds |
| `diagram.ts` | Places those boxes and the lines between them |
| `zoom.ts`, `chart.ts` | Work out where the picture sits in its box and how large; drag, scroll and zoom it there |
| `split.ts`, `divider.ts` | Work out how the picture and the step's details share their height; move the divider between them |

- The switch between the two changes the picture alone. Each keeps its zoom and place, and only the one in front is drawn.
- A picture has no scroll of its own: `chart.ts` moves it with a transform. A redraw of the same flow keeps its zoom and position, and only a newly selected step, or Tab onto it, brings the step into view (`revealStep` in `sidebar.ts`).
- A resize keeps a picture's zoom and place, except for one that its button fitted, which is fitted again (`chart.ts`).
- The picture takes the height that the selected step leaves it. The step takes what it needs, up to 45%, until the reader drags the divider. From then on the step's height is kept for the workspace as the reader set it (`split` in `SidebarShows`), and `settle` in `divider.ts` shows as much of it as leaves both parts their least.
- The least heights are in the stylesheets: the picture's in `chart.css` and `classes.css`, and that of the step's text over its bar in `sidebar.css`.
- The class diagram is the same for every step of a flow: a box lists all that any of its steps touches, and a step only changes what stands out. The view moves only for a box of the step that is out of sight.
- No line of the class diagram runs behind a box: one that passes a row of boxes has a place between them (`diagram.ts`). `frontends/orca/ui/tests/diagram.test.ts` holds it to that on the flows of a real review.
- A file has one mark in the class diagram, however many boxes it has: on its own box, or on a line that names the file (`markBoxes` in `classes.ts`).

## The code in the tab

`frontends/orca/ui/diff.ts` draws the code and `frontends/orca/ui/highlight.ts` its colors.

- The diff draws only the rows in view. Anything that works on all rows of a file is computed once per file or flow, not per step or scroll.
- A comment's box is not a row of the diff: it lies over a gap of its measured height (`frontends/orca/ui/review.ts`), so it stays in the page while its file is shown.

## Access

Orca asks the user to approve what the manifest (`orca-plugin.json`) asks for. A new capability goes into the manifest with the feature that needs it, and into this table.

| Grant | Used for |
|---|---|
| `trusted-worker` | The worker runs in Node with the user's access. It writes the tab's placeholder in the focused workspace, the command's launcher in the review store (`~/.local/share/flow-review/bin`), and the skill for agents in the user's skills folders once they turn it on. It reads the store through the command, which keeps its compiled Python, and nothing of a review, in `~/.cache/flow-review`, and looks at the database file for changes. It runs Orca's command-line tool to open a file at a line, to show the sidebar panel, to list the chats and installed agents, and to hand a prompt to a chat or a new one. |
| `workspace:read` | `workspace.readContext` and `workspace.list`: the focused workspace and its folder. `terminal.list`: whether the terminal of the agent the comments went to is still open. |
| `workspace:write` | `editor.open`: opening the review tab on the placeholder. `terminal.focus`: showing the terminal of the agent the comments went to. |
| `agent:launch` | `agent.launch`: starting a new agent in a terminal with the prompt. |
| `agent:read` | `agents.list`, and the event `agent.status.changed`: the state of the terminal agent the comments went to. |
| `storage:own` | The plugin's own storage: whether the user turned the skill for agents on or off, the agent and the surface (chat or terminal) picked last for a send, and the sends and requests the worker follows. |
| `notifications:show` | `notifications.show`: a review is ready, an update that was asked for is saved, and an agent finished the comments it was sent. |

The tab opens on `.flow-review/Flow Review` in the focused workspace's folder, a self-ignoring placeholder that names the workspace root. A workspace on another host is refused.
