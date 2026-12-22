// The page <-> worker contract, declared once: ui/ and src/worker.ts both read it.
export {}

/** `review.openTab` opens the tab of the workspace at `root`, or of the focused one without it. */
export type OpenTabInput = { root?: string }
export type OpenTabResult = { opened: true; workspaceId: string }

/** What `review.here` answers: the focused workspace's folder, as the tab's placeholder names it.
 * Null when no workspace is focused, or when `refused` says why it can have no reviews. */
export type HereResult = { root: string | null; refused?: string }

/* What the tab and the sidebar both show (src/shown.ts). */

/** The review, flow, step and file on screen. */
export type Selection = {
  review: string
  /** The workspace's newest review when this was picked, as `<id> <updated>`. A newer one takes over. */
  newest: string
  flow: string | null
  step: string | null
  file: string | null
  /** The step's reference the reader went to, counted from 0. */
  ref: number | null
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

/** Posted to the pages: what `root` shows now. */
export type ShownPost = { root: string; shown: Shown }
/** Posted to the pages: a tab of `root` that is in view answers with `review.seen` and `ask`. */
export type WhoPost = { root: string; ask: number }
export type SeenInput = { ask: number }

/** One part of a JSON document in UTF-8. Orca caps an answer at 1 MiB, so `data` is base64 of at
 * most `PART_BYTES` (src/reviews.ts) of it: a cut can fall anywhere, inside a line or a character.
 * Every part of one `version` belongs together. Asking for a part of a version the worker no longer
 * has fails with the code `conflict`: start again from part 0. */
export type Part = { version: string; parts: number; data: string }

/** The requests that read reviews, and what each part's document holds once joined. */
export type ReadRequests = {
  /** A `Listing`: the reviews of the workspace at `root`. */
  'review.list': { root: string }
  /** A `Review`. */
  'review.show': { id: string }
  /** `Row[]`: one file of a stored diff. `rows` is the name the file list gives it. Fails with
   * `conflict` when an update has removed the diff. */
  'review.rows': { id: string; diff: string; rows: string }
}
/** `part` counts from 0, and part 0 takes no version. */
export type PartInput = { part: number; version?: string }

/** The regular question of a page in view. `mine` is what it shows, so a worker that started again
 * learns it. `hidden` says the page is going out of view. */
export type StampInput = {
  on: 'tab' | 'sidebar'
  root: string | null
  mine?: Shown | null
  hidden?: boolean
}
/** `stamp` changes with any review of the store. `shown` is what the page should show. `sidebar`
 * tells whether the review panel is in view, null while the worker cannot know. */
export type StampResult = { stamp: string; shown: Shown | null; sidebar: boolean | null }

/** `review.openFile` opens line `line` of a file of review `id` in Orca's editor. */
export type OpenFileInput = { id: string; path: string; line: number }
export type OpenFileResult = { opened: true }

/* The stored review, as docs/store.md describes it. */

export type Side = 'new' | 'old'
export type Ref = { file: string; lines: [number, number]; side: Side }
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
  coverage: { changed: number; inFlows: number; leftOut: Ref[] }
  overview: { source?: string; built: string[]; requirements: Requirement[] }
  flows: Flow[]
  files: FileEntry[]
}

/** One review of `flow-review list --json`: the fields the pages use. */
export type ListedReview = Pick<Review, 'id' | 'title' | 'branch' | 'updated' | 'diff'>
/** `problems`: a line for each stored review that could not be read, of any workspace. */
export type Listing = { reviews: ListedReview[]; problems: string[] }
