# Flow Review: working on the plugin's code

An Orca plugin (id `flow-review`) for reviewing a change by the runtime flows it touches. A review shows on two pages
that share one selection: the sidebar panel has the overview, the flows, the selected step and the manual tests; the
review tab has the files, the diff and the reviewer's comments. Reviews are kept in a store outside the repositories,
written by the `flow-review` command. Orca transpiles the TypeScript when it loads, so there is no build step.

`frontends/html/` writes the same reviews as a standalone HTML page, for use without Orca or Node.

## How it fits together

- **The command** (`cli/flow-review`) does every read and write of a review in the store, a SQLite database. Agents
  run it to write, update and answer reviews, through the launcher in the store.
- **The worker** runs that command for the pages, and Orca's command-line tool for what the host API does not do.
- **The pages** are sandboxed: they ask the worker with `orca.plugin.request` and hear its posts. The worker numbers each
  choice, so the sidebar and the tab show the same review, flow and step.
- A page's `root` is the workspace. A review's `root` is its repository, and a workspace can hold several.
- A review keeps its own copy of the diff. When the code changes, Refresh loads the present code and finds each comment,
  reference and mark in it, and an update by an agent brings the flows and texts along.

## Read before you change

These pages hold rules that the tests, the linters and the types do not all catch. Find each row that your change
touches, and read what it names before you edit.

| Before a change to | Read |
|---|---|
| `core/`, `store/`, `cli/`, the review's JSON, or what reads the store | `docs/store.md`, and "The command and the store" in `docs/internals.md` |
| `guide/`, or the skill in `frontends/orca/src/agents.ts` | "What agents are told" in `docs/internals.md` |
| `frontends/html/`, `SKILL.md` | "The HTML page" in `docs/internals.md`, "The HTML page" and "Rounds" in `docs/store.md` |
| `frontends/orca/src/`, or a request, answer or post between a page and the worker | "The worker" in `docs/internals.md` |
| Anything in `frontends/orca/ui/`: selection, reading, redraws, menus, text fields | "What the pages share" in `docs/internals.md` |
| Comments, reviewed marks, ranges or replies, in the store or on a page | "Comments, marks and replies" in `docs/internals.md` |
| Sending, requests, targets, agent states or notifications (`send.ts`, `deliver.ts`, `watch.ts`, `target.ts` and the like) | "Sends and requests" in `docs/internals.md` |
| Finishing or deleting a review | "Finished and deleted reviews" in `docs/internals.md` |
| The chart, the class diagram or the divider | "The pictures of a flow" in `docs/internals.md` |
| The diff in the tab | "The code in the tab" in `docs/internals.md` |
| How a page looks: the stylesheets, markup, icons | `docs/visual-style.md` |
| Any state of a page, the preview, or what `images/` shows | `frontends/orca/scripts/preview/README.md` |
| A test, or what the command answers | `tests/README.md` |
| What the plugin asks Orca for (`capabilities` in `orca-plugin.json`) | "Access" in `docs/internals.md` |

`docs/first-version.md` is the spec of the first version: read it before you change what a feature does.

## Layout

| Path | What it holds |
|---|---|
| `orca-plugin.json` | The manifest: the sidebar panel, the custom editor for files named `Flow Review`, the capabilities. |
| `core/` | What a review is, whatever keeps or shows it. It imports nothing of the other folders and names no frontend. |
| `store/` | What is kept, and each change to it. It imports `core`. |
| `guide/` | The guide agents follow, printed by `flow-review guide`. |
| `cli/` | The `flow-review` command over those. |
| `frontends/html/` | The standalone HTML page. It imports `core` and `store`. |
| `frontends/orca/src/` | The plugin's worker, which runs in Node with the user's access. `protocol.ts` has the types it shares with the pages. |
| `frontends/orca/ui/` | The sandboxed pages: the sidebar and the tab, with their styles and fonts. |
| `frontends/orca/scripts/` | The page preview, and the generator of `images/`. |
| `frontends/orca/icons/` | The tab icon. The panel icon is an SVG path in the manifest. |
| `images/` | The pictures of the README and of the plugin's page in Orca. |
| `tests/` | The tests of the command and of the HTML page, and what all tests share. The plugin's own are in `tests/` folders beside the code they test. |
| `README.md`, `docs/orca-plugin.md`, `docs/cli.md`, `docs/html-page.md` | For users: the README is a short front page of the Orca plugin, and the details are in the others. |
| `SKILL.md`, `example/` | The `flow-review` Claude Code skill, which leads agents to the HTML page, and its demo. The plugin does not load it. |
| `.github/` | The workflows, `actions/setup-orca/` (the pinned Orca the checks run on) and Dependabot's settings. |
| `.orca/`, `node_modules/` | Generated (`orca plugin types .`, `npm install`) and ignored. Dev tools only: the plugin needs neither at runtime. |

All Python runs on 3.9 or later with the standard library only. `tests/layers.test.ts` checks who imports whom.

## Commands

Use the Orca CLI shim, `~/.config/orca/linux-orca-cli-shim/orca`. `/usr/bin/orca` is the GNOME screen reader.
`npm run test` and `npm run check` use the shim (`ORCA_CLI` overrides its path).

```sh
npm install              # dev tools and the pre-commit hook (husky, lint-staged)
orca plugin types .      # .orca/, which the type check needs
npm run check            # lint, format check, types, shellcheck and both test suites
npm run test             # the tests: test:command (Python) and test:plugin (TypeScript); neither starts a program
npm run test:git         # the tests over git itself, which `npm run check` leaves to GitHub
npm run fixtures         # writes tests/fixtures anew, with git and the command running
npm run format           # Prettier and ruff format, in place
npm run lint:fix         # ESLint and ruff, with fixes
npm run preview [name]   # every page state, as PNGs in .preview/ (gitignored), with its layout and contrast problems
npm run store-images [name]  # draws images/ again
npm run theme:drift [-- path]  # whether theme.css is the same as Agent Kanban's copy ("The theme" in docs/visual-style.md)
orca plugin validate . && orca plugin check .
```

`npm run check` needs `ruff` and `shellcheck` on PATH. The formatters and linters leave Markdown, `docs/`, `example/`
and `frontends/html/viewer.html` alone.

`cli/flow-review -h` lists every command, and `-h` after one explains its options. `docs/cli.md` has them by task. The
store is `~/.local/share/flow-review`: set `FLOW_REVIEW_HOME` to a temporary folder when trying things out.

## Rules for every change

- No dashes in prose (em or en); use a comma, colon, parentheses or a new sentence.
- Tests use temporary folders and a stand-in host, never a real workspace.
- `docs/store.md` is the contract between the command, the worker, the pages and the skill: a change to the review's
  JSON or the store goes there too.
- User pages stay for users. A rule for contributors goes on the page of its part, and here only when every change needs
  it or breaking it does damage.
- Use what Orca offers before building our own: being part of Orca is the plugin's main advantage over a standalone
  page. Look for a feature in the host API (the typings in `.orca/types/`) and in the CLI (`orca --help`,
  `orca plugin --help`). Build our own only when neither covers the need, and say what is missing in the pull request.
  "Built on Orca" in `docs/first-version.md` lists what the plugin takes from Orca, and the known gap: a plugin cannot
  embed Orca's diff view, so the tab draws its own.
- Text, icons and marks meet WCAG 2.2 AA contrast in both themes ("Contrast" in `docs/visual-style.md`).
- Before calling a UI change done, run `npm run preview`, look at the shots of every state it touches, fix each layout
  or contrast problem it prints, then delete `.preview/`. Draw the images that show it again (`npm run store-images`).

### Rules that protect the user

Breaking one of these loses a review, opens a hole or misleads an agent:

- Every change to the store runs inside `storage.writing()`, with the reads it rests on, and calls `storage.changed`
  with its kind. A read never writes, or every page would ask again.
- A page sends one change of the feedback at a time, never the document.
- A comment, reference or mark moves to another diff only through `core/placing.py`, never on a guess: what is not proven
  is outdated and keeps its own diff.
- Only the user deletes a review, in the sidebar and after the confirmation. No help, error or guide names the step that
  does it, and an agent's session is refused.
- A redraw never replaces a field being typed in: a box that can hold one is drawn through `frontends/orca/ui/cards.ts`.
- A finished review keeps the code it was finished with, until it is reopened or updated.
- Text from outside the plugin goes into markup through `esc`. What comes back from an HTML page is text from outside:
  `frontends/html/pasted.py` checks each field first.
- No write in a workspace follows a symlink (`writePlaceholder` in `frontends/orca/src/worker.ts`).
- A review or a repository that a page names is checked against the workspace: `reads.holds` and `reads.repos`.
- A prompt for an agent is one line that names a command, never a text of the review: a shell or a terminal may read it.
  Only the words the user adds in the dialog go after it, flattened to the same line.
- Nothing is typed into an agent that already runs in a terminal.
- Only a send that Orca took counts as sent. One that may have arrived is recorded as that.

## Checks on GitHub

CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `main` and version tags, against Orca's desktop
package. A branch ruleset can require its jobs by name, so the names stay:

| Job | What it runs |
|---|---|
| `check` | `npm run check`, `npm run test:git` and `orca plugin validate .`, on a current Python. |
| `test-oldest-python` | `npm run test` and `npm run test:git` on Python 3.9, the lowest version the command supports. |
| `windows-oldest-python`, `windows-current-python` | The Python tests, `tests/command` and `tests/git`, on Windows, with Python 3.9 and with a current one. They need no Orca and no Node. |
| `windows-plugin` | The TypeScript tests, `orca plugin test .`, on Windows. |

The command's tests run on the `python3` that comes first on PATH. `.github/actions/setup-orca/action.yml` pins Orca's
version with the SHA-256 of its Linux package and of its Windows installer, and `ci.yml` the versions of ruff and
shellcheck: Dependabot does not update those. It does update the npm packages and the actions, each week.

CodeQL (`codeql.yml`) scans the workflows, the TypeScript and JavaScript, and the Python on pull requests, on pushes to
`main` and each week.

The review (`review.yml`) runs Claude Code's GitHub Action with Opus on each pull request that is not a draft, a release
PR, a Dependabot PR or from a fork, again on every push. It posts each finding as an inline comment and closes with a
top-level comment that names the head commit it reviewed. Its prompt lists what is risky in this repository: a change to
those rules, here, in `docs/internals.md` or in `docs/store.md`, goes there too. It needs the `CLAUDE_CODE_OAUTH_TOKEN`
secret, made with `claude setup-token`; without it, or once the token expires, the review fails.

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

Orca asks the user to approve the access first (fingerprints look like `ap1-...`). "Access" in `docs/internals.md` says
what each grant is for.
