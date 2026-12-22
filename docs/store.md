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

## Layout

```
<store>/
  .lock                            the lock every command takes
  bin/flow-review                  the launcher, written by the plugin's worker when it starts
  reviews/<review id>/
    review.json                    what the agent wrote, and what it was written against
    feedback.json                  what the reviewer added
    diffs/<diff id>/
      index.json                   the changed files, without their code
      files/00001.json             the rows of one file
```

A review id is the UTC date and six hex digits (`20260131-3fa9c1`). Names that start with `.new-` or `.tmp-` are unfinished writes: skip them. Every object file has `"format": 1`; refuse a higher number. Times are UTC, as `2026-01-31T09:30:00.000Z`.

### review.json

The agent's fields as above, with the defaults filled in (`kind`, `change`, `side`, and empty lists for `built`, `requirements`, `flows`, `refs`, `edges`, `tests`, `covers`, `steps`; `overview` is always there). Other optional fields are absent when unset. And:

| Field | Holds |
| --- | --- |
| `format`, `id`, `created`, `updated` | `updated` is the time of the last save. |
| `root` | The working tree's top folder, symlinks resolved. |
| `branch` | The branch, or null on a detached HEAD. |
| `base` | `ref`: the base as asked (`HEAD` is the uncommitted changes). `commit`: the commit the diff starts from, which is where HEAD left `ref`; null in a repository with no commits. |
| `head` | The HEAD commit at the save, or null. |
| `diff` | The id of the diff the review is about. |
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
  "reviewed": { "checkout": { "charge": { "diff": "22fcad7ebcf32e62", "at": "2026-01-31T09:30:00.000Z" } } }
}
```

- **comments:** `file`, `side`, `lines`, `code` and `text` are required. `code` is the selected rows. `side` is `new` when any of them has a new line, and `lines` is the first and last line on that side. `context` names the flow and step, and is optional.
- **tests:** by test id. `result` is `pass`, `fail`, or null when cleared with its note kept. `title` is the test's, so a result still reads after an update drops the test.
- **reviewed:** by flow id, then step id. A step that is not marked is absent.
- **diff:** on every entry, the diff it was made on. An entry is current when it equals the `diff` in `review.json`.

A save creates this file empty and an update never writes it, so entries can name flows, steps, tests and lines the review does not have any more. `flow-review answer` is what writes it afterwards.

## Reading

Use the command when it answers the question:

| Command | Answers |
| --- | --- |
| `flow-review list --repo <folder> --json` | A workspace's reviews, last updated first: `id`, `title`, `root`, `branch`, `base`, `head`, `created`, `updated`, `diff`, `changed`, `inFlows`, and the numbers `comments` and `failedTests`. `--all` for every workspace. |
| `flow-review show <id> --source` | The agent's fields alone, as `save` takes them, to edit and save with `--update`. |
| `flow-review show <id> --json` | `review.json`, with `folder` (the review's folder), `files` (from `index.json`) and `feedback`. |
| `flow-review feedback <id> --json` | `overall`, `comments` in file order with `current`, and `failedTests` with the test's fields, `note`, `inReview` and `current`. Without `--json`, the prompt an agent works through. |

Read a file's rows directly, from `<folder>/diffs/<diff>/<rows>`. Rows of a stored diff never change, so they can be cached by diff id. When the file is gone, an update has replaced the diff: run `show` again.

## Writing

Only the command writes in `reviews/`.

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

A comment or a mark names the diff the reader saw, which need not be the review's current one: it is accepted while that diff is stored.

### How files are written

A write:

1. Takes an exclusive `flock` on `<store>/.lock` (readers take a shared one) and gives up after 30 seconds.
2. Writes each file beside its final name, flushes it to disk and renames it into place.
3. For a new review, builds the whole folder as `.new-<id>` and renames it. For an update, puts the new diff in place first, then replaces `review.json`, which names it. A reader sees the review before or after, never between, and an interrupted write leaves the previous one.

After an update, the diffs that neither `review.json` nor any entry of `feedback.json` names are removed.
