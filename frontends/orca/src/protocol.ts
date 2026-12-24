// The page <-> worker contract, declared once: frontends/orca/ui/ and frontends/orca/src/worker.ts both read it.
export {}

/** `review.openTab` opens the tab of the workspace at `root`, or of the focused one without it. */
export type OpenTabInput = { root?: string }
export type OpenTabResult = { opened: true; workspaceId: string }

/** What `review.here` answers: the focused workspace's folder, as the tab's placeholder names it.
 * Null when no workspace is focused, or when `refused` says why it can have no reviews. `view`: what
 * the sidebar showed there last, when the worker knows. */
export type HereResult = { root: string | null; refused?: string; view?: SidebarView }

/** What the sidebar shows of a workspace: its list of reviews, the archived ones, or a review. */
export type SidebarView = 'list' | 'archive' | 'review'
/** `review.view` keeps `view` for the next sidebar that opens on `root`. */
export type ViewInput = { root: string; view: SidebarView }

/* The skill that teaches agents to write reviews (frontends/orca/src/agents.ts). */

/** What `review.agents` and `review.setAgents` answer, also posted as `review.agents.changed`.
 * `on`: the skill is in a skills folder. `problem`: why no folder can take it. `gap`: while one
 * takes it, the agents of a folder left out and why. `stranded`: a line for each copy agents still
 * read that Flow Review cannot change. `edited`: the skills folders of copies the user edited.
 * `asked`: the user has chosen on or off. */
export type AgentsState = {
  on: boolean
  problem: string | null
  gap?: string
  stranded?: string[]
  edited?: string[]
  asked: boolean
}
/** `discard`: turning off deletes edited copies too. Without it nothing changes while there is one. */
export type SetAgentsInput = { on: boolean; discard?: boolean }

/* What the tab and the sidebar both show (frontends/orca/src/shown.ts). */

/** A line of a file, counted on `side` of the diff `diff`. A page that shows another diff goes to the file
 * and not to the line. */
export type At = { diff: string; side: Side; line: number }
/** The review, flow, step and file on screen. */
export type Selection = {
  review: string
  flow: string | null
  step: string | null
  file: string | null
  /** The step's reference the reader went to, counted from 0. */
  ref: number | null
  /** The line of `file` the reader went to, such as that of a class. */
  at: At | null
  /** The reader picked the step or flow; false while it is the one a review opens on. */
  picked: boolean
}
/** `rev` grows with each selection of a workspace: the highest is the one to show. */
export type Shown = Selection & { rev: number }

/** `review.choose` shows `selection` on every page of `root`. `known` is the last `rev` the page saw.
 * With `quiet` the page only says what it ended on after a review came in: it is refused, and what is
 * shown comes back, when something newer than `known` is. */
export type ChooseInput = { root: string; selection: Selection; known: number; quiet?: boolean }
export type ChooseResult = { shown: Shown }

/** `review.reveal` brings the tab of `root` forward when no page of it is in view. */
export type RevealInput = { root: string }
export type RevealResult = { opened: boolean }

/** `review.landed` answers once the tab of `root` that was opened last has loaded, or took too long. */
export type LandedResult = { landed: boolean }

/** Posted to the pages: what `root` shows now. */
export type ShownPost = { root: string; shown: Shown }
/** Posted to the pages: a tab of `root` that is in view answers with `review.seen` and `ask`. */
export type WhoPost = { root: string; ask: number }
export type SeenInput = { ask: number }

/** One part of a JSON document in UTF-8. Orca caps an answer at 1 MiB, so `data` is base64 of at
 * most `PART_BYTES` (frontends/orca/src/reviews.ts) of it: a cut can fall anywhere, inside a line or a character.
 * Every part of one `version` belongs together. Asking for a part of a version the worker no longer
 * has fails with the code `conflict`: start again from part 0. */
export type Part = { version: string; parts: number; data: string }

/** The requests that read reviews, and what each part's document holds once joined. */
export type ReadRequests = {
  /** A `Listing`: the reviews of the workspace at `root`, and what waits for one. With `recent`, the
   * last one read will do while the store holds the same reviews: its rows may be behind. `shown` is
   * the review on screen, to hear whether it was deleted. */
  'review.list': { root: string; recent?: boolean; shown?: string }
  /** A `Review`. */
  'review.show': { id: string }
  /** A `Feedback`: what the reviewer added to a review. */
  'review.feedback': { id: string }
  /** A `SendDocument`: what a send of the review would hold. */
  'review.sendPreview': { root: string; id: string }
  /** `Row[]`: one file of a stored diff. `rows` is the name the file list gives it. Fails with
   * `conflict` when an update has removed the diff. */
  'review.rows': { id: string; diff: string; rows: string }
  /** A `ClassGraph`: the classes of a review's change. */
  'review.classes': { id: string }
}
/** `part` counts from 0, and part 0 takes no version. */
export type PartInput = { part: number; version?: string }

/** The regular question of a page in view. `mine` is what it shows, so a worker that started again
 * learns it, and `view` is the sidebar's, kept as `review.view` does. `hidden` says the page is going
 * out of view. */
export type StampInput = {
  on: 'tab' | 'sidebar'
  root: string | null
  mine?: Shown | null
  hidden?: boolean
  view?: SidebarView
}
/** `stamp` changes with any review of the store. `shown` is what the page should show. `sidebar`
 * tells whether the review panel is in view, null while the worker cannot know. */
export type StampResult = {
  stamp: string
  /** Changes with the feedback of any review of the store. */
  notes: string
  shown: Shown | null
  sidebar: boolean | null
  /** The sidebar was asked for from the tab: it shows the review, not the list. */
  open?: true
}

/** `review.answer` applies one change to the feedback of review `id`, whose workspace is `root`. It
 * fails with the command's message when the change is refused. */
export type AnswerInput = { root: string; id: string; change: Change }
export type AnswerResult = { saved: true }
/** Posted to the pages: the feedback of review `id` changed. */
export type FeedbackPost = { root: string; id: string }

/** One change to the feedback, as `flow-review answer` reads it. */
export type Change =
  | {
      do: 'comment-add'
      id: string
      diff: string
      file: string
      /** The first and last row in the diff's rows of the file, counted from 0. */
      rows: [number, number]
      flow?: string
      step?: string
      text: string
    }
  | { do: 'comment-edit'; id: string; text: string }
  | { do: 'comment-remove'; id: string }
  | { do: 'overall'; text: string }
  | { do: 'test'; test: string; diff?: string; result?: TestResult; note?: string }
  | { do: 'test-remove'; test: string }
  | { do: 'mark'; flow: string; step: string; diff: string }
  | { do: 'unmark'; flow: string; step: string }
  /** Ranges of steps, each by the rows of its core in that diff: all are marked, or none is. */
  | {
      do: 'range-mark' | 'range-unmark'
      diff: string
      ranges: { file: string; rows: [number, number] }[]
    }

/** `review.changed` asks whether the code differs from the diff of review `id`: whether a refresh
 * would store another one. */
export type ChangedInput = { id: string }
export type ChangedResult = { changed: boolean }
/** `review.refresh` loads the present code into review `id`, whose workspace is `root`, and finds the
 * comments, references and marks in it. The pages learn of it by the stamps. */
export type RefreshInput = { root: string; id: string }
export type RefreshResult = { refreshed: true }
/** `review.place` finds rows of an earlier diff of review `id` in its present one. */
export type PlaceInput = { id: string; diff: string; file: string; rows: [number, number] }
/** The rows there with their code, or null when they are not found. */
export type PlaceResult = {
  place: { diff: string; file: string; rows: [number, number]; code: Row[] } | null
}

/** `review.archive` puts review `id`, of the workspace at `root`, in the archive or takes it out. The
 * pages learn of this and of a deletion by the stamps. */
export type ArchiveInput = { root: string; id: string; archived: boolean }
/** `review.deletion` answers what goes with review `id` when it is deleted: its comments, whether it
 * has an overall note, and the tests with a result or a note. `working`: an agent still works through
 * its comments, or updates it when `updating` says so. `agent` is that one's name for the reader. */
export type DeletionInput = { root: string; id: string }
export type DeletionResult = {
  comments: number
  note: boolean
  tests: number
  working: boolean
  updating?: true
  agent?: string
}
/** `review.delete` deletes a review for good. It takes what `review.deletion` takes. */
export type DeleteResult = { deleted: true }

/** `review.openFile` opens line `line` of a file of review `id` in Orca's editor. */
export type OpenFileInput = { root: string; id: string; path: string; line: number }
export type OpenFileResult = { opened: true }

/** `review.openClass` opens in Orca's editor a class that the change does not touch, which the class graph
 * of review `id` shows, or its member `member`. A class that is not in the graph is refused, and so is one
 * whose file does not have it at its line any more. */
export type OpenClassInput = {
  root: string
  id: string
  file: string
  name: string
  member?: string
}

/* Agents in Orca: where a prompt can go (frontends/orca/src/send.ts, frontends/orca/src/deliver.ts). */

/** What a new agent starts as. */
export type Surface = 'chat' | 'terminal'
/** A chat of the workspace that takes a prompt, or a new agent there. `wrote`: the chat wrote the
 * review. */
export type Target =
  | {
      kind: 'chat'
      key: string
      sessionId: string
      agent: string
      state: 'idle' | 'working'
      workspaceId: string
      workspace: string
      label: string
      wrote?: true
    }
  | {
      kind: 'new'
      key: string
      agent: string
      agentName: string
      workspaceId: string
      workspace: string
      label: string
    }
/** `review.targets` answers where the comments of review `id` can go, in the workspace at `root`.
 * `chatError`: why its chats could not be read. `surface` and `agent` are the last picks for a new
 * agent. `canChat`: Orca's command-line tool is there, which starts chats. `terminals`: an agent
 * runs in a terminal of the workspace, where nothing is typed. */
export type TargetsInput = { root: string; id: string }
export type TargetsResult = {
  targets: Target[]
  chatError: string | null
  surface: Surface
  agent: string | null
  canChat: boolean
  terminals: boolean
}
/** `review.setSurface` remembers what a new agent starts as. */
export type SetSurfaceInput = { surface: Surface }
export type SetSurfaceResult = { surface: Surface }

/** How a prompt fared. `delivered`: Orca handed it over. `pending`: Orca hands it to the new terminal
 * and does not confirm it. `unconfirmed`: Orca could not confirm it. `unknown`: it may have gone.
 * `not-delivered`: the agent started without it. */
export type Delivery = 'delivered' | 'pending' | 'unconfirmed' | 'unknown' | 'not-delivered'
/** What became of a prompt to `target`. `surface` is what a new agent started as, and `why` Orca's
 * reason for a terminal when a chat was asked for. `note` is more to know, in words. */
export type Sent = {
  target: Target
  delivery: Delivery
  surface?: Surface
  why?: string
  note?: string
}

/* Sending a review's comments and failed tests to an agent (frontends/orca/src/sends.ts). */

export type SendScope = 'new' | 'all'
/** What one scope of a send holds: `text` is what the agent reads. All empty when there is nothing. */
export type SendView = { key: string; text: string; comments: number; tests: number; note: boolean }
/** What `review.sendPreview` answers, in parts: the id the send takes, the line the agent is given,
 * and what it reads for each scope. */
export type SendDocument = { send: string; prompt: string } & Record<SendScope, SendView>
/** `review.send` sends what the preview `send` showed for `scope`; `key` is that view's. `extra` goes
 * after the prompt. A failure means that nothing was sent. */
export type SendInput = {
  root: string
  id: string
  send: string
  scope: SendScope
  key: string
  target: { kind: 'chat'; sessionId: string } | { kind: 'new'; agent: string }
  surface?: Surface
  extra?: string
}
/** `changed`: the review holds something else than the preview, and nothing was sent. */
export type SendResult = { changed: true } | (Sent & { changed?: undefined })

/** The state of the agent a send went to. `starting`: a new one Orca does not list yet. `closed`: it
 * is gone. `unknown`: Orca did not say. */
export type AgentState = 'working' | 'needs-you' | 'finished' | 'starting' | 'closed' | 'unknown'
/** `review.agent` asks for the state of the agent `send` of review `id` went to. `show`: its terminal
 * can be brought forward with `review.showAgent`. */
export type AgentInput = { root: string; id: string; send: string }
export type AgentResult = { state: AgentState; show: boolean }
export type ShowAgentResult = { focused: boolean }
/** Posted to the pages: the agent of a send changed its state. */
export type AgentPost = AgentInput & AgentResult

/* The stored review, as docs/store.md describes it. */

export type Side = 'new' | 'old'
/** `diff` is there while the reference is outdated: its lines are those of that earlier diff. */
export type Ref = { file: string; lines: [number, number]; side: Side; diff?: string }
export type StepKind = 'entry' | 'step' | 'decision' | 'data' | 'config' | 'output' | 'test'
export type StepChange = 'new' | 'changed' | 'same'
export type Step = {
  id: string
  label: string
  kind: StepKind
  change: StepChange
  note?: string
  check?: string
  example?: string
  refs: Ref[]
}
export type Edge = [from: string, to: string, label?: string]
export type Flow = { id: string; name: string; why?: string; steps: Step[]; edges: Edge[] }
export type RequirementStatus = 'covered' | 'partial' | 'missing' | 'later'
export type Requirement = {
  id: string
  title: string
  status: RequirementStatus
  text?: string
  note?: string
  example?: string
  flows: string[]
}
export type FileEntry = {
  path: string
  old: string | null
  status: 'added' | 'deleted' | 'modified' | 'renamed' | 'unchanged'
  oldMode: string | null
  newMode: string | null
  binary: boolean
  noFinalNewline: Side[]
  added: number
  removed: number
  rowCount: number
  rows: string | null
}
export type Row = [type: ' ' | '+' | '-', old: number | null, new_: number | null, text: string]
export type Review = {
  id: string
  title: string
  summary?: string
  created: string
  updated: string
  root: string
  branch: string | null
  base: { ref: string; commit: string | null }
  head: string | null
  diff: string
  /** The diff the agent wrote it for: another one than `diff` once a refresh loaded later code. */
  written: string
  coverage: { changed: number; inFlows: number; leftOut: Ref[] }
  overview: { source?: string; built: string[]; requirements: Requirement[] }
  flows: Flow[]
  tests: TestCase[]
  files: FileEntry[]
}

export type TestCase = {
  id: string
  title: string
  covers: string[]
  flow?: string
  setup?: string
  steps: string[]
  expect?: string
  example?: string
}

/* The classes of a change, as `flow-review classes` prints them ("The class graph" in docs/store.md). */

export type ClassKind = 'class' | 'abstract' | 'interface' | 'trait' | 'enum' | 'module' | 'config'
export type ClassChange = 'new' | 'changed' | 'same' | 'removed'
export type Member = [
  name: string,
  kind: 'method' | 'prop' | 'const' | 'function',
  visibility: '+' | '#' | '-',
  line: number,
  end: number,
  change: ClassChange,
]
/** `line` and `end` are on the new side of the review's diff, and on the old one in a deleted file. `ctx`: a
 * class the change does not touch, in a file the review does not hold. */
export type ClassNode = {
  file: string
  name: string
  kind: ClassKind
  line: number
  end: number
  change: ClassChange
  ctx: boolean
  test: boolean
  members: Member[]
}
export type ClassLink = 'ext' | 'impl' | 'uses' | 'tests'
/** `edges` go by the places in `nodes`. */
export type ClassGraph = {
  diff: string
  nodes: ClassNode[]
  edges: [from: number, to: number, link: ClassLink][]
}

/* What the reviewer added. */

export type TestResult = 'pass' | 'fail' | null
export type Comment = {
  id: string
  diff: string
  file: string
  side: Side
  lines: [number, number]
  code: Row[]
  context?: string
  text: string
  created: string
  updated: string
}
export type TestEntry = {
  result: TestResult
  note: string
  title?: string
  diff: string
  updated: string
}
/** Who a send went to: a chat by its session, a terminal by its id, or a terminal Orca's command-line
 * tool named by a handle of its own. `started`: the send started it. `page`: the reviewer pasted the
 * prompt of an HTML page, so Orca does not know which agent took it. */
export type SentTo = {
  kind: 'chat' | 'terminal' | 'page'
  chat?: string
  terminal?: string
  handle?: string
  workspace?: string
  agent?: string
  label?: string
  started?: boolean
}
/** A send. `comments` and `tests` hold the `updated` each entry had, and `overall` the
 * `overallUpdated` of the note when it went along. */
export type Send = {
  id: string
  at: string
  outcome: 'sending' | Exclude<Delivery, 'not-delivered'>
  to: SentTo
  comments: Record<string, string>
  tests: Record<string, string>
  overall?: string
  /** The id of the comment or test behind each number of its text: 1, 2, F1. */
  numbers?: Record<string, string>
}
/** What an agent answered to a comment or a failed test. `of` is the `updated` of the text it
 * answers, and `send` the send it came in. */
export type Reply = ({ comment: string } | { test: string }) & {
  of: string
  status: 'fixed' | 'replied' | 'question'
  text: string
  at: string
  send?: string
}
/** A reviewed range of a step: its first and last row in the diff's rows of the file. */
export type RangeMark = { diff: string; file: string; rows: [number, number]; at: string }
/** A range of a step ("Marks" in docs/store.md): its first and last row, those of its `core`, which steps
 * that show the same change share, and the lines on `side`. */
export type StepRange = {
  file: string
  rows: [number, number]
  side: Side
  lines: [number, number]
  core: [number, number]
  reviewed: boolean
}
/** The ranges of a step. `alone`: it goes by its own mark, as it has no range or its code is outdated. */
export type StepMarks = { id: string; reviewed: boolean; alone: boolean; ranges: StepRange[] }
/** The Orca session that wrote a review. */
export type Session = {
  kind: 'chat' | 'terminal'
  chat?: string
  terminal?: string
  pane?: string
  worktree?: string
}
export type Feedback = {
  overall: string
  /** When the overall note was changed last; empty when that is not known. */
  overallUpdated: string
  comments: Comment[]
  tests: Record<string, TestEntry>
  reviewed: Record<string, Record<string, { diff: string; at: string }>>
  /** The marks on ranges as they are stored. `steps` has what they come to. */
  ranges?: RangeMark[]
  /** The ranges of each step in `diff`, and which are reviewed. */
  steps?: { diff: string; flows: { id: string; steps: StepMarks[] }[] }
  /** One for each version of a comment or failed test that was answered. */
  replies?: Reply[]
  /** Oldest first. */
  sends: Send[]
}

/** One review of `flow-review list --json`: the fields the pages use. */
export type ListedReview = Pick<Review, 'id' | 'title' | 'branch' | 'updated' | 'diff' | 'base'> & {
  comments: number
  /** No page has shown it. */
  new: boolean
  /** The last send of its comments. */
  send?: Pick<Send, 'id' | 'at' | 'to'>
  /** The review's repository, and its name when that is not the workspace's own. */
  root: string
  repo?: string
}
/** A request for a new review that has none yet, or for the update of the review `update` that is not
 * saved yet. `ended`: the agent finished its turn without a save. */
export type ListedRequest = {
  id: string
  update?: string
  root: string
  base: string
  /** What a range of commits ends at. */
  head?: string
  at: string
  to: SentTo
  ended?: boolean
  /** The name of its repository, when that is not the workspace's own. */
  repo?: string
}
/** `archived`: the reviews in the archive, which `reviews` leaves out. `problems`: a line for each
 * stored review of the workspace that could not be read. `gone`: the review that was asked about as
 * `shown` is not in the store any more. */
export type Listing = {
  reviews: ListedReview[]
  archived: ListedReview[]
  requests: ListedRequest[]
  problems: string[]
  gone?: true
}

/* New reviews and updates (frontends/orca/src/requests.ts). */

/** A git repository of a workspace (`flow-review repos`): `path` is its real folder, `at` that folder
 * as reached from the workspace, `name` how it is told apart, and `own` whether the workspace's
 * folder is in it. */
export type Repo = { path: string; at: string; name: string; own: boolean }

/** The branches of the workspace's repository, the default one first; `current` is null on a
 * detached HEAD. */
export type Branches = { current: string | null; default: string | null; branches: string[] }
/** `review.draft` opens the dialog: the id the request will take, its prompt, the workspace's
 * repositories and the branches of `repo`, the first of them. For the update of a review it has the
 * review's repository alone, and no branches. */
export type DraftInput = { root: string; update?: string }
export type DraftResult = Branches & {
  request: string
  prompt: string
  repos: Repo[]
  repo: string
}
/** `review.branches` answers the branches of `repo`, a repository of the workspace at `root`.
 * `review.compare` counts the files of it that differ from `base`, `HEAD` for the uncommitted
 * changes. With `head`, both are a branch or commit as the reader typed it, and only the commits from
 * one to the other count. */
export type CompareResult = { files: number }
/** `review.request` sends a request: for a new review of `repo`, compared as in `review.compare`, or for an update of the
 * review `update`, which takes one at a time. A failure means that nothing was sent. */
export type RequestInput = {
  root: string
  request: string
  target: SendInput['target']
  surface?: Surface
  extra?: string
} & ({ repo: string; base: string; head?: string; update?: undefined } | { update: string })
/** `review.board` answers the agent's state for each row of the list: by review id, for the last send
 * of its comments, and by request id. `ended`: nothing will be saved unless the agent is asked again. */
export type BoardResult = {
  reviews: Record<string, AgentState>
  requests: Record<string, AgentState | 'ended'>
}
