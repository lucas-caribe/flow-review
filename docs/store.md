# The review store

Reviews live in one store outside the repositories. The `flow-review` command (`cli/flow-review`) writes it; agents, the plugin's worker and the review tab read it. This page is the contract between them.

The store is `~/.local/share/flow-review`, or the absolute path in `FLOW_REVIEW_HOME`. Folders have mode 0700 and files 0600 (the launcher is 0700).

## The review an agent writes

```json
{
  "title": "Checkout: retry soft declines once",
  "summary": "One line on the change.",
  "overview": {
    "source": "story SHOP-42",
    "built": ["What the change does for the product."],
    "requirements": [
      { "id": "AC1", "title": "Retry once", "status": "covered", "text": "What it asks.",
        "note": "A gap or caveat.", "example": "input -> result", "flows": ["checkout"] }
    ]
  },
  "flows": [
    {
      "id": "checkout", "name": "Declined card at checkout", "why": "What the path does and what changed.",
      "steps": [
        { "id": "charge", "label": "charge(): paid or declined?", "kind": "decision", "change": "changed",
          "note": "...", "check": "A question for the reviewer.", "example": "...",
          "refs": [{ "file": "app/charge.py", "lines": [10, 42], "side": "new" }] }
      ],
      "edges": [["charge", "soft"], ["soft", "retry", "yes"]]
    }
  ],
  "tests": [
    { "id": "t1", "title": "A soft decline retries", "covers": ["AC1"], "flow": "checkout",
      "setup": "Data to have first.", "steps": ["Do this."], "expect": "What to see.", "example": "..." }
  ]
}
```

| Object | Required | Rules |
| --- | --- | --- |
| review | `flows` | At least one flow. `title` defaults to the branch, or the folder's name. |
| flow | `id`, `name`, `steps` | At least one step. `emoji` is accepted and not stored. |
| step | `id`, `label` | `kind`: `entry`, `step` (default), `decision`, `data`, `config`, `output`, `test`. `change`: `new`, `changed` (default), `same`. |
| ref | `file`, `lines` | See [References](#references). |
| edge | from, to | Two step ids of the same flow, and an optional label. |
| requirement | `id`, `title`, `status` | `status`: `covered`, `partial`, `missing`, `later`. `flows` holds flow ids. |
| test | `id`, `title` | `flow` is a flow id, `covers` holds requirement ids. |

Flow, step and test ids are 1 to 64 letters, digits, dots, dashes or underscores, starting with a letter or digit. A requirement's id is any text. Ids are unique: flows, tests and requirements in the review, steps in their flow. An unknown field is refused.

### References

- `file` is the path from the repository's top folder, as `flow-review changes` prints it. For a renamed file it is the new path.
- `lines` is `[first, last]`, counted from 1, both included and both present in the file.
- `side` is `new` (default) or `old`. Old line numbers are those of the base.
- A file the change does not touch can be referenced. Its text is read from the base commit.
- Binary and empty files have no lines to reference.

A new-side reference `[a, b]` takes the rows whose new line is in `a..b`, and the deleted rows whose previous new line (0 at the start of the file) is in `a-1..b`. An old-side reference takes the rows whose old line is in `a..b`.

In a stored review a reference can be outdated: it has a `diff`, the id of the stored diff its `file` and `lines` are of, and takes no row of the present one. The command writes that field; `save` accepts and ignores it, and reads `file` and `lines` as places in the present code.

## Layout

```
<store>/
  .lock                            the lock every command takes
  bin/flow-review                  the launcher, written by the plugin's worker when it starts
  requests/<request id>.json       a request for a new review (see Requests)
  reviews/<review id>/
    review.json                    what the agent wrote, and what it was written against
    feedback.json                  what the reviewer added
    unseen                         empty; there until a page has shown the review
    archived                       empty; there while the review is archived
    sends/<send id>.md             the text of one send to an agent
    diffs/<diff id>/
      index.json                   the changed files, without their code
      files/00001.json             the rows of one file
```

A review id is the UTC date and six hex digits (`20260131-3fa9c1`). Names that start with `.new-` or `.tmp-` are unfinished writes: skip them. Every object file has `"format": 1`; refuse a higher number. Times are UTC, as `2026-01-31T09:30:00.000Z`.

### review.json

The agent's fields as above, with the defaults filled in (`kind`, `change`, `side`, and empty lists for `built`, `requirements`, `flows`, `refs`, `edges`, `tests`, `covers`, `steps`; `overview` is always there). Other optional fields are absent when unset. And:

| Field | Holds |
| --- | --- |
| `format`, `id`, `created`, `updated` | `updated` is the time of the last save or refresh that changed the review. |
| `root` | The working tree's top folder, symlinks resolved. |
| `branch` | The branch, or null on a detached HEAD. |
| `base` | `ref`: the base as asked (`HEAD` is the uncommitted changes). `commit`: the commit the diff starts from, which is where HEAD left `ref`; null in a repository with no commits. |
| `head` | The HEAD commit when the diff was read, or null. In a review of a range of commits, the commit the range ends at. |
| `headRef` | For a range of commits only: its end as asked (`--head`). `branch` is the same text. The working tree is not read, and a refresh looks the ref up again. |
| `diff` | The id of the diff the review is about. |
| `previous` | The id of the diff before that one, absent until there was one. It stays in the store for the comments that pages still open on it send. |
| `session` | The Orca session `save` ran in. A chat: `{"kind": "chat", "chat": <its id>}`. An agent in a terminal: `{"kind": "terminal", "terminal": <its handle>}`, with `pane` and `worktree` when Orca gives them. Absent when it was saved outside Orca. An update outside Orca keeps the one there, and a refresh never changes it. The worker keeps it from the pages. |
| `coverage` | `changed`: the number of added and deleted lines. `inFlows`: how many of them a reference takes. `leftOut`: the others, as references. |

### diffs/&lt;diff id&gt;/index.json

`id`, and `files`, sorted by path. The id is a hash of the content: the same code gives the same id, and a stored diff never changes.

| Field of a file | Holds |
| --- | --- |
| `path`, `old` | The path; the former path when renamed, else null. Bytes that are not UTF-8 show as `\xNN`. |
| `status` | `added`, `deleted`, `modified`, `renamed`, or `unchanged` for a file only a reference names. |
| `oldMode`, `newMode` | Git's file modes, null on the side the file is not on. `120000` is a symlink, whose text is its target; `160000` is a submodule. |
| `binary` | Whether git treats it as binary. |
| `noFinalNewline` | The sides (`new`, `old`) whose last line has no newline. |
| `added`, `removed`, `rowCount` | Numbers of rows. |
| `rows` | The rows' file, relative to the diff's folder, or null when there are none: a binary or empty file, or one with no changed line that no reference names. |

### diffs/&lt;diff id&gt;/files/*.json

A list of rows, `[type, old line, new line, text]`:

```json
[[" ", 1, 1, "def charge():"], ["-", 2, null, "    pay()"], ["+", null, 2, "    pay(order)"]]
```

The type is `" "`, `"+"` or `"-"`, and the side a line is not on is null. The rows hold the whole file, unchanged lines included, at any length. The text has no newline and keeps a `\r`; bytes that are not UTF-8 become U+FFFD.

### feedback.json

```json
{
  "format": 1,
  "overall": "The overall comment.",
  "overallUpdated": "2026-01-31T09:30:00.000Z",
  "comments": [
    {
      "id": "c-5d1f", "diff": "22fcad7ebcf32e62",
      "file": "app/charge.py", "side": "new", "lines": [2, 2],
      "code": [["-", 2, null, "    pay()"], ["+", null, 2, "    pay(order)"]],
      "context": "Declined card at checkout › charge(): paid or declined?",
      "text": "Why the order?", "created": "2026-01-31T09:30:00.000Z", "updated": "2026-01-31T09:30:00.000Z"
    }
  ],
  "tests": {
    "t1": { "result": "fail", "note": "What happened.", "title": "A soft decline retries",
            "diff": "22fcad7ebcf32e62", "updated": "2026-01-31T09:30:00.000Z" }
  },
  "reviewed": { "checkout": { "charge": { "diff": "22fcad7ebcf32e62", "at": "2026-01-31T09:30:00.000Z" } } },
  "sends": [
    { "id": "s-1f0c9a2b7d3e4f50", "at": "2026-01-31T09:40:00.000Z", "outcome": "delivered",
      "to": { "kind": "chat", "chat": "5b0e", "label": "Retry soft declines" },
      "comments": { "c-5d1f": "2026-01-31T09:30:00.000Z" },
      "tests": { "t1": "2026-01-31T09:30:00.000Z" },
      "overall": "2026-01-31T09:30:00.000Z" }
  ]
}
```

- **comments:** `file`, `side`, `lines`, `code` and `text` are required. `code` is the selected rows. `side` is `new` when any of them has a new line, and `lines` is the first and last line on that side. `context` names the flow and step, and is optional. In a comment that was found in a later diff, `code` can skip a line deleted between its rows since.
- **tests:** by test id. `result` is `pass`, `fail`, or null when cleared with its note kept. `title` is the test's, so a result still reads after an update drops the test.
- **reviewed:** by flow id, then step id. A step that is not marked is absent.
- **overallUpdated:** when the overall note last changed. Empty while it never did.
- **sends:** what went to an agent, oldest first. See [Sends](#sends).
- **diff:** on every comment, test and mark, the diff it was made on. An entry is current when it equals the `diff` in `review.json`. A comment that is not current is outdated: its file, lines and code are those of its own diff. A mark that is not current was made on an earlier version of the step.

A save creates this file empty. `flow-review answer` writes the reviewer's changes to it, and `flow-review send` the sends; a refresh and an update write only the places of comments and the diffs of marks. Entries can name flows, steps and tests the review does not have any more.

## Finding the code again

`refresh` and `save --update` look for each comment, reference and reviewed step in the present code. So does `comment-add` when it names an earlier diff. The rule is the same for all: a place is taken only when the text proves it, and what is not found is outdated. It keeps its lines and its diff byte for byte, and every later refresh looks for it again.

**The file.** A file is followed by its path at the base, so the renames git reports are followed however often they happen. When the text at that path is less than half the same, a new file that is at least half the same is the later version, and two that are equally so are none. Deleted lines always belong to the file at the base. A file the change no longer touches is read at the base commit.

**The lines.** Added and unchanged lines are looked for in the new side, deleted ones among the lines that are still deleted. All of them have to be there, in order and with exactly the same text (`-` and `+` rows can change to unchanged ones and back). They are found when one of these holds:

1. The lines are in each version once and hold at least three different words that are not keywords.
2. Equal lines lead to them without a gap from a line that each version has once, or from the start or the end of the file. The lines above and below must not lead to two places, and the place must not belong as well to another copy in the earlier version.
3. The lines right above and right below both changed, and the closest unchanged lines around them are as far apart as before, with the text in the same position between them. Without that, they need a line with a word in it that each version has once.

One copy left is no proof: it can be another blank line or brace, or the same call in new code.

**A comment** is found when all its rows are, with no unchanged row that it does not have between them. It then takes the `file`, `side`, `lines`, `code` and `diff` of its new place.

**A reference** is found the same way and takes its new `file` and `lines`. Coverage counts the found ones. An update brings the agent's own references, so none is outdated after it.

**A mark** takes the new `diff` when every reference of its step was found and takes the same rows as before, in the review as it is now. Any other mark stays on its diff. **Test results** stay as they are.

## Sends

A send hands the reviewer's comments, failed tests and overall note to an agent. The prompt the agent gets holds none of them: it names the send, and the agent reads its text with `flow-review feedback <id> --send <send id>`.

The text is stored when the send starts, in `sends/<send id>.md`, and never changes. The command prints it byte for byte, so the agent reads what the preview showed, whatever was edited, removed or refreshed since. A send id is `s-` and 8 to 32 hex digits, made by the plugin's worker.

| Field of a send | Holds |
| --- | --- |
| `id`, `at` | The send's id, and when it started. |
| `outcome` | `sending`: on its way, or cut short. `delivered`: Orca took the prompt. `pending`: Orca hands it over as the new agent starts. `unconfirmed` and `unknown`: it may have arrived. |
| `to` | Who it went to: `kind` (`chat` or `terminal`), `chat` (a chat's session id), `terminal` or `handle` (a terminal's, as the host and as the command-line tool name it), `workspace`, `agent`, `label` (its name for the reader), and `started`: true for an agent the send started. |
| `comments`, `tests` | By id, the `updated` of each comment and failed test it holds. |
| `overall` | The `overallUpdated` of the note, when it holds the note. |

**What counts as sent.** An entry is sent when a send whose outcome is `delivered` or `pending` holds it with its present `updated`. An edit gives an entry another `updated`, so it is new again; a refresh that moves a comment does not. The command (`store/sends.py`) and the tab (`ui/send.ts`) both work it out from the sends: nothing on an entry says that it was sent.

**The two scopes.** `new` holds what is not sent, `all` everything there is. `flow-review send <id> --preview` prints both as `{"new": view, "all": view}`. A view has the `text`, the numbers `comments` and `tests`, whether it has the `note`, and a `key` made from the text and the versions in it. A view that holds nothing has an empty `key`.

**The two steps.** `flow-review send <id>` reads one JSON object from standard input:

| `do` | Fields | What it does |
| --- | --- | --- |
| `start` | `send`, `scope`, `key`, `to` | Stores the text and a record with the outcome `sending`. When `key` is not the present one of that scope, the feedback changed after the preview: it stores nothing and prints `changed`. |
| `finish` | `send`, `outcome`, `to`? | Records what became of it: `delivered`, `pending`, `unconfirmed` or `unknown`. `failed` means that nothing went, and removes the record and the text. |

The prompt goes out between the two, so an agent that reads at once finds the text.

## New reviews and requests

`save` creates `unseen` in the folder of a new review. `flow-review seen <id>`, which the plugin runs once a page has shown the review, removes it. A refresh does not bring it back, nor does an update, unless the review was archived. A review without the file is not new.

## Archiving

`flow-review archive <id>` creates `archived` in the review's folder, and `flow-review restore <id>` removes it. Nothing else changes: an archived review keeps its diff, comments, test results, marks and sends, and every command works on it. `list` leaves archived reviews out and says how many there are; with `--archived` it lists them too.

`save --update` on an archived review removes `archived` and creates `unseen`, so the review is back in the list as a new one. A refresh leaves it in the archive.

## Deleting

Only the user deletes a review, in the sidebar and after a confirmation. The worker then runs `flow-review user-delete <id>`. The command's help, its errors and the guide do not name that step, and it is refused in an agent's session. Under the exclusive lock it:

1. Checks the id, and refuses when `reviews` or the review's folder is a symlink.
2. Renames the folder to `.new-<id>-<six hex digits>`, so the review is gone at once.
3. Removes that folder. A symlink in it is removed, never followed.

A deletion cut short after the rename leaves that folder, which readers skip. The next write that adds or deletes a review removes it.

Files outside the review's folder stay as they are, the text of its requests included.

## Repositories of a workspace

A workspace can hold several repositories: the one its folder is in, when there is one, then those in its folders, two levels deep, links to folders included. Each is listed once, by its real path. Hidden folders and `node_modules` are skipped, a repository found below the top one is not searched, and a broken link or a folder that cannot be read is left out. The search stops at 50 repositories, 3000 folders or 2 seconds.

A review's `root` is its repository. It belongs to a workspace when that is one of the workspace's repositories, whoever asked for it. The plugin keeps what it found for 30 seconds, and searches again sooner when a review is added or removed, and each time the New review dialog opens.

## Requests

A request is what Flow Review sends an agent to get a new review. Its prompt is one line that names the request, and `flow-review guide --request <id>` prints what to compare, with the `changes` and `save` commands to run, ahead of the guide.

| Field | Holds |
| --- | --- |
| `format`, `id` | The id is `r-` and 16 hex digits. |
| `root` | The working tree's top folder, symlinks resolved. |
| `base` | `HEAD` for the uncommitted changes, else a branch. |
| `at` | When it started. |
| `to` | Who it went to, with the fields of a send's `to`. |
| `ended` | True once the agent finished its turn and no review was saved. |
| `review` | The id of the review saved with it. |

`flow-review request` reads one step as JSON from standard input. Every step has `do` and `id`.

| `do` | Fields | What it does |
| --- | --- | --- |
| `start` | `root`, `base`, `to` | Stores the request before its prompt goes. |
| `finish` | `to`, or `failed` | Records who took it. With `failed` nothing went, and the request is removed. |
| `end` | none | Sets `ended`. |
| `dismiss` | none | Removes the request. |

The plugin stores the repository picked in the dialog as the request's `root`. The agent works in the workspace's folder, so what `guide --request` prints names that repository by path.

`save --request <id>` sets `review` on a request of the same `root` that has none. With an id that is unknown, used or of another workspace, the review is saved all the same and the command prints a warning. A request is removed when it is dismissed or fails, and any request older than 7 days is removed when another one starts.

## Reading

Use the command when it answers the question:

| Command | Answers |
| --- | --- |
| `flow-review repos --repo <folder>` | As JSON, the repositories of a workspace, its own first: `path` (the real folder), `at` (as reached from the workspace), `name` (the folder's name for its own, else the path from the workspace) and `own`. |
| `flow-review list --repo <folder> --json` | The reviews of a workspace's repositories, last updated first: `id`, `title`, `root`, `branch`, `base`, `head`, `created`, `updated`, `diff`, `changed`, `inFlows`, the numbers `comments` and `failedTests`, `new`, `archived` (true, absent when it is not), and `send` (`id`, `at`, `to` of the last send, absent without one). `--all` for every workspace, `--archived` for the archived ones too. `--root <repository>`, repeated, names the repositories without a search. |
| `flow-review requests --repo <folder> --json` | The requests of a workspace's repositories that have no review, newest first. Takes `--root` as `list` does. |
| `flow-review branches --repo <folder>` | As JSON: `current` (null on a detached HEAD), `default` (what `origin/HEAD` names, else `main` or `master`) and `branches`, the default first, then by last commit: the local ones, and each remote one unless the local branch of its name is at the same commit, 500 at most. For the default, `origin/<name>` is picked over the local branch when that one is behind it, has diverged from it or does not exist. |
| `flow-review compare --repo <folder> --base <base>` | As JSON: `files`, how many files a review against that base would hold. |
| `flow-review show <id> --source` | The agent's fields alone, as `save` takes them, to edit and save with `--update`. |
| `flow-review show <id> --json` | `review.json`, with `folder` (the review's folder), `files` (from `index.json`) and `feedback`. |
| `flow-review refresh <id> --check` | Whether a refresh would load other code: `changed` or `same`. |
| `flow-review place <id>` | Where rows of a stored diff are in the review's: `{diff, file, rows}` on standard input, the same with `code` as the answer, or null. |
| `flow-review feedback <id> --json` | `overall`, `comments` in file order with `current`, and `failedTests` with the test's fields, `note`, `inReview` and `current`. Without `--json`, the prompt an agent works through. |
| `flow-review feedback <id> --send <send id>` | The text of one send, as its preview showed it. |
| `flow-review send <id> --preview` | What a send would hold now, for both scopes. See [Sends](#sends). |

Read a file's rows directly, from `<folder>/diffs/<diff>/<rows>`. Rows of a stored diff never change, so they can be cached by diff id. When the file is gone, a refresh or an update has replaced the diff: run `show` again.

## Writing

Only the command writes in `reviews/`.

### The present code

`flow-review refresh <id>` stores the change as it is now, places what the review holds in it, and says whether anything changed. The commit it compares with is `base.commit` while `base.ref` is `HEAD`, also after the changes were committed; for another `ref` the merge base is worked out again. `save --update` without `--base` picks the commit the same way. A commit or repository that is gone is refused: exit 1, nothing changed.

Git is read before the store is locked. When the review changed meanwhile, the work starts over.

### One change to the feedback

`flow-review answer <id>` reads one JSON object from standard input and applies it to `feedback.json` under the exclusive lock. Each change touches its own entry, so pages and agents writing at once keep each other's. The whole document is never sent back.

| `do` | Fields | What it does |
| --- | --- | --- |
| `comment-add` | `id`, `diff`, `file`, `rows`, `flow`?, `step`?, `text` | Adds a comment on rows `[first, last]` (from 0) of the file in that diff. `code`, `side` and `lines` are read from the stored rows; `context` is the names of the flow and step. An `id` that is there already takes the text, so a request sent twice adds one comment. |
| `comment-edit` | `id`, `text` | Replaces a comment's text. |
| `comment-remove` | `id` | Removes a comment. |
| `overall` | `text` | Sets the overall note. A blank text empties it. |
| `test` | `test`, `diff`?, `result`?, `note`? | Sets a test's `result` (`pass`, `fail` or null), its `note`, or both; what is not given stays. `diff` goes with a `result` and with a test's first entry. An entry with no result and no note is removed. A test the review no longer has takes a `note` only. |
| `test-remove` | `test` | Removes a test's entry. |
| `mark` | `flow`, `step`, `diff` | Marks a step as reviewed on that diff. |
| `unmark` | `flow`, `step` | Removes a step's mark. |

The `id` of a comment is 1 to 64 letters, digits, dots, dashes or underscores, made by whoever adds it. A text has at most 100,000 characters; a comment's needs one that is not blank. An unknown field, a flow, step, test, file, row or diff the review does not have, and an edit or removal of a comment that is gone are refused: exit 1, the reason on stderr, nothing changed. It prints `saved`, or `nothing to change`.

A comment or a mark names the diff the reader saw, which need not be the review's current one: it is accepted while that diff is stored. The comment is placed in the current diff as it is added, or stays on its own as outdated.

### How files are written

A write:

1. Takes an exclusive `flock` on `<store>/.lock` (readers take a shared one) and gives up after 30 seconds.
2. Writes each file beside its final name, flushes it to disk and renames it into place.
3. For a new review, builds the whole folder as `.new-<id>` and renames it. For an update or a refresh, puts the new diff in place first, then replaces `feedback.json`, then `review.json`, which names the diff. Each file is whole at any moment, and a reader that takes the lock never sees them between. A write cut short leaves the review on its former diff, with the comments placed in either one, and the next refresh finishes it.

After an update or a refresh, the diffs that nothing names are removed: neither `diff`, `previous` or a reference in `review.json`, nor an entry of `feedback.json`.
