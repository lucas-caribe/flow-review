# Flow Review: working on the plugin's code

An Orca plugin (id `flow-review`) for reviewing a change by the runtime flows it touches. A review shows on two pages
that share one selection: the sidebar panel has the overview with the requirements, the flows, each as a chart of its
steps or a diagram of its classes and files, the selected step and the manual tests; the review tab has the files and
the diff, with the selected step's lines highlighted, and the reviewer's comments. Reviews are kept in a store outside
the repositories, written by the `flow-review` command. `docs/first-version.md` is the spec of the first version. Orca
transpiles the TypeScript when it loads, so there is no build step.

The same reviews are written as a standalone HTML page by `frontends/html/`, for use without Orca or Node. The
`flow-review` Claude Code skill (`SKILL.md`, `docs/html-page.md`, `example/`) leads agents to that page. The plugin does not
load it; the skill it installs for agents is another one, `orca-flow-review` (`frontends/orca/src/agents.ts`). The formatters and
linters leave `SKILL.md`, `README.md`, `example/`, `docs/` and `frontends/html/viewer.html` alone.

## Layout

| Path | What it holds |
|---|---|
| `orca-plugin.json` | The manifest: the sidebar panel, the custom editor for files named `Flow Review`, the capabilities. |
| `core/` | What a review is, whatever keeps or shows it: `gitdiff.py` reads the change, `repos.py` finds the repositories of a workspace, `spec.py` checks the review, `coverage.py` its references, `ranges.py` the ranges of a step and what tells them apart, `placing.py` finds comments, refs and marks in a later diff, `matching.py` finds lines in another version of a text, `classes.py` works out the classes and functions of a change and how they connect, `feedback.py` turns the reviewer's part into a prompt. It imports nothing of the other folders and names no frontend. |
| `store/` | What is kept, and each change to it: `storage.py` the SQLite database and all that opens it, `diffs.py` its diffs as `placing.py` reads them, `refresh.py` brings a review to the present code, `answers.py` changes the reviewer's part, `marks.py` the marks on steps and ranges, `replies.py` the agent's replies, `sends.py` keeps what went to an agent, `rounds.py` stores what comes back from an HTML page, `requests.py` the requests for new reviews and updates, `todo.py` lists what an update has to look at and tells which lines in no flow are new or edited, `launcher.py` names the command as an agent types it. It imports `core`. |
| `guide/` | The guide agents follow: `writing.txt`, how to write a review and store replies, the same for every frontend; `orca.txt` and `html.txt`, the parts that depend on the frontend (intro, tests, Markdown, handing over, the end of an update, comments, finish); `request.txt` and `update.txt`, what a request for a new review or an update asks. |
| `frontends/html/` | The standalone HTML page: `page.py` writes it from a stored review, `viewer.html` is the page, `pasted.py` checks the prompt that comes back. It imports `core` and `store`. |
| `cli/` | The `flow-review` command over those: the entry point `flow-review`, `main.py` the commands, `session.py` the Orca session it runs in. All five are Python 3.9 or later, standard library only; `tests/layers.test.ts` checks who imports whom. |
| `docs/store.md` | The review's JSON and the store's database: the contract between the command, the worker, the tab and the skill. A change to either goes in both. |
| `frontends/orca/src/worker.ts` | The worker: writes the launcher when it starts, and answers the pages' requests: `review.here` names the focused workspace's root, `review.openTab` writes the tab's placeholder and opens it, `review.openPanel` shows the sidebar panel, `review.choose`, `review.reveal` and `review.seen` share the selection, `review.landed` answers once an opened tab has loaded, `review.view` keeps whether the sidebar shows its list, the finished reviews or a review, and with it the picture of a flow and its height, `review.stamp`, `review.list`, `review.show`, `review.rows`, `review.classes` and `review.feedback` read the store, `review.answer` saves one change of the reviewer's, `review.changed` asks whether the code differs from the review's, `review.refresh` loads the present code, `review.place` finds a draft's lines in it, `review.sendPreview`, `review.targets`, `review.setSurface` and `review.send` send the comments to an agent, `review.agent` and `review.showAgent` follow that agent, `review.agents` and `review.setAgents` read and turn the skill for agents, `review.draft`, `review.branches`, `review.compare`, `review.newTargets`, `review.request` and `review.dismiss` ask an agent for a new review or an update of one, `review.board` answers the agents' states for the list, `review.markSeen` takes a review's New mark, `review.finish` finishes or reopens a review, `review.deletion` says what goes with one and whether an agent is at work on it, `review.delete` deletes it, `review.openFile` opens a file in Orca. It runs in Node with the user's access. |
| `frontends/orca/src/reviews.ts` | Reads the store for the pages through the command, keeps what it read while the database file does not change, and cuts each answer into parts under Orca's 1 MiB cap. |
| `frontends/orca/src/shown.ts` | The selection both pages show, one for each workspace root: numbers each choice, posts it as `review.shown`, keeps whether the sidebar showed the list, the finished reviews or a review, which picture of a flow and how high, drops a deleted review, and knows whether the sidebar is in view. |
| `frontends/orca/src/sends.ts` | Sends the comments of a review: the preview, the record in the store around the send, and the state of the agent it went to. |
| `frontends/orca/src/requests.ts` | New reviews and updates asked for from the pages: the request around the send, and the states the pages show. |
| `frontends/orca/src/watch.ts` | What the worker follows with no page in view: saved reviews, saved updates that were asked for, and the agents that hold a send or a request. Shows the notifications. |
| `frontends/orca/src/deliver.ts` | Hands a prompt to an open chat or a new agent, whatever it is about, and lists who can take one in a workspace. |
| `frontends/orca/src/send.ts`, `frontends/orca/src/live.ts` | The pure parts of that: targets, arguments and what Orca's answers mean; the state of a chat and of a terminal agent. |
| `frontends/orca/src/orca.ts`, `frontends/orca/src/env.ts`, `frontends/orca/src/run.ts` | Finds and runs Orca's command-line tool; the environment its runs and the command's get, with no agent session in it; the one place that starts a program. |
| `frontends/orca/src/open.ts` | Runs Orca's command-line tool: opens a file of a review at a line, and shows the sidebar panel. |
| `frontends/orca/src/agents.ts` | The skill for agents, `orca-flow-review` in `~/.claude/skills` and `~/.agents/skills`: written when the user turns it on (`review.setAgents`), refreshed on each start while it is on, removed when they turn it off. It only sends agents to `flow-review guide`. |
| `frontends/orca/src/launcher.ts` | The launcher `<store>/bin/flow-review`, the path agents call the command by. |
| `frontends/orca/src/protocol.ts` | Types shared by the worker and the pages. |
| `frontends/orca/ui/` | The sandboxed pages: the sidebar (`sidebar.html`, `sidebar.ts`) and the tab (`review.html`, `review.ts`), with `app.css`, `view.ts` (markup as strings, `esc`, the `ICON` set), `menu.ts` (the popover menu), `modal.ts` (a modal's keys, focus trap, backdrop and paging) and the fonts. |
| `frontends/orca/ui/` (the review's parts) | `review.ts` wires the tab and `sidebar.ts` the sidebar, both with `page.ts` (shared page helpers) and `follow.ts` (keeps a page on the shared selection). `session.ts` follows the workspace's reviews, `model.ts` works out rows, flows and the lines in no flow, `feedback.ts` holds what the reviewer adds (stored, on its way and being typed), `comments.ts` places its comments in the review, `ranges.ts` works out what is reviewed of a step, a file and the review and shows a change of marks before it is stored, `stale.ts` asks whether the code has changed and runs Refresh, `update.ts` draws the strip that says so, with Update review and its agent's state, `sheets.ts` draws it, `replies.ts` what agents answered to it, `folds.ts` holds which requirements and which test are open in the sidebar, and `cards.ts` keeps its boxes on the page, `panes.ts` draws the panes, `diff.ts` the code, `highlight.ts` its colors, `layout.ts` places a chart's steps, `zoom.ts` works out where the chart or the class diagram sits in its box and how large, `chart.ts` drags, scrolls and zooms it there, `split.ts` works out how that picture and the step's details share their height, `divider.ts` moves the divider between them, `classes.ts` reads the class graph and draws the classes and files of a flow (what a step touches, what each box holds), `diagram.ts` places those boxes and the lines between them, `tree.ts` the file list, `typography.ts` follows the editor's font, `agents.ts` holds the sidebar's switch for the skill, `board.ts` the sidebar's list of reviews and the finished ones, `finish.ts` a review's menu, the Undo notice and the question before a deletion, `newreview.ts` what the dialog for a new review or an update holds, and `asking.ts` runs that dialog on both pages. `send.ts` holds what is new, the send dialog and the agent's state, `target.ts` its picker and receipt, which know nothing of reviews. All but `review.ts`, `sidebar.ts`, `page.ts`, `asking.ts`, `cards.ts`, `chart.ts` and `divider.ts` run in Node. |
| `frontends/orca/scripts/store-images.sh`, `store-images/` | The generator of `images/`: `frames.ts` has one frame per image, with real pages over the demo review, `shoot.mjs` shoots them, `tests/frames.test.ts` keeps them in step with the manifest and the README. |
| `images/` | The pictures of the README, which are also those of the plugin's page in Orca. Written by `npm run store-images`. |
| `README.md`, `docs/orca-plugin.md`, `docs/cli.md`, `docs/html-page.md` | For users: the README is a short front page of the Orca plugin, and the details are in the others. |
| `frontends/orca/icons/` | The tab icon. The panel icon is an SVG path in the manifest. |
| `frontends/orca/scripts/` | `preview.sh` and `preview/`: every page state rendered, screenshotted and checked for layout, icon alignment and contrast (`pages.ts` builds them, `tab.ts` the review's from the stored review in `demo.json`, `classes.ts` those with the classes of a flow from the demo's class graph in `classes.json` and flows of a real review in `flows.json`, `updating.ts` those of an update, `shoot.mjs` shoots them with Playwright core, `layout.ts`, for layout and icons, and `contrast.ts` measure); `chrome.sh`, the Chromium lookup. |
| `.github/` | What runs on GitHub: the workflows, `actions/setup-orca/` (the pinned Orca the checks run on) and Dependabot's settings. |
| `.orca/`, `node_modules/` | Generated (`orca plugin types .`, `npm install`) and ignored. Dev tools only: the plugin needs neither at runtime. |

### Tests

| Path | What it holds |
|---|---|
| `tests/command/` | The tests of the command and the store, in Python (`unittest`). They call `cli.main.main` in their own process, on a temporary store, over a stand-in for git. |
| `tests/git/` | What depends on git itself: the changes git tells in odd ways, some tests of `tests/command/` run again over git, and the stand-in compared with git on repositories made by chance. |
| `tests/support/` | What those two share: `case.py` runs the command and looks into a store, `reviewed.py` a review and what is asked of it, `standin.py` the stand-in for git, at `run_git` of `core/gitdiff.py`, `realgit.py` the same `Repo` over git, `oddcases.py` the odd changes, `player.py` the saved steps of the TypeScript tests. |
| `tests/fixtures/` | Written by `npm run fixtures`, never by hand: `git/` what git answers in the odd changes, `command/` what the command answers in the tests in TypeScript. |
| `frontends/orca/**/tests/*.test.ts` | The plugin's tests, in a `tests/` folder inside the folder of the code they test: the worker and the pages, over the command's saved answers and a stand-in for Orca. |
| `tests/page-*.test.ts` | The HTML page: its script, run in Node (`tests/testpage.ts`) on the data the command writes. What the page hands back goes to the command as a part of the saved steps. |
| `tests/layers.test.ts`, `tests/guard.test.ts` | Who imports whom, and that no test starts a program. |
| `tests/test*.ts` | The helpers of the TypeScript tests: `testenv.ts` (temporary folders, fixed times and ids, the stand-in for programs, `test` and `Repo`), `testcommand.ts` (the saved answers), `testreview.ts` (the command and a small review), `testorca.ts` (Orca's tool and host), `testsend.ts` (a review with feedback and the worker over that Orca). |

A TypeScript test that reaches the worker imports `test` and what else it needs from `tests/testenv.ts`, before anything
else. Its repositories and its runs of the command are steps, saved in `tests/fixtures/command/` with the command's
answers; `tests/command/test_recorded.py` takes the same steps with the command itself and compares the answers. A
change of such a test, or of what the command answers, needs `npm run fixtures`: read the diff of the fixtures as a part
of the change.

## Commands

Use the Orca CLI shim, `~/.config/orca/linux-orca-cli-shim/orca`. `/usr/bin/orca` is the GNOME screen reader.
`npm run test` and `npm run check` use the shim (`ORCA_CLI` overrides its path).

```sh
npm install              # dev tools and the pre-commit hook (husky, lint-staged)
orca plugin types .      # .orca/, which the type check needs
npm run check            # lint, format check, types, shellcheck, orca plugin test .
npm run test             # the tests: test:command (Python) and test:plugin (TypeScript); neither starts a program
npm run test:git         # the tests over git itself, which `npm run check` leaves to GitHub
npm run fixtures         # writes tests/fixtures anew, with git and the command running
npm run format           # Prettier and ruff format, in place
npm run lint:fix         # ESLint and ruff, with fixes
npm run preview [name]   # every page state, as PNGs in .preview/ (gitignored), with its layout and contrast problems
npm run store-images [name]  # draws images/ again, see below
orca plugin validate . && orca plugin check .
```

`npm run check` needs `ruff` and `shellcheck` on PATH. Some of the tests alone:
`python3 -m unittest tests.command.test_save`, or `tests.git.test_diff` for one over git.

`npm run preview` shoots each state in dark and light (`-light`) with one Chromium (`PREVIEW_CHROME`, then Playwright's
headless shell, then `chromium` or Chrome on PATH). Below each shot's path it prints the layout problems (sideways
scrolling, elements past the window's edge, uneven insets around a vertical scroller, an icon whose middle is more than
0.5px from the middle of the capitals of the text beside it, or of its button when it is alone in one) and the contrast problems (text by
axe-core; icons, switches, pressed options, the focus ring and placeholders by measure). It exits 1 when there is any.
The exceptions are listed, each with its reason, in `frontends/orca/scripts/preview/layout.ts` and `contrast.ts`. The states are the
sidebar (`sidebar-*`: empty, loading, errors, the list of reviews with New, changed code, each agent state, requests being written or ended and long texts, the New review dialog with its branch and repository menus and receipts, the repository's name in the list and on an open review, the back arrow's dot, a review's menu, the Undo notice, the finished reviews, a finished one and the question before a deletion with and without its warning, the range of commits in that dialog (`sidebar-new-commits*`: empty, counted, counting, nothing in it, a wrong ref, long names, its menus), overview with its requirements folded and open, flows and long content at 280, 440 and 600px, in short windows too, lines in no flow,
the menu of the flows (`sidebar-flow-menu-*`: eight flows and the lines in none, long names and texts, a short window), the divider at both ends of its way (`sidebar-split-*`), 403 by 948px with eight flows and the strip of changed code (`sidebar-room-*`), a chart zoomed, fitted and scrolled to a step, the tab opening, focus, the review's id just copied, reviewed marks, long labels on a skip, a loop, a diagonal line and branches, outdated steps, the Tests tab with a test open, all folded and a folded note that is not saved, commands to copy and one just copied, replies to a failed test, the classes of a flow (`sidebar-classes-*`: a flow with its tests off and on, the largest flow, fitted too, each kind of class and line, a long list of functions, a class and a function the reader went to, a removed class, a file with several boxes, a box pointed at, the focus on a box, a check and the switch of the pictures, long names, short windows, a finished review, lines in no flow, a step with no box or only tests, a flow with none or only tests, no classes, loading, failed), the switch of the skill for agents), the tab (`review-*`: empty, every review finished, the review deleted, loading, errors, code, lines in no flow, the panel closed,
focus, long content, narrow windows, comments under their lines and being written, replies (`review-replies*`: each status, to an earlier version, long, under a comment being edited, in the Comments view and the outdated dialog), a prompt from an HTML page, selected lines, the line of a class, the
Comments view, reviewed marks, the strip of changed code, refreshing and failed, asking for an update on both pages (`*-update-*`: the strip in each state, the dialog and its picker), outdated comments and steps with their
dialog, the send dialog, its receipts, the agent's state and what was sent), the checks of ranges on both pages (`*-ranges-*`: none, some and all done, a save that failed, focus, many ranges and long paths, each width, a finished review, an outdated step), `code-colors`, which shows every syntax
color on every fill of a row, and `controls`, which shows every control of `app.css`. A new state of a review goes
into `frontends/orca/scripts/preview/tab.ts`, one with the classes of a flow into `classes.ts`, one of an update into `updating.ts`, any other state or control into `pages.ts`.

`npm run store-images` draws `images/<name>.webp` (1600x1000) from the present pages: run it after a change to a page that
the images show, look at them, and commit them. It needs ImageMagick's `convert` with WebP support. A new image needs a
frame in `frames.ts`, an entry in the manifest and its line in the README, with the manifest's alt text.

### The flow-review command

```sh
cli/flow-review changes [--base main]      # the changed lines, as ranges for refs; --head <ref> for a range of commits, as in save
cli/flow-review guide                       # how an agent writes, updates and answers a review; --update for the update alone, --for html for the HTML page
cli/flow-review export <id> --out page.html # the review as a standalone HTML page
cli/flow-review paste <file>                # store what came back from that page
cli/flow-review save review.json           # check and store a review; --update <id> replaces one, --part only what the file holds
cli/flow-review list | show <id> | feedback <id>   # each takes --json
cli/flow-review answer <id>                 # one change to the feedback, as JSON on stdin
cli/flow-review reply <id> replies.json --send <send id>   # an agent's replies to the comments and failed tests
cli/flow-review ranges <id>                # the ranges of each step and which are reviewed, as JSON
cli/flow-review classes <id>               # the classes of the change and how they connect, as JSON
cli/flow-review refresh <id> [--check]     # load the present code; --check only says whether it differs
cli/flow-review todo <id>                  # what an update has to look at once the present code is loaded; --all lists every line in no flow
cli/flow-review show <id> --source --flow <flow id>   # one flow as save --part takes it; --about for all but the flows
cli/flow-review show <id> --feedback       # what a page reads of the reviewer's part: the feedback, with the ranges of each step
cli/flow-review show <id> --rows           # what a page opens a review with: the review, then rows, as lines of JSON
cli/flow-review rows <id> <diff> <name>    # the rows of one file of a stored diff
cli/flow-review state                      # what tells that the store has changed
cli/flow-review send <id> --preview        # what a send to an agent would hold, --send <send id> to name it in the text; without them, one step of a send on stdin
cli/flow-review feedback <id> --send <send id>   # the text of one send
cli/flow-review place <id>                 # where rows of an earlier diff are now, as JSON on stdin
cli/flow-review branches                   # the branches a new review can be compared with
cli/flow-review repos                       # the repositories of the workspace, as JSON
cli/flow-review compare --base main         # how many files differ; --head <ref> for a range of commits
cli/flow-review requests                   # requests for new reviews that have none yet
cli/flow-review request                    # one step of a request, as JSON on stdin
cli/flow-review seen <id>                  # a page showed the review: it is no longer new
cli/flow-review finish <id> | reopen <id>   # done: out of the list, with the code it has; and back. list --finished lists them too
```

`-h` holds the JSON format, and `show <id> --source` prints a review as `save` takes it. The store is `~/.local/share/flow-review`; set `FLOW_REVIEW_HOME` to a
temporary folder when trying things out. The command keeps its compiled Python in `~/.cache/flow-review` (or under
`XDG_CACHE_HOME`), never in the plugin's folder.

## Conventions

- No dashes in prose (em or en); use a comma, colon, parentheses or a new sentence.
- Tests use temporary folders and a stand-in host, never a real workspace.
- No test of `npm run test` starts a program: `tests/command/__init__.py` and `tests/testenv.ts` make that an error. The
  worker starts programs through `PROGRAMS` in `frontends/orca/src/run.ts` only, and the command starts git through
  `run_git` in `core/gitdiff.py` only, where tests put their stand-ins. What the stand-in for git does not know fails the
  test. A test that needs git itself goes in `tests/git/`.
- Only `store/storage.py` opens the database, and nothing but the launcher builds a path into the store
  (`tests/layers.test.ts`). A test that looks into the database, or breaks it, does so through `contents`,
  `rewrite` and `inside` in `tests/support/case.py`, or `contents`, `rewrite` and `inStore` in `tests/testreview.ts`.
- Every change to the store runs inside `storage.writing()`, reads included, and calls `storage.changed` with its kind:
  the reviews and requests, or the feedback. A read never writes, or every page would ask again.
- The worker reads the mark of the database file before the state it vouches for, never after (`look` in
  `frontends/orca/src/reviews.ts`).
- A page's `root` is the workspace: selection, tab, placeholder, targets and the agent's workspace. A review's `root` is its repository. A check that a review belongs to a page asks `reads.holds`, and the worker takes a repository path from a page only when it is one of `reads.repos` ("Repositories of a workspace" in `docs/store.md`). The stamp never searches, a page that asks for a `recent` list takes the last one read, and the list searches only when what was found is old or a review came or went.
- A command printed for an agent names the repository with `--repo`: the agent works in the workspace's folder.
- A page asks the worker through `orca.plugin.request`; request and answer types live in `frontends/orca/src/protocol.ts`. A request
  that fails shows its message in the page (`errorHtml`).
- Text from outside the plugin goes into markup through `esc`.
- An answer to a page stays under 1 MiB: a document that can grow goes in parts (`frontends/orca/src/reviews.ts`), and the parts of two
  versions never mix.
- Feedback is read on its own path (`review.feedback`): a change of it never reloads rows, scrolls or changes the
  selection. A page sends one change at a time, never the document.
- A box that can hold a text field is drawn through `frontends/orca/ui/cards.ts`, which keeps the element: a redraw never replaces a
  field being typed in. Keys pressed in a field only type (`inField` in `frontends/orca/ui/page.ts`).
- A page that knows only steps reads `reviewed`, and one that shows ranges reads `flow-review ranges`. A change of one step
  never marks another step in `reviewed` ("Marks" in `docs/store.md`).
- The plugin's pages read the ranges with the feedback, and work none out: `core/ranges.py` alone splits references into
  ranges. They mark a step, or a file, with one `range-mark` that holds all of its ranges, and use `mark` only for a step
  that goes by its own mark (`alone`). `withMark` in `frontends/orca/ui/ranges.ts` shows a change before it is stored and
  has to match `store/marks.py`: a test compares the two.
- A check of ranges always has its shape and `aria-checked` beside its color, and names its code (`checkHtml` in
  `frontends/orca/ui/view.ts`). Lines in no flow have none: the store marks ranges of steps only.
- A reply is shown with the version it answers: one whose `of` is not the present `updated` says so
  (`frontends/orca/ui/replies.ts`). The replies under a box with a field are set in its `patch`.
- A prompt pasted from an HTML page is a send whose `to.kind` is `page`: nothing asks for its agent (`fromPage` in
  `frontends/orca/ui/send.ts`).
- A comment's number means something only with its send. What is stored about a comment or a failed test names its id.
- A comment, ref or mark moves to another diff only through `placing.py`, and never on a guess: what is not proven is
  outdated and keeps its own diff (`docs/store.md`, "Finding the code again"). The pages place no comment by code.
- A comment's box is not a row of the diff: it lies over a gap of its measured height (`frontends/orca/ui/review.ts`), so it stays in
  the page while its file is shown.
- The diff draws only the rows in view (`frontends/orca/ui/diff.ts`). Anything that works on all rows of a file is computed once per
  file or flow, not per step or scroll.
- The worker holds the selection of each workspace root and numbers it; a page shows the highest number it has heard and
  never sends back what it was told (`frontends/orca/ui/follow.ts`). Pages repeat what they show with each `review.stamp`, so a worker
  that restarts learns it again.
- A selection can hold a line (`at`), which names its diff. A page goes to it only while its review has that diff
  (`lineIn` in `frontends/orca/ui/follow.ts`), and any other choice drops it.
- The Flows tab has two pictures of a flow, its steps and its classes (`Picture` in `frontends/orca/src/protocol.ts`).
  The switch between them changes the picture alone, each keeps its zoom and place, and only the one in front is drawn.
- The picture takes the height that the selected step leaves it. The step takes what it needs, up to 45%, until the
  reader drags the divider. From then on the step's height is kept for the workspace as the reader set it (`split` in
  `SidebarShows`), and `settle` in `frontends/orca/ui/divider.ts` shows as much of it as leaves both parts their least.
  The least heights are in `app.css`: the picture's, and that of the step's text over its bar.
- A resize keeps a picture's zoom and place, except for one that its button fitted, which is fitted again
  (`frontends/orca/ui/chart.ts`).
- The class graph is read when the classes are first shown, never with the review: a large change takes the command
  a second or more, and it runs outside any transaction of the store ("The class graph" in `docs/store.md`).
- The class diagram is the same for every step of a flow: a box lists all that any of its steps touches, and a step only
  changes what stands out. The view moves only for a box of the step that is out of sight.
- No line of the class diagram runs behind a box: one that passes a row of boxes has a place between them
  (`frontends/orca/ui/diagram.ts`). `tests/diagram.test.ts` holds it to that on the flows of a real review.
- A file has one mark in the class diagram, however many boxes it has: on its own box, or on a line that names the file
  (`markBoxes` in `frontends/orca/ui/classes.ts`).
- A post reaches every open page of the plugin, so each one carries its root and a page ignores the others' roots.
- Orca does not tell the worker the plugin's key. `pluginKey` in `frontends/orca/src/open.ts` reads it from the folder the copy runs
  from: `<publisher>.<id>` for an installed copy, `local.<id>` for a development one.
- A review's one id is `fr-<n>` (`docs/store.md`, "A review id"): `next_review_id` in `store/storage.py` takes the number
  inside the write that stores the review. Ids are no order: `fr-10` sorts before `fr-9` as text. Two stores have the
  same ids, so what outlives a store, such as the HTML page's browser storage, goes by the id and `created`.
- A page copies text with `copy` in `frontends/orca/ui/page.ts`, within a click or key press. Orca denies its frames
  every permission, `navigator.clipboard` included.
- A prompt for an agent is one line that names a command, never the reviewer's text: a shell or a terminal may read it.
  The text is stored with the send and printed as the preview showed it (`docs/store.md`, "Sends").
- The chart has no scroll of its own: `frontends/orca/ui/chart.ts` moves it with a transform. A redraw of the same flow keeps its
  zoom and position, and only a newly selected step, or Tab onto it, brings the step into view (`revealStep` in
  `frontends/orca/ui/sidebar.ts`).
- A review saved while another is on screen never takes its place, on either page. Nor does another one when the review on
  screen is finished or deleted: the tab keeps a finished one and says when one was deleted (`Listing.gone`), until the
  reader picks another.
- A finished review keeps its code: `refresh` refuses it, and the pages neither ask whether the code changed nor offer
  Refresh or Update (`isFinished` in `frontends/orca/ui/session.ts`). The store's column for it is named `archived`.
- Only the user deletes a review, in the sidebar and after the confirmation. The step the worker runs (`user-delete`,
  "Deleting" in `docs/store.md`) is in no help, error or guide, and is refused in an agent's session.
- A menu that each row of a list has is defined once, by the name before the colon of its buttons' `data-menu`
  (`row:<review id>`, `define` in `frontends/orca/ui/menu.ts`).
- Orca's tool is polled by the worker only while a chat holds a send or a request (`frontends/orca/src/watch.ts`), and by a page only
  for what is in view.
- A review has one update asked for at a time, and `save` takes its request only with `--update` and that review. What a
  page says needs work comes from `written`, the diff the agent last wrote the review for ("The review" in
  `docs/store.md`): a refresh never sets it.
- A chat's turn ends when `orca agent wait` says so for the request id `agent send` gave. Without an id, or when Orca
  cannot prove the turn, a chat counts as finished only after it was seen at work or its last reply changed, and then
  found done twice. A turn that failed or was cancelled is not announced.
- Nothing is typed into an agent that already runs in a terminal. A send goes to an open chat or starts a new agent, in
  the review's own workspace, and the target is looked up again as it goes.
- Only a send that Orca took counts as sent. One that may have arrived is recorded as that, and the next dialog warns.
- A chat's state is asked for while the tab is in view (`AGENT_MS` in `frontends/orca/ui/send.ts`): Orca posts changes of terminal agents
  only.
- `todo` and `save --update` list the same lines in no flow: `split` in `store/todo.py` alone tells the new and edited
  ones from the others.
- `guide --update`, and `guide --request` of an update, print only the sections in `UPDATING` (`guide/__init__.py`). They name no other
  section.
- What agents are told goes in the guide (`guide/`), which always fits the installed command. A
  change to the skill's own text (`skillText` in `frontends/orca/src/agents.ts`) raises `SKILL_VERSION`. After a change to either, ask
  a fresh agent for a flow review of a demo repository, with a temporary store.
- The HTML page needs `python3` 3.9 and `git` only, and makes no request to the network. It has its own look, in
  `viewer.html`. Every `<script>` tag in it carries `data-cfasync="false"`. What comes back from it is text from outside:
  a new field of the `flow-review-state` block is checked in `pasted.py` first, and goes into `docs/store.md`.
- No write in a workspace follows a symlink (`writePlaceholder` in `frontends/orca/src/worker.ts`).
- Before calling a UI change done, run `npm run preview`, look at the shots of every state it touches, fix each layout
  or contrast problem it prints, then delete `.preview/`.

## Built on Orca

Use what Orca offers before building our own: being part of Orca is the plugin's main advantage over a standalone page.
Before adding a feature, look for it in the host API (the typings in `.orca/types/`) and in the CLI (`orca --help`,
`orca plugin --help`). Build our own only when neither covers the need, and say what is missing in the pull request.
"Built on Orca" in `docs/first-version.md` lists what the first version takes from Orca (opening files in its editor,
the editor's font, live agent status, notifications) and the known gap: a plugin cannot embed Orca's diff view or add
comments to it, so the tab draws its own diff. A new capability goes into the manifest with the feature that needs it,
and into the grants table below.

## Visual style

The pages follow Orca's own interface. All styles are in `frontends/orca/ui/app.css`; `frontends/html/viewer.html` is
not a reference for looks.

**Colors** come from Orca's theme variables (`--orca-*`), with light and dark fallbacks (`--fb-*`). Orca sets the
`light` or `dark` class on `<html>`. Rules use these variables, never a literal theme color.

| Variables | Use |
|---|---|
| `--bg`, `--fg`, `--fg-2` | The page, text, muted text. |
| `--frame` | What stays around the page: headers, the file list, the line of the step, step headings between code, footers, dialogs. |
| `--fg-3` | Icons and marks only, never text. |
| `--placeholder` | Placeholders only. |
| `--field`, `--field-border` | The fill (the page's own) and border of text fields and search boxes. |
| `--card`, `--card-head`, `--card-border` | The fill of cards: requirements, tests, comments, the list of reviews, the selected step; the band under a card's title; a card's border and the lines between its rows. |
| `--border`, `--border-strong` | Hairlines and boxes; an outlined control. |
| `--outline` | The outline of a box in the class diagram, at 3:1. |
| `--hover`, `--active`, `--well` | Hover fill, pressed or selected fill, a segmented control's track. |
| `--menu`, `--menu-border`, `--float-shadow` | Menus. |
| `--float`, `--float-hover`, `--float-border` | A control that floats over content. |
| `--primary`, `--primary-fg`, `--success`, `--danger` | The main button, a confirming button (white text), errors. |
| `--st-pending`, `--st-progress`, `--st-review`, `--st-blocked`, `--st-done`, `--st-archived`, `--st-note` | Status colors. See "Color" below for what each says. |
| `--tone`, `--tint` | The color of one tag or notice; how much of a tone goes into a fill. |
| `--flow-1` to `--flow-8`, `--flow-none`, `--flow` | The flows' colors, given in order and reused after eight; lines in no flow; the color of the flow an element belongs to (class `flow-<n>`). |
| `--diff-add`, `--diff-del`, `--diff-*-fill`, `--diff-*-gutter` | Added and removed: marks and counts, a row's fill, its line numbers' fill. |
| `--step-tint` | How much of the flow's color goes over the fill of the selected step's rows. |
| `--code-keyword`, `--code-string`, `--code-comment`, `--code-variable`, `--code-number`, `--code-type`, `--code-function`, `--code-dim` | Syntax colors; the code outside the selected step. Each reaches 4.5:1 on every row fill and flow tint. |
| `--code-font`, `--code-size`, `--code-weight`, `--code-line`, `--code-ligatures`, `--code-features`, `--bar-line` | The code's font and row height, from the editor's settings; the height of a heading or fold between rows. |
| `--ring`, `--radius`, `--scrollbar`, `--font`, `--mono` | Focus ring, corner radius, scrollbar width, fonts. |

**Separation.** Parts are told apart by the layer they lie on, so a page needs few lines:

- The frame (`--frame`) is around the page (`--bg`), and cards (`--card`) lie on the page. A dialog is a piece of
  frame. The file's own line and the code are page.
- What is typed in, quoted or read as code goes back to `--bg`, inside a card or a dialog too. A selected tab and the
  selected file do the same on the frame, with a `--card-border` ring.
- A card that has a title and content has the title in a band (`--card-head`): a comment, an open requirement, an open
  test. Quoted code runs from edge to edge under the band.
- A part inside a card is set in 12px. An agent's reply is a tinted box with a 3px edge, so it never reads as the
  reviewer's own words.
- A button that opens a menu has a border. Text that is only read has none.
- A notice (`.sent`, `.setup`, the strip of changed code in the sidebar) is tinted, with a 3px edge and no border, so it
  never looks like a card or a row.
- Titles of sections are 600 and larger than the titles in their cards.

**Color** has a meaning, always beside a text, an icon or a shape that says the same. Anything else is gray:

| Color | Says | Where |
|---|---|---|
| Violet, `--st-review` | From an agent | Replies, the Replied tag, the New badge, the offer of the skill. |
| Green, `--st-done` | Done, or new in the code | New, Fixed, Covered, Passed, Finished. |
| Amber, `--st-progress` | Asks for a look, or is going on | Outdated, Question, Partial, changed code, an agent at work. |
| Red, `--st-blocked` | Failed or gone | Missing, Failed, Removed, an agent that waits for the user. |
| Blue, `--st-note` | A fact | Changed, Sent. |
| The flow's, `--flow` | Belongs to this flow | Its picker, the edge of the step and of the line of the step, its lines in the code. |

A tag, a badge or a state sets only `--tone`: one rule in `app.css` draws its fill, outline and text from it. A status
(`.status`) colors its icon and its name, and the edge of an open requirement or test.

**Type** is Geist, and Geist Mono (`--mono`) for code and paths, both from `frontends/orca/ui/fonts/`. The body is 13px/1.45. Titles:
14px/600 in the sidebar header and over the sections of the overview, 15px/600 in the tab header and dialogs, 13px/600
over the parts of the Comments view. Controls: 12px buttons and labels, 12.5px
tabs, fields and menu items. Secondary: 11px hints, menu headers and details; 10px to 10.5px keys and badges. Weights
are 400 text, 500 controls, 600 titles.

**Spacing** sits on a 4px grid (0, 2 for hairlines, or a multiple of 4), which `frontends/orca/ui/tests/spacing.test.ts` checks. The content
edge is 12px in the sidebar and 20px in the tab. Bordered boxes pad their content 8px, comments 12px; an icon and its label are 8px
apart, 4px in segmented controls and label counts. Controls are 28px high, 32px for fields and lone buttons, 24px for
small icon buttons.

**Corner radius** is `--radius` (6px) on controls, 4px on keys, small links and segmented options, 5px on menu items,
8px on menus, field boxes and error boxes, 12px on dialogs, and fully round on switches and badges.

**Focus ring:** `box-shadow: 0 0 0 2px var(--ring)` on `:focus-visible`. A text field draws none of its own: the box
around it (`.search`, `.field`) takes the ring.

**Controls** to reuse: `.head`, `.head-title`, `.picker`; `.btn` (`primary`, `success`, `ghost`, `outline`),
`.link-btn`, `.icon-btn` (`sm`); `.search`, `.label`, `.field` with `.input`, `.hint` with `kbd`; `.tabs`, `.tab`;
`.toggle`, `.switch`; `.menu-seg` (a segmented control); `.tick` (a check that marks code as reviewed: none, part or all); `.folds` with `foldHtml` (a card of lines that fold open); `.bar-done` (a progress bar, with its numbers beside it); `.float` (icon buttons over content); `.divider` (a line that is dragged to share the height over and under it); `.target` (a field that opens a menu), `.send-text` (a text to be sent), `.agent-state`, `.sent`
(a notice or receipt); the menu (`frontends/orca/ui/menu.ts`), which can be as wide as its button, for texts that wrap (`wide`); `.dialog`; `.setup` (a card that offers something), `.foot`; `.empty`,
`.error`, `.sk`, `.spinner`. Hover fills with `--hover`; a pressed state fills with `--active`. Disabled
controls fade and stay legible.

**Icons** are line icons on a 16px grid, stroke 1.4, in the current text color (`ICON` in `frontends/orca/ui/view.ts`). No emoji.

A row centers its icon and its label with `align-items: center`. Nothing nudges an icon. The letters are what a line box
holds off its middle: Chromium rounds the space over them down, so the rest lies under them. One rule of `app.css` cuts
a label's box to its capitals (`text-box`) and gives it the same space over and under them, with no change of its
height. A label beside an icon has an element of its own, since loose text in a flex row cannot be cut, and its selector
is in that rule. An icon beside a text that can wrap is as high as a line (`1lh`) and starts with the first one. The
exceptions are `OFF_CENTER` in `frontends/orca/scripts/preview/layout.ts`, each with its reason.

**Contrast** meets WCAG 2.2 AA in both themes: 4.5:1 for text (3:1 at 24px, or 18.66px bold), 3:1 for icons that carry
meaning, marks that show a state and focus rings. Placeholders stay lighter than typed text, at 3:1 or more on
`--field`. A field's border takes `--field-border`, which may stay under 3:1, since a label, placeholder, icon or button
identifies the field. Disabled controls are exempt.

## Checks on GitHub

CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `main` and version tags, against Orca's desktop
package. It has two jobs, and a branch ruleset can require them by name, so the names stay:

| Job | What it runs |
|---|---|
| `check` | `npm run check`, `npm run test:git` and `orca plugin validate .`, on a current Python. |
| `test-oldest-python` | `npm run test` and `npm run test:git` on Python 3.9, the lowest version the command supports. |

The command's tests run on the `python3` that comes first on PATH. `.github/actions/setup-orca/action.yml` pins Orca's
version with the SHA-256 of its package, and `ci.yml` the versions of ruff and shellcheck: Dependabot does not update
those. It does update the npm packages and the actions, each week.

CodeQL (`codeql.yml`) scans the workflows, the TypeScript and JavaScript, and the Python on pull requests, on pushes to
`main` and each week.

The review (`review.yml`) runs Claude Code's GitHub Action with Opus on each pull request that is not a draft, a release
PR, a Dependabot PR or from a fork, again on every push. It posts each finding as an inline comment and closes with a
top-level comment that names the head commit it reviewed. Its prompt lists what is risky in this repository: a change to
those rules here or in `docs/store.md` goes there too. It needs the `CLAUDE_CODE_OAUTH_TOKEN` secret, made with
`claude setup-token`; without it, or once the token expires, the review fails.

## Releases

release-please (`.github/workflows/release.yml`) keeps a release PR open on `main` with the next version in
`orca-plugin.json` and the `CHANGELOG.md` entries since the last release. Merging it tags `vX.Y.Z` and publishes the
GitHub release. The version is never edited by hand. It comes from the commit subjects on `main`: before 1.0.0, `feat:`
raises the minor version, `fix:` the patch, and a breaking change (`feat!:`) the minor. A subject without a type is in
neither the version nor the changelog.

The workflow needs the `RELEASE_PLEASE_TOKEN` secret: a fine-grained token for this repository only, with read and write
access to Contents and Pull requests. Without it, or once the token expires, the workflow fails.

## Loading the plugin in Orca

Orca loads the plugin from a second clone of the repository, `flow-review-live` beside the main checkout. Orca restarts a
development plugin's worker when a file changes in the folder it loads, and the launcher that agents run points at that
folder's `cli/flow-review`. Edits stay in the main checkout and its worktrees, where they leave the running plugin and
the agents' command alone. Never load a worktree. Below, `<live>` is the live clone's path and `<main>` the main
checkout's.

```sh
orca plugin dev load <live>                # once; prints the --approve command with its fingerprint
git -C <live> fetch <main> <branch> && git -C <live> switch --detach FETCH_HEAD   # run a branch's commits
orca plugin dev reload <live>              # after that
orca plugin dev reload <live> --approve    # when the manifest asks for new access
orca plugin logs local.flow-review
```

The live clone runs commits only: commit a change before trying it in Orca.

A finished change goes there before it merges, so the user can test it: once its pull request is open, run the branch in
the live clone, reload, and tell the user that it is live and what to look at. When the clone holds commits that are not
in GitHub's `main`, another change is being tried: ask the user before replacing it. Once the change has merged, or the
user has turned it down, move the clone back to GitHub's `main` and reload. The clone's own `main` branch is never used,
since nothing updates it.

```sh
git -C <live> fetch https://github.com/lucas-caribe/flow-review main   # GitHub's main, as FETCH_HEAD
git -C <live> log --oneline FETCH_HEAD..HEAD                           # commits being tried: none when it prints nothing
git -C <live> switch --detach FETCH_HEAD                               # back to main
```

A squashed change stays in that list after its merge, so look at whether its pull request has merged. A branch that raises
the store's format (`LAYOUT` in `store/storage.py`) never goes there: `main` could not read the store afterwards.

Orca asks the user to approve the access first (fingerprints look like `ap1-...`). The manifest holds these grants:

| Grant | Used for |
|---|---|
| `trusted-worker` | The worker runs in Node with the user's access: it writes the tab's placeholder in the focused workspace, and the command's launcher in the review store (`~/.local/share/flow-review/bin`). The command keeps its compiled Python, and nothing of a review, in `~/.cache/flow-review`. It writes the skill for agents in the user's skills folders once they turn it on. It reads the store through the command, looks at the database file for changes, and runs Orca's command-line tool to open a file at a line, to show the sidebar panel, to list the chats and installed agents, and to hand a prompt to a chat or a new one. |
| `workspace:read` | `workspace.readContext` and `workspace.list`: the focused workspace and its folder. |
| `workspace:write` | `editor.open`: opening the review tab on the placeholder. `terminal.focus`: showing the terminal of the agent the comments went to. |
| `agent:launch` | `agent.launch`: starting a new agent in a terminal with the prompt. |
| `agent:read` | `agents.list`, and the event `agent.status.changed`: the state of the terminal agent the comments went to. |
| `storage:own` | The plugin's own storage: whether the user turned the skill for agents on or off, the agent and the surface (chat or terminal) picked last for a send, and the sends and requests the worker follows. |
| `notifications:show` | `notifications.show`: a review is ready, an update that was asked for is saved, and an agent finished the comments it was sent. |

The tab opens on `.flow-review/Flow Review` in the focused workspace's folder, a self-ignoring placeholder that names
the workspace root. A workspace on another host is refused.
