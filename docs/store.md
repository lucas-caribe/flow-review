# The review store

Reviews live in one store outside the repositories. The `flow-review` command (`cli/flow-review`) reads and writes it; agents, the plugin's worker and the review tab go through the command. The standalone HTML page is written from it and read back by the same command. This page is the contract between them.

The store is `~/.local/share/flow-review`, or the absolute path in `FLOW_REVIEW_HOME`. Its folder has mode 0700 and its files 0600, the database's journal included (the launcher is 0700). Windows has no such modes: there the store is as private as the folder it is in, and the default one is in the user's profile, which other users cannot open.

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
| flow | `id`, `name`, `steps` | At least one step. `emoji` is a text of at most 16 characters, shown by the HTML page only. |
| step | `id`, `label` | `kind`: `entry`, `step` (default), `decision`, `data`, `config`, `output`, `test`. `change`: `new`, `changed` (default), `same`. |
| ref | `file`, `lines` | See [References](#references). |
| edge | from, to | Two step ids of the same flow, and an optional label. |
| requirement | `id`, `title`, `status` | `status`: `covered`, `partial`, `missing`, `later`. `flows` holds flow ids. |
| test | `id`, `title` | `flow` is a flow id, `covers` holds requirement ids. `setup`, `steps`, `expect` and `example` can hold fenced code blocks, which a page shows as blocks with a Copy button. |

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
  reviews.db          the SQLite database, with everything of the reviews
  bin/flow-review     the launcher, written by the plugin's worker when it starts; on Windows bin/flow-review.py
```

Only `store/storage.py` opens the database. While a write is under way SQLite keeps `reviews.db-journal` beside it. The command makes the store with the first write; reading one that is not there answers that there is nothing.

| Table | Key | Holds |
| --- | --- | --- |
| `reviews` | `id` | `body`: the review, as JSON (see [The review](#the-review)). `root` and `updated` are copies of its fields, for lists. `version`: a random value, new with each change of `body`. `unseen`: 1 until a page has shown the review. `archived`: 1 while it is finished. |
| `feedback` | `review` | `body`: what the reviewer added, as JSON (see [The feedback](#the-feedback)). |
| `sends` | `review`, `id` | `text`: the text of one send to an agent. |
| `diffs` | `review`, `id` | `files`: the diff's file list, as JSON, without the code. |
| `diff_rows` | `review`, `diff`, `name` | `body`: the rows of one file, as JSON in UTF-8, compressed with zlib. `size`: its bytes before that. |
| `requests` | `id` | `body`: a request for a new review or an update of one, as JSON (see [Requests](#requests)). `root`, `at` and `review` are copies of its fields. |
| `counts` | `name` | `last`: the number given last. `review` is the count of review ids. |
| `changes` | `kind` | `value`: a random value, new with each write of that kind (see [Noticing a change](#noticing-a-change)). |

The database's `user_version` is the format of its tables, 2 (`LAYOUT` in `store/storage.py`). A database in a later or an earlier one is refused by every command, and nothing is changed: a later one needs a newer plugin, and an earlier one is the user's to move or delete. The JSON of a review, a feedback and a request has a format of its own, `"format": 1`, and a later one is refused.

A review id is `fr-` and a number (`fr-12`), short enough to say to an agent. The number is counted over the whole store, in the write that stores the review, and is never used again, also when the newest review is deleted. It has no leading zeros. The command takes an id in any case (`FR-12`), and stores and prints it in lower case. Another store has reviews of the same ids. Times are UTC, as `2026-01-31T09:30:00.000Z`.

### The review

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
| `written` | The id of the diff an agent last saved the review for. A save sets it, and a refresh leaves it, so while it differs from `diff` the flows and texts may be of earlier code. Its diff stays in the store, and `flow-review todo` compares the two. |
| `previous` | The id of the diff before that one, absent until there was one. It stays in the store for the comments that pages still open on it send. |
| `session` | The Orca session `save` ran in. A chat: `{"kind": "chat", "chat": <its id>}`. An agent in a terminal: `{"kind": "terminal", "terminal": <its handle>}`, with `pane` and `worktree` when Orca gives them. Absent when it was saved outside Orca. An update outside Orca keeps the one there, and a refresh never changes it. The worker keeps it from the pages. |
| `coverage` | `changed`: the number of added and deleted lines. `inFlows`: how many of them a reference takes. `leftOut`: the others, as references. |

### The file list of a diff

The files, sorted by path. A diff's id is a hash of the content: the same code gives the same id, and a stored diff never changes.

| Field of a file | Holds |
| --- | --- |
| `path`, `old` | The path; the former path when renamed, else null. Bytes that are not UTF-8 show as `\xNN`. |
| `status` | `added`, `deleted`, `modified`, `renamed`, or `unchanged` for a file only a reference names. |
| `oldMode`, `newMode` | Git's file modes, null on the side the file is not on. `120000` is a symlink, whose text is its target; `160000` is a submodule. |
| `binary` | Whether git treats it as binary. |
| `noFinalNewline` | The sides (`new`, `old`) whose last line has no newline. |
| `added`, `removed`, `rowCount` | Numbers of rows. |
| `rows` | The name of its rows (`files/00001.json`), which `flow-review rows` takes, or null when there are none: a binary or empty file, or one with no changed line that no reference names. |

### The rows of a file

A list of rows, `[type, old line, new line, text]`:

```json
[[" ", 1, 1, "def charge():"], ["-", 2, null, "    pay()"], ["+", null, 2, "    pay(order)"]]
```

The type is `" "`, `"+"` or `"-"`, and the side a line is not on is null. The rows hold the whole file, unchanged lines included, at any length. The text has no newline and keeps a `\r`; bytes that are not UTF-8 become U+FFFD.

### The feedback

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
  "ranges": [
    { "diff": "22fcad7ebcf32e62", "file": "app/charge.py", "rows": [1, 2], "at": "2026-01-31T09:30:00.000Z" }
  ],
  "replies": [
    { "comment": "c-5d1f", "of": "2026-01-31T09:30:00.000Z", "status": "fixed", "text": "The order holds the key.",
      "send": "s-1f0c9a2b7d3e4f50", "at": "2026-01-31T09:50:00.000Z" }
  ],
  "sends": [
    { "id": "s-1f0c9a2b7d3e4f50", "at": "2026-01-31T09:40:00.000Z", "outcome": "delivered",
      "to": { "kind": "chat", "chat": "5b0e", "label": "Retry soft declines" },
      "comments": { "c-5d1f": "2026-01-31T09:30:00.000Z" },
      "tests": { "t1": "2026-01-31T09:30:00.000Z" },
      "numbers": { "1": "c-5d1f", "F1": "t1" },
      "overall": "2026-01-31T09:30:00.000Z" }
  ]
}
```

- **comments:** `file`, `side`, `lines`, `code` and `text` are required. `code` is the selected rows. `side` is `new` when any of them has a new line, and `lines` is the first and last line on that side. `context` names the flow and step, and is optional. In a comment that was found in a later diff, `code` can skip a line deleted between its rows since.
- **tests:** by test id. `result` is `pass`, `fail`, or null when cleared with its note kept. `title` is the test's, so a result still reads after an update drops the test.
- **reviewed:** by flow id, then step id. A step that is not marked is absent. See [Marks](#marks).
- **ranges:** the reviewed ranges of the steps. `rows` is the first and last row of the file in that diff, counted from 0. Absent while there are none. See [Marks](#marks).
- **replies:** what an agent answered, oldest first. Absent while there are none. See [Replies](#replies).
- **overallUpdated:** when the overall note last changed. Empty while it never did.
- **sends:** what went to an agent, oldest first. See [Sends](#sends).
- **rounds:** what came back from HTML pages, oldest first. Absent while there are none. See [Rounds](#rounds).
- **pages:** the `diff` of each of the last 5 versions of the code an HTML page was written of, with the time (`at`). These diffs stay in the store. Absent while there are none.
- **diff:** on every comment, test and mark, the diff it was made on. An entry is current when it equals the review's `diff`. A comment that is not current is outdated: its file, lines and code are those of its own diff. A mark that is not current was made on an earlier version of the step. A comment from an HTML page can have a `diff` the store does not hold, or an empty one when its file is not in the diff: it is outdated, and has its own `code`.

A save creates it empty. `flow-review answer` writes the reviewer's changes to it, `flow-review reply` the replies, and `flow-review send` the sends; a refresh and an update write only the places of comments and the diffs of marks. Entries can name flows, steps and tests the review does not have any more.

### Marks

A **range** is a run of rows that the references of a step take in one file. A run with more than 8 unchanged rows between two of its changes is several ranges, one for each group of changes, with up to 4 rows around it. Its **core** is what tells it apart: the rows from its first changed one to its last, or all of them when none changed. Steps that show the same change, with more or less code around it, have ranges with one core and share its mark. A mark is stored on the core.

A range is reviewed when a mark on the review's present diff has its core. A mark on another diff is of code that changed, and does not count.

| Change | Marks on ranges | Marks on steps (`reviewed`) |
| --- | --- | --- |
| `range-mark` | Marks the range. | Marks each step that has it, once all ranges of that step are marked. A step with an outdated reference is left as it is. |
| `range-unmark` | Takes the mark away. | Takes it off each step that has the range. |
| `mark` | Marks the ranges of the step. | Marks that step only. |
| `unmark` | Takes the marks off the step's ranges, but not off those that another marked step has. | Takes it off that step only. |

So a page that knows only steps reads `reviewed`, and a change of one step there never shows on another. A page that shows ranges reads `flow-review ranges <id>`, where a step is `reviewed` when all its ranges are. The two differ in one case: a step whose ranges were all marked through other steps counts there, and has no mark of its own. A step with no range, or with an outdated reference, counts there by its own mark.

The plugin's pages mark a step with a `range-mark` of all its ranges, so every step that shares them follows. They use `mark` for a step that goes by its own mark.

A `mark` on an earlier diff marks the step alone: the ranges it had there are not kept. A `range-mark` on one goes where its code is, or stays on that diff.

Once every range of a file is marked on the present diff, the marks on earlier diffs of that file are dropped.

### Replies

An agent answers each comment and failed test with one line: `flow-review reply <id> <file>`, or `-` for standard input. The file holds a list, stored in one write, all or none:

```json
[
  { "n": 1, "status": "fixed", "text": "The key is made per attempt." },
  { "n": "F1", "status": "question", "text": "Which card did you use?" }
]
```

| Field | Holds |
| --- | --- |
| `n` | The number in the text of the send that `--send <send id>` names, which is required with it. The numbers count again from 1 in each send, and `numbers` of the send says what each stands for. |
| `comment`, `test` | In place of `n`, the id. Without `--send` it is the comment or failed test as it is now. The numbers of `flow-review feedback <id>` are of no send, so a reply to that text takes the ids, which `--json` prints. |
| `status` | `fixed`: the code was changed. `replied`: it stays as it is, or the text answers. `question`: the agent needs something from the reviewer. |
| `text` | One line, at most 10,000 characters. |
| `remove` | `true`, without `status` and `text`: removes the reply. Without `--send`, the last one to that comment or test. |

A stored reply names its `comment` or `test` by id. `of` is the `updated` of the text it answers: the one the send held, which can be earlier than the present one. A comment has one reply for each `of`: another one takes its place, and an edited comment that is sent again gets a reply beside the earlier one.

The tab shows every reply under its comment, and the sidebar under a failed test, oldest first. One whose `of` is not the present `updated` says that it answers an earlier version. Who answered is the `to` of its send.

A reply goes with its comment through every refresh and update. It is removed with it, and by `test-remove` for a test. A result that is cleared keeps its replies, for when the test fails again.

A reply is refused, with the reason, when its number or id is not there, when its comment was removed, and when a test named without a send has not failed. With `--send` the command also prints the numbers that have no reply yet.

## Finding the code again

`refresh` and `save --update` look for each comment, reference, reviewed step and reviewed range in the present code. So do `comment-add` and `range-mark` when they name an earlier diff. The rule is the same for all: a place is taken only when the text proves it, and what is not found is outdated. It keeps its lines and its diff byte for byte, and every later refresh looks for it again.

**The file.** A file is followed by its path at the base, so the renames git reports are followed however often they happen. When the text at that path is less than half the same, a new file that is at least half the same is the later version, and two that are equally so are none. Deleted lines always belong to the file at the base. A file the change no longer touches is read at the base commit.

**The lines.** Added and unchanged lines are looked for in the new side, deleted ones among the lines that are still deleted. All of them have to be there, in order and with exactly the same text (`-` and `+` rows can change to unchanged ones and back). They are found when one of these holds:

1. The lines are in each version once and hold at least three different words that are not keywords.
2. Equal lines lead to them without a gap from a line that each version has once, or from the start or the end of the file. The lines above and below must not lead to two places, and the place must not belong as well to another copy in the earlier version.
3. The lines right above and right below both changed, and the closest unchanged lines around them are as far apart as before, with the text in the same position between them. Without that, they need a line with a word in it that each version has once.

One copy left is no proof: it can be another blank line or brace, or the same call in new code.

**A comment** is found when all its rows are, with no unchanged row that it does not have between them. It then takes the `file`, `side`, `lines`, `code` and `diff` of its new place.

**A reference** is found the same way and takes its new `file` and `lines`. Coverage counts the found ones. An update brings the agent's own references, so none is outdated after it. An update with `--part` places those of the flows it leaves as they are, and is refused when one is not found.

**A mark on a range** is found as a comment is, and only when no other row is between its own. It then takes the `file`, `rows` and `diff` of its new place. It brings no file into the diff: when nothing else of the review is in a file the change does not touch, the mark stays on its diff.

**A mark on a step** takes the new `diff` when every reference of its step was found and takes the same rows as before, in the review as it is now. When all ranges of the step were marked, those it has there are too. Any other mark stays on its diff. **Test results** stay as they are.

## Sends

A send hands the reviewer's comments, failed tests and overall note to an agent. The prompt the agent gets holds none of them: it names the send, and the agent reads its text with `flow-review feedback <id> --send <send id>`.

The text is stored when the send starts, and never changes. The command prints it byte for byte, so the agent reads what the preview showed, whatever was edited, removed or refreshed since. It names the `reply` command with the send id, so that the answers come back to the comments. A send id is `s-` and 8 to 32 hex digits, made by the plugin's worker. That of a pasted prompt is `s-` and the id of its round.

| Field of a send | Holds |
| --- | --- |
| `id`, `at` | The send's id, and when it started. |
| `outcome` | `sending`: on its way, or cut short. `delivered`: Orca took the prompt. `pending`: Orca hands it over as the new agent starts. `unconfirmed` and `unknown`: it may have arrived. |
| `to` | Who it went to: `kind` (`chat`, `terminal`, or `page` for a prompt the reviewer pasted from an HTML page, whose agent is not known), `chat` (a chat's session id), `terminal` or `handle` (a terminal's, as the host and as the command-line tool name it), `workspace`, `agent`, `label` (its name for the reader), and `started`: true for an agent the send started. |
| `comments`, `tests` | By id, the `updated` of each comment and failed test it holds. |
| `numbers` | By the number in the text (`1`, `2`, `F1`), the id of the comment or test. |
| `overall` | The `overallUpdated` of the note, when it holds the note. |

**What counts as sent.** An entry is sent when a send whose outcome is `delivered` or `pending` holds it with its present `updated`. An edit gives an entry another `updated`, so it is new again; a refresh that moves a comment does not. The command (`store/sends.py`) and the tab (`frontends/orca/ui/send.ts`) both work it out from the sends: nothing on an entry says that it was sent.

**The two scopes.** `new` holds what is not sent, `all` everything there is. `flow-review send <id> --preview --send <send id>` prints both as `{"new": view, "all": view}`, with the id the send will have in their texts. Without the id, the texts say how to reply without a send. A view has the `text`, the numbers `comments` and `tests`, whether it has the `note`, and a `key` made from the text, without the send id, and the versions in it. A view that holds nothing has an empty `key`.

**The two steps.** `flow-review send <id>` reads one JSON object from standard input:

| `do` | Fields | What it does |
| --- | --- | --- |
| `start` | `send`, `scope`, `key`, `to` | Stores the text and a record with the outcome `sending`. When `key` is not the present one of that scope, the feedback changed after the preview: it stores nothing and prints `changed`. |
| `finish` | `send`, `outcome`, `to`? | Records what became of it: `delivered`, `pending`, `unconfirmed` or `unknown`. `failed` means that nothing went, and removes the record and the text. |

The prompt goes out between the two, so an agent that reads at once finds the text.

## The class graph

`flow-review classes <id>` prints the classes and functions of a review's change and how they connect, as `{diff, nodes, edges}`. It is worked out on each call and never stored. The changed code comes from the stored diff `diff`. The untouched classes that this code refers to come from the working tree, or from the commit `head` for a review of a range. It takes no lock on the store while it reads the repository.

A node:

| Field | Value |
| --- | --- |
| `file` | Its path in the repository. |
| `name` | The name of the class. Functions outside a class are one node, named after the file. |
| `kind` | `class`, `abstract`, `interface`, `trait`, `enum`, `module` (functions outside a class) or `config`. |
| `line`, `end` | Its first and last line: on the new side of the diff, and on the old side for a deleted file. |
| `change` | `new`, `changed`, `same` or `removed`. |
| `ctx` | Whether it is an untouched class of a file the review does not hold. Its lines are those of the file the command read. |
| `test` | Whether its file is a test. |
| `members` | Each as `[name, kind, visibility, line, end, change]`, with `+`, `#` or `-` for the visibility. |

An edge is `[from, to, link]`: two places in `nodes`, and `ext` (extends), `impl` (implements), `uses` or `tests`.

A page shows the graph only while its `diff` is the diff of the review on screen, so a line always belongs to the rows beside it. The sidebar draws the nodes that the steps of a flow point at, which are never the ones with `ctx`: it names those in words, where a class extends or implements one.

## The HTML page

`flow-review export <id>` writes a review as one HTML file (`frontends/html/`) that works without a network, a server or Orca. It is `viewer.html` with one JSON object in the place of `/*__DATA__*/null`. No `<` is left in that JSON, so no text of the review or the code can end the script. Each `<script>` tag has `data-cfasync="false"`: a site behind Cloudflare's Rocket Loader rewrites the others in a downloaded page, which then stays blank.

| Field of the data | Holds |
| --- | --- |
| `id`, `created`, `diff`, `title`, `summary`, `overview`, `tests` | As in the review. |
| `repo`, `branch`, `base`, `head` | The name of the repository's folder, the branch, the base as asked, and `headRef` or null. |
| `command` | The command as the prompt names it. |
| `flows` | The review's, without the outdated references. A step has `partial`, true when some were left out, and `spans`: its ranges, as `[file, first row, last row]`. |
| `files` | `path`, `old`, `status` (`A`, `D`, `M`, `R`, or `·` for a file the change does not touch), `binary`, `add`, `del`, and `segs`: the rows around the changes, the references and the comments. A segment has its first row (`r`), its first line on each side (`o`, `n`), and its lines with their sign (`l`). |
| `graph` | The classes and functions of the change and how they connect (`core/classes.py`). |
| `prior` | What the reviewer did so far, or null: `round`, the number of the last round, with its `steps`; `reviewed`, `ranges` (as `[file, first row, last row]`, by core), `tests`, `overall`; the `comments` and `failed` tests of the last send, each with its number and the last `reply`; the `drafts`, which are not sent; and `sent`, the ids of all sent comments. |

The page keeps what the reviewer does in the browser, by the review's id and `created`, until they paste it. An entry of the browser wins over `prior` where it says more.

**Submit** copies a prompt with the comments and failed tests, numbered as in the text of a send. **Copy state** copies the progress alone. Both end with a fenced `flow-review-state` block, which `flow-review paste` reads:

| Field | Holds |
| --- | --- |
| `v` | 2, the version of the block. |
| `review`, `diff` | The ids of the review and of the diff the page shows. |
| `created` | When the review was created. With the id it tells the review from one of another store. |
| `at`, `round`, `sent` | The time in milliseconds, the round the page was in, and whether it is a Submit. |
| `steps` | By step (`<flow id>/<step id>`, or `u:<file>` for the lines of a file in no flow), a hash of its code. |
| `reviewed`, `unreviewed` | Steps, as in `steps`: those reviewed, and those whose mark was taken away. |
| `ranges`, `unranged` | Ranges by core, as `[file, first row, last row]`: those marked, and those whose mark was taken away. |
| `tests` | By test id: `result` (`pass`, `fail`, or null when cleared), `note`, and `fp`, a hash of the code of its flow. |
| `comments` | `id`, `file`, `rows` (first and last row, or null when the page does not have the code), `ctx` (the flow and step), `text`, and `code` as rows. |
| `removed` | Ids of comments that were deleted on the page. |
| `failed` | `id` and `title` of the failed tests, in the order of their numbers. |
| `overall` | The overall note, absent when there is nothing to say about it. |

## Rounds

`flow-review paste <file>`, or `-` for standard input, takes the whole paste, or its block with or without the fence. Of several blocks it reads the last one, since a comment can quote one. The paste is text from outside: every field is checked, and when one is wrong nothing is stored. A block of version 1, from a page that has no stored review, is refused with a message of its own. So is a page of another review: one whose `created` is not that of the stored review with its id.

All of it is stored in one write:

- **Comments** go where their code is in the present diff, by the rules of [Finding the code again](#finding-the-code-again), or stay outdated. One that is there already takes the new text. A removed one is deleted unless it was sent.
- **Marks** on ranges go where their code is. A step is marked when all its ranges are and none of its references is outdated, else its mark stays on the page's diff, as one made before the code changed.
- **Test results** and the **overall note** replace those there.
- **A Submit** is also a send, with the prompt as its text, the numbers of the prompt, and the outcome `delivered`. `flow-review reply` takes it like any other.

What the block does not name is left alone, and what cannot be placed is said in the answer.

Each paste adds a record to `rounds` with `id`, a hash of the block, so that the same paste again changes nothing; `at`; `round`; and `send`, the id of its send. The last record also has the `steps`, `reviewed` and `tests` of the block, by which the next page says what changed since. A send from Orca after the last paste counts as a round of its own.

## New reviews and requests

A review is saved as `unseen`. `flow-review seen <id>`, which the plugin runs once a page has shown the review, clears that. A refresh does not bring it back, nor does an update, unless the review was finished.

## Finishing

`flow-review finish <id>` sets `archived`, and `flow-review reopen <id>` clears it. Nothing else changes: a finished review keeps its diff, comments, test results, marks and sends. `list` leaves finished reviews out and says how many there are; with `--finished` it lists them too.

A finished review no longer follows the code. `refresh` refuses it, `refresh --check` answers `same`, and the pages do not ask. Every other command works on it. Once reopened, it is compared with the present code again.

`save --update` on a finished review clears `archived` and sets `unseen`, so the review is back in the list as a new one.

## Deleting

Only the user deletes a review, in the sidebar and after a confirmation. The worker then runs `flow-review user-delete <id>`. The command's help, its errors and the guide do not name that step, and it is refused in an agent's session. In one write it removes the review from every table.

The file keeps its size: SQLite uses the space for what is written later, and bytes of the review can stay in it until then.

The requests to update the review go with it, in the same write. An agent that is still at work on one then finds no such review and no such request, and the guide tells it to stop. The request the review was written for stays.

## Repositories of a workspace

A workspace can hold several repositories: the one its folder is in, when there is one, then those in its folders, two levels deep, links to folders included. Each is listed once, by its real path. Hidden folders and `node_modules` are skipped, a repository found below the top one is not searched, and a broken link or a folder that cannot be read is left out. The search stops at 50 repositories, 3000 folders or 2 seconds.

A review's `root` is its repository. It belongs to a workspace when that is one of the workspace's repositories, whoever asked for it. The plugin keeps what it found for 30 seconds, and searches again sooner when a review is added or removed, and each time the New review dialog opens.

## Requests

A request is what Flow Review sends an agent to get a new review, or an update of one. Its prompt is one line that names the request, and `flow-review guide --request <id>` prints what is asked, ahead of the guide: for a new review what to compare, with the `changes` and `save` commands to run (`guide/request.txt`), and for an update the review and the `save` command (`guide/update.txt`). For an update only the sections of the guide it needs follow: how to update a review, how to write its texts, and the format. `flow-review guide --update` prints those sections alone.

| Field | Holds |
| --- | --- |
| `format`, `id` | The id is `r-` and 16 hex digits. |
| `root` | The working tree's top folder, symlinks resolved. |
| `base` | `HEAD` for the uncommitted changes, else a branch or a commit. |
| `head` | For a range of commits only: the branch or commit it ends at, as `--head` takes it. `base` is then not `HEAD`. |
| `update` | The id of the review to update. Absent for a new review. `root`, `base` and `head` are then the review's. |
| `at` | When it started. |
| `to` | Who it went to, with the fields of a send's `to`. |
| `ended` | True once the agent finished its turn and no review was saved. |
| `review` | The id of the review saved with it. The two are one write. |

`flow-review request` reads one step as JSON from standard input. Every step has `do` and `id`.

| `do` | Fields | What it does |
| --- | --- | --- |
| `start` | `root`, `base`, `head`?, `to` | Stores the request before its prompt goes. A `base` or `head` that starts with a dash is refused. On Windows so is a `root`, `base` or `head` that [cannot go in a command](internals.md#what-agents-are-told) there. |
| `start` | `update`, `to` | The same for an update. A review has one at a time: it is refused while another waits, and takes the place of one that `ended`. |
| `finish` | `to`, or `failed` | Records who took it. With `failed` nothing went, and the request is removed. |
| `end` | none | Sets `ended`. |
| `dismiss` | none | Removes the request. |

The plugin stores the repository picked in the dialog as the request's `root`. The agent works in the workspace's folder, so what `guide --request` prints names that repository by path.

`save --request <id>` sets `review` on a request of the same `root` that has none. With an id that is unknown, used or of another workspace, the review is saved all the same and the command prints a warning. `save` refuses a request to update a review unless it runs with `--update` and that review, so what was asked as an update never ends as a second review. A request is removed when it is dismissed or fails, or when the review it updates is deleted, and any request older than 7 days is removed when another one starts.

## Reading

Every reader goes through the command:

| Command | Answers |
| --- | --- |
| `flow-review repos --repo <folder>` | As JSON, the repositories of a workspace, its own first: `path` (the real folder), `at` (as reached from the workspace), `name` (the folder's name for its own, else the path from the workspace) and `own`. |
| `flow-review list --repo <folder> --json` | The reviews of a workspace's repositories, last updated first: `id`, `title`, `root`, `branch`, `base`, `head`, `created`, `updated`, `diff`, `changed`, `inFlows`, the numbers `comments` and `failedTests`, `new`, `finished` (true, absent when it is not), and `send` (`id`, `at`, `to` of the last send, absent without one). `--all` for every workspace, `--finished` for the finished ones too. `--root <repository>`, repeated, names the repositories without a search, in any spelling of their path. |
| `flow-review requests --repo <folder> --json` | The requests of a workspace's repositories that have nothing saved yet, newest first. Takes `--root` as `list` does. |
| `flow-review branches --repo <folder>` | As JSON: `current` (null on a detached HEAD), `default` (what `origin/HEAD` names, else `main` or `master`) and `branches`, the default first, then by last commit: the local ones, and each remote one unless the local branch of its name is at the same commit, 500 at most. For the default, `origin/<name>` is picked over the local branch when that one is behind it, has diverged from it or does not exist. |
| `flow-review compare --repo <folder> --base <base>` | As JSON: `files`, how many files a review against that base would hold. With `--head <ref>`, a review of the commits up to it. |
| `flow-review show <id> --source` | The agent's fields alone, as `save` takes them, to edit and save with `--update`. Each step, requirement and test is on a line of its own. With `--out <file>` the command writes that file itself, in UTF-8, and prints its path, with `--flow` and `--about` too. |
| `flow-review show <id> --source --flow <flow id>` | Only that flow, in the same form, to save with `--update` and `--part`. `--flow` can be repeated. `--about` prints the title, summary, overview and tests, without the flows that no `--flow` names. |
| `flow-review show <id> --json` | The review, with `files` (its diff's file list) and `feedback`. |
| `flow-review show <id> --feedback` | The feedback alone, with `steps`: the `diff` and `flows` of `flow-review ranges <id>`, read at the same moment. |
| `flow-review show <id> --rows` | What a page opens a review with, as lines of JSON. The first has `version`, `review` (with `files`, without `feedback` and `session`) and `rows`: names of rows. Then the rows of each of those names, one line each: first the files of the flows, then the others, as many as fit in 8 MiB. |
| `flow-review rows <id> <diff> <name>` | The rows of one file of a stored diff, or null when the review does not have them any more. |
| `flow-review state` | What tells that the store has changed. See [Noticing a change](#noticing-a-change). |
| `flow-review refresh <id> --check` | Whether a refresh would load other code: `changed` or `same`. |
| `flow-review todo <id>` | What an update has to look at, for an agent to read: the outdated steps with their former lines, the [new and edited lines in no flow](#new-and-edited-lines), and the files whose change is not what it was in the diff `written`, each with its new and edited lines and the steps that point into it. The other lines in no flow are only counted. With `--all` it lists every changed line in no flow, also when there is nothing to update. It reads the diff the last refresh stored, never git. |
| `flow-review place <id>` | Where rows of a stored diff are in the review's: `{diff, file, rows}` on standard input, the same with `code` as the answer, or null. |
| `flow-review ranges <id>` | As JSON, the review's `diff`; `flows` with their `steps`, each with `id`, `reviewed`, `alone` (true when it goes by its own mark: no range, or an outdated reference) and `ranges`; and `earlier`, the marks on earlier diffs. A range has `file`, `rows` (first and last, from 0), `side` and `lines` of those rows, `core` (its first and last row) and `reviewed`. |
| `flow-review classes <id>` | As JSON, the classes and functions of the change and how they connect. See [The class graph](#the-class-graph). |
| `flow-review feedback <id> --json` | `overall`, `comments` in file order with `current` and `replies`, and `failedTests` with the test's fields, `note`, `inReview`, `current`, `updated` and `replies`. Without `--json`, the prompt an agent works through, which names `guide --update` for an agent that changed code. |
| `flow-review feedback <id> --send <send id>` | The text of one send, as its preview showed it. |
| `flow-review export <id>` | Writes the review as an HTML page and prints its path: `--out <file>`, else a new file in `$ORCA_CHAT_SCRATCH_DIR`, or in a new temporary folder that only the user can open. It writes the page's diff to `pages`. See [The HTML page](#the-html-page). |
| `flow-review send <id> --preview` | What a send would hold now, for both scopes. See [Sends](#sends). |

Rows of a stored diff never change, so they can be kept by review and diff id. When the command answers null for them, a refresh or an update has replaced the diff: run `show` again.

### Noticing a change

`flow-review state` prints one JSON object:

| Field | Holds |
| --- | --- |
| `database` | The path of the database. It is there also while there is no such file. |
| `stamp` | Changes when a review is saved, updated, refreshed, shown for the first time, finished, reopened or deleted, and when a request changes. |
| `notes` | Changes when the feedback of a review does: the reviewer's changes, the replies, the sends, and what a refresh or an update moves. |
| `reviews` | `id`, `version` and `finished` of each review. |
| `updates` | `id` and `review` of each request to update a review that was saved. A reader that notifies tells by it an update the user asked for. |

The two values are apart because a page answers them differently: a change of the feedback never makes it read rows, scroll or change the selection. Both are random, so a value never comes back, and empty while there is no database.

A reader that polls does not run the command each time. It takes the path from `state` and looks at the file: SQLite raises the four bytes at 24 with each commit. That count is one for both values, so a change of it says no more than "ask again". It can also repeat, as a commit that was cut short is rolled back with its count, so the reader compares the file's inode, size and modification time with it (`markOf` in `frontends/orca/src/reviews.ts`). It reads the file before it runs `state`, never after: a change between the two then shows as one more question, and is not missed.

## Writing

Only the command writes in the database. `flow-review paste` stores what comes back from an HTML page: see [Rounds](#rounds).

### The present code

`flow-review refresh <id>` stores the change as it is now, places what the review holds in it, and says whether anything changed. The commit it compares with is `base.commit` while `base.ref` is `HEAD`, also after the changes were committed; for another `ref` the merge base is worked out again. `save --update` without `--base` picks the commit the same way. A commit or repository that is gone is refused: exit 1, nothing changed.

Git is read before the write starts. When the review changed meanwhile, the work starts over. The same holds for `save --update`, so a part is put into the review as it is when it is stored.

### A part of a review

`flow-review save <file> --update <id> --part` replaces only what the file holds. A flow, requirement or test takes the place of the stored one with its id, or is added at the end of its list. `title`, `summary`, `source` and `built` replace the stored ones when they are given. What the file does not hold stays word for word, and `{}` says that the review fits the present code. Nothing is removed that way, but a flow in the file is the whole flow: a step it does not have is gone.

The review is checked as a whole, as it is with the part in it, and nothing is saved when anything is wrong. The references of the flows that are not in the file go where their code is. One whose code is not found is a problem, so no save leaves an outdated reference behind.

### New and edited lines

A changed line in no flow is new or edited when the diff `written` does not have it as the same change: it was not there, had another text, or was not added or deleted then. Its number says nothing, so a line that only moved up or down is not new. A renamed file is compared with the file it was renamed from.

`todo` compares the review's diff with `written`. `save --update` compares the diff it stores with the `written` from before that save, so a second save of the same code lists none. Both print the others as one number, whether they were in no flow all along or a flow dropped them. The first save of a review lists every line in no flow.

### One change to the feedback

`flow-review answer <id>` reads one JSON object from standard input and applies it to the feedback in one write. Each change touches its own entry, so pages and agents writing at once keep each other's. The whole document is never sent back.

| `do` | Fields | What it does |
| --- | --- | --- |
| `comment-add` | `id`, `diff`, `file`, `rows`, `flow`?, `step`?, `text` | Adds a comment on rows `[first, last]` (from 0) of the file in that diff. `code`, `side` and `lines` are read from the stored rows; `context` is the names of the flow and step. An `id` that is there already takes the text, so a request sent twice adds one comment. |
| `comment-edit` | `id`, `text` | Replaces a comment's text. |
| `comment-remove` | `id` | Removes a comment. |
| `overall` | `text` | Sets the overall note. A blank text empties it. |
| `test` | `test`, `diff`?, `result`?, `note`? | Sets a test's `result` (`pass`, `fail` or null), its `note`, or both; what is not given stays. `diff` goes with a `result` and with a test's first entry. An entry with no result and no note is removed. A test the review no longer has takes a `note` only. |
| `test-remove` | `test` | Removes a test's entry. |
| `mark` | `flow`, `step`, `diff` | Marks a step as reviewed on that diff, with its ranges. |
| `unmark` | `flow`, `step` | Removes a step's mark, and those of its ranges. |
| `range-mark` | `diff`, and `file` with `rows` or `ranges` | Marks a range as reviewed. `rows` is the range's `rows` or its `core`, as `flow-review ranges` prints them. `ranges` holds several, each `{file, rows}`: all are marked in one write, or none when one is refused. |
| `range-unmark` | The same | Removes the mark of a range, or of several. |

The `id` of a comment is 1 to 64 letters, digits, dots, dashes or underscores, made by whoever adds it. A text has at most 100,000 characters; a comment's needs one that is not blank. An unknown field, a flow, step, range, test, file, row or diff the review does not have, and an edit or removal of a comment that is gone are refused: exit 1, the reason on stderr, nothing changed. It prints `saved`, or `nothing to change`.

A comment, a mark or a range names the diff the reader saw, which need not be the review's current one: it is accepted while that diff is stored. The comment is placed in the current diff as it is added, or stays on its own as outdated.

### How a write works

Each write is one SQLite transaction, which starts by taking the write lock (`BEGIN IMMEDIATE`). It waits up to 30 seconds for another command's write, then gives up with nothing changed. All reads of the write come after the lock, so two writers at once keep each other's changes.

A command that is killed leaves the review as it was or fully changed: SQLite rolls back what was cut short as the next command opens the database. When a command answers, its write is on disk (`synchronous = EXTRA`).

A read of several parts of a review is a transaction too, so they are of the same moment.

`save --update` leaves feedback that is malformed or in a later format as it is, and updates the review. When the database fails while the feedback is read, the update is refused and nothing changes.

After an update or a refresh, the diffs that nothing names are removed in the same write: neither `diff`, `written`, `previous` or a reference of the review, nor an entry of its feedback.
