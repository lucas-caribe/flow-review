// The review tab (a custom editor for files named "Flow Review"): the reviews of the workspace its
// file names, with the files and the diff. The flows are in the sidebar (frontends/orca/ui/sidebar.ts), and
// frontends/orca/ui/follow.ts keeps both on the same step. The markup comes from frontends/orca/ui/panes.ts and frontends/orca/ui/diff.ts; this
// file puts it on the page and answers the keyboard and the pointer.
import type {
  AgentInput,
  AgentPost,
  At,
  Comment,
  FileEntry,
  OpenFileInput,
  Review,
  Row,
  ShowAgentResult,
  StepRange,
} from '../src/protocol'
import { createAskDialog, RECEIPT_MS } from './asking'
import { createBoard } from './board'
import { reconcile, setHtml, setValue, type Card } from './cards'
import { byFile, contextOf, isCurrent, linesLabel, outdatedOf, placeComments } from './comments'
import {
  bareEnds,
  columns,
  headOf,
  headsOf,
  isNote,
  itemAt,
  itemOfRow,
  itemsHtml,
  itemsOf,
  LINE_MAX,
  noRows,
  rulerHtml,
  stack,
  type Drawn,
  type Items,
  type Marked,
  type Note,
  type RangeCheck,
} from './diff'
import type { EditDraft } from './feedback'
import { createFollower, type Cause, type Follower, type Where } from './follow'
import { createMenus } from './menu'
import { backdropCloses, modalKey, pagingKey, trapTab } from './modal'
import {
  baseName,
  count,
  filesOf,
  inRanges,
  joined,
  openLines,
  placeAgain,
  rangesIn,
  refRanges,
  rowOfLine,
  type Range,
} from './model'
import {
  $,
  ask,
  attr,
  fillIcons,
  follow,
  hidden,
  inField,
  keepingFocus,
  rangesOf,
  say,
  sayStep,
  toggleMark,
  toggleRange,
  toggleRanges,
  walkKey,
} from './page'
import * as panes from './panes'
import {
  atRange,
  fileMarkName,
  fileMarks,
  keyOf,
  linesText,
  marking,
  markInView,
  rangeName,
  stepMarks,
  type FileMark,
} from './ranges'
import {
  agentHtml,
  canSend,
  createAgentWatch,
  createSender,
  doubtful,
  followed,
  noteSent,
  sendButtonHtml,
  sendParts,
  wasSent,
  fromPage,
} from './send'
import { isFinished, messageOf, STALE, type State } from './session'
import {
  commentHtml,
  editorHtml,
  entryHtml,
  fileGroupHtml,
  noCommentsHtml,
  OUTDATED_ROWS,
  sentTag,
  statusHtml,
} from './sheets'
import { repliesHtml } from './replies'
import { createWatch } from './stale'
import { staleHtml, updateOf } from './update'
import { footHtml, needsReading, pickerMenu, receiptFootHtml, receiptHtml } from './target'
import { treeOf, treeRows, type Folder } from './tree'
import { followTypography, ROW_HEIGHT } from './typography'
import { errorHtml, goneHtml, noReviewsHtml } from './view'

/** Items drawn past each edge of the view. */
const OVERSCAN = 30
/** While text is selected, up to this many drawn items stay, so the selection is not cut. */
const HELD = 3000
/** A file that takes longer than this to load shows its skeleton. */
const SLOW_MS = 150

fillIcons()

const code = $('code')
const space = $('code-space')
const lines = $('code-rows')
// Before the page's own key handlers: a Tab that leaves a menu goes on from its button.
const menus = createMenus()

let here: Follower | null = null
let review: Review | null = null
let tree: Folder | null = null
let place: Readonly<Where> = { flow: null, step: null, file: null, ref: null, at: null }
let only = false
const closed = new Set<string>()
let treeTab: string | null = null
let height = { row: ROW_HEIGHT, bar: 24 }

const fileAt = (path: string | null): FileEntry | undefined =>
  review?.files.find((f) => f.path === path)

/* The code: only the items in view are in the page. */

type Loaded = {
  rows: Row[]
  lines: Int32Array
  ends: Drawn['ends']
  width: string
  /** The rows of each flow in this file, by flow, and those of all of them. */
  marks: Map<string, Marked[]>
  keep: Range[]
  /** Folds the reader opened. */
  opened: Range[]
  /** The boxes under its lines, and what names them and their places. */
  notes: Omit<Note, 'height'>[]
  noted: string
  /** The first rows of the ranges in this file, as they were last taken into `marks`. */
  ranged: string
  /** Where each comment of the file is, worked out for this list of them. */
  placed?: { of: readonly Comment[]; at: Map<string, Range> }
  /** The items and the ruler's marks for each flow, kept while the reader goes through its steps. */
  laid: Map<string, { items: Items; ruler: string; tall: number }>
}
const loaded = new Map<string, Loaded>()
let drawn: Drawn | null = null
let from = 0
let to = 0
/** The blocks the bracket keys go through, and the one they are on. */
let blocks: number[] = []
let block = 0

function prepare(file: FileEntry, rows: Row[]): Loaded {
  const marks = new Map<string, Marked[]>()
  for (const v of here!.views) {
    const found = v.steps.flatMap((s, i): Marked[] => {
      if (!s.refs.some((r) => r.file === file.path)) return []
      const ranges = rangesIn(v, s, rows, file.path)
      return ranges.length ? [{ step: s, number: i + 1, ranges }] : []
    })
    marks.set(v.id, found)
  }
  const cols = columns(rows)
  // Room for a note after the longest line (`row-note`).
  const notes = file.noFinalNewline.length > 0 || rows.some((r) => r[3].length > LINE_MAX)
  return {
    rows,
    marks,
    lines: openLines(rows),
    ends: bareEnds(file, rows),
    keep: joined([...marks.values()].flat().flatMap((m) => m.ranges)),
    width: `calc(${cols}ch + ${notes ? 280 : 24}px)`,
    opened: [],
    notes: [],
    noted: '',
    ranged: '',
    laid: new Map(),
  }
}

/** Takes the ranges of the steps into the marks of a file, whose headings go over them. True when they
 * differ from the last ones. */
function setStarts(l: Loaded, path: string): boolean {
  const data = here?.feedback.data ?? null
  if (!review || !data) return false
  const found = [...l.marks].flatMap(([flow, marks]) =>
    marks.map((m) => {
      const ranges = stepMarks(data, review!, flow, m.step.id)?.ranges ?? []
      return { m, starts: ranges.filter((r) => r.file === path).map((r) => r.rows[0]) }
    }),
  )
  const named = found.map((f) => f.starts.join()).join(' ')
  if (named === l.ranged) return false
  for (const { m, starts } of found) m.starts = starts
  l.ranged = named
  l.laid.clear()
  return true
}
/** The checks on the headings of the selected step in a file. */
function checksIn(path: string): Map<number, RangeCheck> {
  const checks = rangesOf(here).map((r, n) => ({ r, n }))
  return new Map(
    checks
      .filter(({ r }) => r.file === path)
      .map(({ r, n }) => [
        r.rows[0],
        { n, lines: linesText(r), name: rangeName(r), on: r.reviewed },
      ]),
  )
}
/** Draws the checks in view again, without drawing the code. */
function markChecks(): void {
  if (!drawn) return
  const checks = checksIn(drawn.file.path)
  const was = drawn.checks ?? new Map<number, RangeCheck>()
  drawn.checks = checks
  const { items } = drawn
  for (const el of [...lines.children]) {
    const at = Number((el as HTMLElement).dataset.item)
    const n = items.at[at]
    const bar = n < 0 ? items.bars[-1 - n] : null
    if (bar?.kind !== 'step' || checks.get(bar.row)?.on === was.get(bar.row)?.on) continue
    keepingFocus(() => (el.outerHTML = itemsHtml(drawn!, at, at + 1)))
  }
}

function paint(all = false): void {
  if (!drawn || !code.clientHeight) return
  const { items } = drawn
  const n = items.at.length
  const top = code.scrollTop
  const first = itemAt(items, top)
  const last = Math.min(n, itemAt(items, top + code.clientHeight) + 1)
  const near = OVERSCAN / 2
  if (!all && first - near >= from && last + near <= to) return
  if (!all && first >= from && last <= to && (from === 0 || first - from >= near) && to === n)
    return
  let a = Math.max(0, first - OVERSCAN)
  let b = Math.min(n, last + OVERSCAN)
  const overlaps = !all && a < to && b > from
  const selected = getSelection()
  const holding =
    !all &&
    !!selected &&
    !selected.isCollapsed &&
    lines.contains(selected.anchorNode) &&
    Math.max(b, to) - Math.min(a, from) <= HELD
  if (holding) {
    a = Math.min(a, from)
    b = Math.max(b, to)
  }
  if (overlaps || holding) {
    // Rows that stay are not drawn again, so a selection in them survives the scroll.
    for (let i = from; i < Math.min(a, to); i++) lines.firstElementChild?.remove()
    for (let i = to; i > Math.max(b, from); i--) lines.lastElementChild?.remove()
    if (a < from) lines.insertAdjacentHTML('afterbegin', itemsHtml(drawn, a, from))
    if (b > to) lines.insertAdjacentHTML('beforeend', itemsHtml(drawn, to, b))
  } else lines.innerHTML = itemsHtml(drawn, a, b)
  from = a
  to = b
  lines.style.top = `${items.top[a]}px`
  describeActive()
}

function describeActive(): void {
  if (drawn && drawn.active >= from && drawn.active < to)
    code.setAttribute('aria-activedescendant', `item-${drawn.active}`)
  else code.removeAttribute('aria-activedescendant')
}

/** Goes there at once: the reader waits for the lines, and a glide to them takes half a second. */
function scrollTo(top: number): void {
  code.scrollTo({ top, behavior: 'instant' })
  paint()
}
/** Scrolls item `at` near the top, with its headings and a few lines over it. */
const scrollToItem = (at: number) =>
  scrollTo(Math.max(0, drawn!.items.top[headOf(drawn!.items, at)] - height.row * 3))

function setActive(at: number, reveal = false): void {
  if (!drawn) return
  code.classList.remove('is-led')
  const { items } = drawn
  $(`item-${drawn.active}`)?.classList.remove('is-active')
  const by = at < drawn.active ? -1 : 1
  let next = Math.max(0, Math.min(items.at.length - 1, at))
  // The keyboard goes past a comment's box: Tab reaches what is in it.
  while (isNote(items, next) && items.at[next + by] !== undefined) next += by
  while (isNote(items, next) && next > 0) next--
  drawn.active = next
  if (reveal) {
    const top = items.top[drawn.active]
    const bottom = items.top[drawn.active + 1]
    if (top < code.scrollTop) scrollTo(top)
    else if (bottom > code.scrollTop + code.clientHeight) scrollTo(bottom - code.clientHeight)
  }
  $(`item-${drawn.active}`)?.classList.add('is-active')
  describeActive()
}

/** The row an item shows, the first one of a fold. */
function rowOf(items: Drawn['items'], at: number): number {
  const n = items.at[at]
  if (n >= 0) return n
  const bar = items.bars[-1 - n]
  return bar.kind === 'fold' ? bar.rows[0] : bar.row
}

/** Where the reader is in the code: the row at the top and how far it is scrolled past, and the row
 * the keyboard is on. */
type Anchor = {
  path: string
  rows: readonly Row[]
  top: number
  past: number
  active: number
  left: number
}
function anchorNow(): Anchor | null {
  if (!drawn) return null
  const at = itemAt(drawn.items, code.scrollTop)
  return {
    path: drawn.file.path,
    rows: drawn.rows,
    top: rowOf(drawn.items, at),
    past: code.scrollTop - drawn.items.top[itemOfRow(drawn.items, rowOf(drawn.items, at))],
    active: rowOf(drawn.items, drawn.active),
    left: code.scrollLeft,
  }
}

/** Where a drawing of a file puts the reader: at the selected step's lines, at the flow's, at a row,
 * or where they were. */
type Target = 'step' | 'flow' | 'top' | number | Anchor

/* The boxes under the lines: the comments of the file and the one being written. They are not rows,
   which come and go with the scroll: each stays in the page while its file is shown, over a gap of its
   height in the items. */

const noteBox = $('code-notes')
const heights = new Map<string, number>()
/** A box before it is measured. */
const NOTE_HEIGHT = 96
/** The comment the reader asked to delete. */
let confirming: string | null = null

const fileOpens = (path: string) => {
  const file = fileAt(path)
  return !!file && file.status !== 'deleted'
}
const isSent = (c: Comment) => {
  const data = here?.feedback.data
  return !!data && wasSent(data, 'comments', c.id, c)
}
const commentById = (id: string) => here?.feedback.data?.comments.find((c) => c.id === id)

function placesIn(l: Loaded, path: string): Map<string, Range> {
  const all = here?.feedback.data?.comments
  if (!all) return new Map()
  if (l.placed?.of !== all)
    l.placed = {
      of: all,
      at: placeComments(
        l.rows,
        all.filter((c) => c.file === path && isCurrent(c, review)),
      ),
    }
  return l.placed.at
}

/** The rows of the comment being written, when it is on this file. One whose code was not found in
 * the present diff has none. */
function draftRange(l: Loaded, path: string): Range | null {
  const draft = here?.feedback.draft
  if (!draft || draft.file !== path || draft.diff !== review?.diff) return null
  // Its flow or step can be gone from a review that was updated with the same code.
  const step = here!.views.find((v) => v.id === draft.flow)?.steps.find((s) => s.id === draft.step)
  if (draft.flow && !step) {
    const context = contextOf(
      here!.views,
      l.marks,
      [draft.first, draft.last],
      place.flow,
      place.step,
    )
    Object.assign(draft, { flow: context?.flow, step: context?.step })
  }
  return [draft.first, draft.last]
}

function notesOf(l: Loaded, path: string): Omit<Note, 'height'>[] {
  const places = placesIn(l, path)
  const out = (here?.feedback.data?.comments ?? []).flatMap((c) => {
    const at = places.get(c.id)
    return at ? [{ key: `c:${c.id}`, from: at[0], to: at[1] }] : []
  })
  const draft = draftRange(l, path)
  if (draft) out.push({ key: 'draft', from: draft[0], to: draft[1] })
  return out.sort((a, b) => a.to - b.to)
}
function setNotes(l: Loaded, path: string): boolean {
  const notes = notesOf(l, path)
  const named = notes.map((n) => `${n.key} ${n.from} ${n.to}`).join()
  if (named === l.noted) return false
  l.notes = notes
  l.noted = named
  l.laid.clear()
  return true
}

/* The boxes themselves, here and in the lists. */

/** What a box to write in shows: its text, whether it can be saved and why not. */
function patchEditor(
  el: HTMLElement,
  draft: { text: string; saving: boolean; error: string | null },
  where: string,
  blocked = '',
  replies = '',
): void {
  const input = el.querySelector('textarea')!
  setHtml(el.querySelector('.note-replies')!, replies)
  const label = el.querySelector('.is-editing .note-where')!
  if (label.textContent !== where) label.textContent = where
  input.setAttribute('aria-label', `Comment, ${where}`)
  setValue(input, draft.text)
  input.readOnly = draft.saving
  el.querySelector<HTMLButtonElement>('[data-act="save"]')!.disabled =
    draft.saving || !!blocked || !draft.text.trim()
  const problem = el.querySelector<HTMLElement>('.note-problem')!
  const said = blocked || (draft.error ? `Not saved: ${draft.error}` : '')
  problem.hidden = !said
  if (problem.textContent !== said) problem.textContent = said
}
/** What agents answered to a comment. An edit that is not saved is still the version it was. */
const repliesTo = (c: Comment): string => {
  const data = here?.feedback.data
  return data ? repliesHtml(data, 'comment', c.id, commentById(c.id)?.updated ?? c.updated) : ''
}
const whereOf = (c: Comment) => `${c.file} ${linesLabel(c.code)}`
const editCard = (key: string, edit: EditDraft, blocked = ''): Card => ({
  key,
  html: `<div class="note-in" role="gridcell">${editorHtml(edit.comment.id, 'Save')}</div>`,
  patch: (el) =>
    patchEditor(
      el,
      edit,
      // Under its lines the file needs no name.
      key.startsWith('c:')
        ? `Edit comment on ${linesLabel((commentById(edit.comment.id) ?? edit.comment).code)}`
        : whereOf(edit.comment),
      blocked,
      repliesTo(edit.comment),
    ),
})
function draftCard(blocked = ''): Card {
  const draft = here!.feedback.draft!
  const where = blocked ? `${draft.file} ${linesLabel(draft.code)}` : linesLabel(draft.code)
  return {
    key: 'draft',
    html: `<div class="note-in" role="gridcell">${editorHtml('new', 'Comment')}</div>`,
    patch: (el) => patchEditor(el, draft, `Comment on ${where}`, blocked),
  }
}

function noteCard(key: string): Card {
  if (key === 'draft') return draftCard()
  const comment = commentById(key.slice(2))!
  const edit = here!.feedback.edits.get(comment.id)
  if (edit) return editCard(key, edit)
  const marks = {
    open: fileOpens(comment.file),
    confirming: confirming === comment.id,
    sent: isSent(comment),
  }
  return {
    key,
    html: `<div class="note-in" role="gridcell">${commentHtml(comment, marks, repliesTo(comment))}</div>`,
  }
}

const sizes = new ResizeObserver((entries) => {
  let changed = false
  for (const { target } of entries) {
    const { card } = (target as HTMLElement).dataset
    const tall = (target as HTMLElement).offsetHeight
    if (card && tall && heights.get(card) !== tall) {
      heights.set(card, tall)
      changed = true
    }
  }
  if (changed) relayout()
})

function drawNotes(l: Loaded): void {
  const cards = l.notes.map((n) => noteCard(n.key))
  for (const el of reconcile(noteBox, cards)) {
    el.className = 'code-note'
    el.setAttribute('role', 'row')
    sizes.observe(el)
    if (el.offsetHeight) heights.set(el.dataset.card!, el.offsetHeight)
  }
}
function placeNotes(): void {
  if (!drawn) return
  const { items } = drawn
  const boxes = new Map(
    [...noteBox.children].map((el) => [(el as HTMLElement).dataset.card, el as HTMLElement]),
  )
  items.at.forEach((n, i) => {
    const bar = n < 0 ? items.bars[-1 - n] : null
    if (bar?.kind !== 'note') return
    const box = boxes.get(bar.key)
    if (box) box.style.top = `${items.top[i]}px`
  })
}
/** Takes the boxes' heights into `items`; true when one differs. */
function measure(items: Items): boolean {
  let changed = false
  for (const bar of items.bars) {
    if (bar.kind !== 'note') continue
    const tall = heights.get(bar.key) ?? NOTE_HEIGHT
    changed ||= bar.height !== tall
    bar.height = tall
  }
  if (changed) stack(items, height)
  return changed
}
/** A box changed its height: what is under it moves, and the reader stays where they were. */
function relayout(): void {
  if (!drawn || !code.clientHeight) return
  const { items } = drawn
  const at = itemAt(items, code.scrollTop)
  const past = code.scrollTop - items.top[at]
  if (!measure(items)) return placeNotes()
  space.style.height = `${items.top[items.at.length] + 24}px`
  for (const gap of lines.querySelectorAll<HTMLElement>('.note-gap'))
    gap.style.height = `${items.top[Number(gap.dataset.item) + 1] - items.top[Number(gap.dataset.item)]}px`
  lines.style.top = `${items.top[from]}px`
  placeNotes()
  const top = items.top[at] + past
  if (Math.abs(code.scrollTop - top) >= 1) code.scrollTop = top
  paint()
  const laid = loaded.get(drawn.file.path)?.laid.get(place.flow ?? '')
  if (laid) laid.tall = -1
  drawRuler(false)
}

function laidOut(l: Loaded) {
  const id = place.flow ?? ''
  const tall = code.clientHeight
  let laid = l.laid.get(id)
  if (!laid) {
    const marks = l.marks.get(id) ?? []
    const notes = l.notes.map((n) => ({ ...n, height: heights.get(n.key) ?? NOTE_HEIGHT }))
    const items = itemsOf(l.rows, [...l.keep, ...l.opened], marks, height, notes)
    laid = { items, ruler: '', tall: -1 }
    l.laid.set(id, laid)
  } else if (measure(laid.items)) laid.tall = -1
  if (laid.tall !== tall) {
    const { items } = laid
    const marks = l.marks.get(id) ?? []
    laid.ruler = rulerHtml({ rows: l.rows, items, marks, selected: null }, tall, 'file')
    laid.tall = tall
  }
  return laid
}
function openRows(l: Loaded, rows: Range): void {
  l.opened.push(rows)
  l.laid.clear()
}
let rulerNow = ''
function drawRuler(fresh = true): void {
  const l = drawn && loaded.get(drawn.file.path)
  const ruler = l && (fresh || drawn) ? laidOut(l).ruler : ''
  if (ruler !== rulerNow) $('ruler-file').innerHTML = rulerNow = ruler
  $('ruler-step').innerHTML = drawn ? rulerHtml(drawn, code.clientHeight, 'step') : ''
}

function showRows(file: FileEntry, l: Loaded, target: Target): void {
  $('code-none').hidden = true
  code.hidden = false
  code.style.setProperty('--view-width', `${code.clientWidth}px`)
  setStarts(l, file.path)
  setNotes(l, file.path)
  drawNotes(l)
  // A reader going to a comment lands on its lines.
  const wanted = going ? placesIn(l, file.path).get(going) : undefined
  if (wanted) {
    target = wanted[0]
    going = null
  }
  const v = here?.view
  const marks = l.marks.get(place.flow ?? '') ?? []
  let first = 0
  if (typeof target === 'object') {
    first = target.rows === l.rows ? target.top : placeAgain(target.rows, target.top, l.rows)
    if (target.rows !== l.rows) movePick(target.rows, l.rows)
  }
  let { items } = laidOut(l)
  const top = items.at[itemOfRow(items, first)]
  if (typeof target === 'object' && target.rows !== l.rows && top < 0) {
    // The line at the top stays in view even where the new version folds it.
    openRows(l, [first, first])
    items = laidOut(l).items
  }
  drawn = {
    file,
    rows: l.rows,
    lines: l.lines,
    ends: l.ends,
    items,
    view: v,
    marks,
    selected: place.step,
    active: 0,
    picked: picking() ?? draftRange(l, file.path),
    checks: checksIn(file.path),
  }
  const step = marks.find((m) => m.step.id === place.step)
  const chosen = step?.ranges
  const held = joined(marks.flatMap((m) => m.ranges))
  blocks = step ? headsOf(step) : (held.length ? held : l.keep).map((r) => r[0])
  if (!blocks.length) blocks = firstRows(l.rows)
  block = 0

  space.style.height = `${items.top[items.at.length] + 24}px`
  space.style.minWidth = `calc(var(--gutter) + ${l.width})`
  code.setAttribute('aria-rowcount', String(items.at.length))
  code.setAttribute('aria-label', `Code of ${file.path}`)
  drawRuler()
  placeNotes()

  if (typeof target === 'object') {
    const same = target.rows === l.rows
    const row = same ? target.active : placeAgain(target.rows, target.active, l.rows)
    drawn.active = itemOfRow(items, row)
    code.scrollTop = items.top[itemOfRow(items, first)] + target.past
    code.scrollLeft = target.left
    paint(true)
    return
  }
  const row =
    typeof target === 'number'
      ? target
      : target === 'step' || target === 'flow'
        ? (chosen?.[0]?.[0] ?? (target === 'flow' ? held[0]?.[0] : undefined))
        : undefined
  if (row === undefined) {
    code.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    paint(true)
    return
  }
  drawn.active = itemOfRow(items, row)
  paint(true)
  if (typeof target !== 'number') code.scrollLeft = 0
  scrollToItem(drawn.active)
}

/** The first row of each run of changes. */
function firstRows(rows: readonly Row[]): number[] {
  const out: number[] = []
  rows.forEach((r, i) => {
    if (r[0] !== ' ' && (i === 0 || rows[i - 1][0] === ' ')) out.push(i)
  })
  return out
}

/** Shows `html` where the code would be. */
function showInstead(html: string): void {
  drawn = null
  reconcile(noteBox, [])
  code.hidden = true
  drawRuler()
  $('code-none').hidden = false
  $('code-none').innerHTML = html
}
const noteHtml = (text: string) => `<div class="empty"><p class="empty-title">${text}</p></div>`

/** Where to put the reader once the code is in view again. */
let waiting: Target | null = null
let opening = 0
async function drawFile(target: Target): Promise<void> {
  const mine = ++opening
  if (tabView !== 'code') {
    waiting = target
    return
  }
  const file = fileAt(place.file)
  drawFileHead()
  if (!file) return showInstead(noteHtml('This review has no files.'))
  if (!file.rows) return showInstead(noteHtml(noRows(file)))
  const has = loaded.get(file.path)
  if (has) return showRows(file, has, target)
  // A file read again after an update stays until its new rows are here.
  const slow = setTimeout(() => {
    if (drawn?.file.path !== file.path) showInstead(panes.codeSkeletonHtml())
  }, SLOW_MS)
  try {
    const rows = await here!.rows(file)
    if (mine !== opening) return
    const l = prepare(file, rows)
    loaded.set(file.path, l)
    showRows(file, l, target)
    drawDrafts()
  } catch (e) {
    if (mine === opening && messageOf(e) !== STALE) showInstead(errorHtml(messageOf(e), 'retry'))
  } finally {
    clearTimeout(slow)
  }
}

const outdatedHere = (file: FileEntry | undefined): Comment[] =>
  file && review ? outdatedOf(here?.feedback.data?.comments ?? [], review, file) : []
function drawFileHead(): void {
  const file = fileAt(place.file)
  const html = file
    ? panes.fileHeadHtml(file, outdatedHere(file).length, marksOfFiles().get(file.path))
    : ''
  keepingFocus(() => setHtml($('file-head'), html))
}

/** Draws the code again after its items changed (a fold, the font), with the view where it is. */
function redrawCode(): void {
  if (tabView !== 'code') return
  const l = drawn && loaded.get(drawn.file.path)
  const anchor = anchorNow()
  if (drawn && l && anchor) showRows(drawn.file, l, anchor)
}

/* The other panes. */

/** What the checks of the files stand for, by the selected step. */
const marksOfFiles = (): Map<string, FileMark> =>
  review && here ? fileMarks(here.feedback.data, review, place.flow, place.step) : new Map()
function toggleFile(path: string | null): void {
  const mark = path && marksOfFiles().get(path)
  if (mark) toggleRanges(here!, mark.ranges, fileMarkName(path, mark))
}

function drawTree(): void {
  if (!tree || !review) return
  const v = here?.view
  const steps = new Map<string, number>()
  for (const s of v?.steps ?? []) for (const p of filesOf(s)) steps.set(p, (steps.get(p) ?? 0) + 1)
  const s = here?.step
  const rows = treeRows(tree, closed, new Set(steps.keys()), only && !!v)
  const paths = rows.map((r) => (r.kind === 'folder' ? r.folder.path : r.file.path))
  if (!treeTab || !paths.includes(treeTab))
    treeTab = place.file && paths.includes(place.file) ? place.file : (paths[0] ?? null)
  const marks = {
    view: v,
    steps,
    chosen: new Set(s ? filesOf(s) : []),
    current: place.file,
    tab: treeTab,
    marks: marksOfFiles(),
  }
  treeOn = treeMarked()
  keepingFocus(() => ($('tree').innerHTML = panes.treeHtml(rows, marks)))
}

/** What the checks of the tree were drawn for. */
let treeOn: readonly unknown[] = []
const treeMarked = () => [here?.feedback.data?.steps, place.flow, place.step]
/** Draws the checks of the tree again when they can differ, and nothing else of it. */
function checkTree(): void {
  const now = treeMarked()
  if (now.every((x, i) => x === treeOn[i])) return
  treeOn = now
  const marks = marksOfFiles()
  keepingFocus(() => {
    for (const el of $('tree').querySelectorAll<HTMLElement>('[data-file]')) {
      const { file = '', said } = el.dataset
      const check = panes.fileCheck(file, marks.get(file))
      setHtml(el.querySelector('.tr-check')!, check.html)
      el.setAttribute('aria-label', [said, check.said].filter(Boolean).join(', '))
    }
  })
}

/** Moves the marks of the tree to the selected step and file, without drawing it again. */
function markTree(): void {
  const s = here?.step
  const chosen = new Set(s ? filesOf(s) : [])
  for (const el of $('tree').querySelectorAll<HTMLElement>('[data-file]')) {
    const path = el.dataset.file!
    el.classList.toggle('is-chosen', chosen.has(path))
    const on = path === place.file
    if (on !== (el.getAttribute('aria-selected') === 'true')) {
      el.setAttribute('aria-selected', String(on))
      if (on) el.scrollIntoView({ block: 'nearest' })
    }
  }
  checkTree()
}

/** The line over the code, and the color of the selected flow. */
function drawWalk(): void {
  const v = here?.view
  $('review').className =
    $('review').className.replace(/ ?\bflow-\d\b/g, '') + ` ${panes.flowClass(v)}`
  const panel = here?.sidebar === false
  const data = here?.feedback.data
  const mark =
    data && review && v && here?.step ? marking(data, review, v.id, here.step.id) : undefined
  keepingFocus(() =>
    setHtml(
      $('walk'),
      panes.walkHtml(here?.views ?? [], v, here?.step, panel, mark, rangesOf(here)),
    ),
  )
  menus.sync()
}

/* The views of the tab: the code and the comments. */

let tabView: panes.TabView = 'code'
/** Where the reader was in the code when they left it. */
let kept: Anchor | null = null
/** The comment to land on. */
let going: string | null = null

function drawHead(): void {
  const state = here?.state
  if (!state?.review || !review) return
  const data = here!.feedback.data
  const tabs = { on: tabView, comments: data?.comments.length ?? 0 }
  const time = panes.timeText(state.review.updated)
  const repo = state.list.find((r) => r.id === state.review!.id)?.repo
  const last = followed(data)
  const toAgent = `${last ? agentHtml(last, agentWatch.state) : ''}${sendButtonHtml(data)}`
  keepingFocus(() => setHtml($('head'), panes.headHtml(state.review!, time, tabs, toAgent, repo)))
  menus.sync()
}

function showView(): void {
  const none = !review
  $('review').hidden = none || tabView !== 'code'
  $('comments-view').hidden = none || tabView !== 'comments'
}

/** `restore`: put the code back where the reader left it; else the caller places it. */
function setView(next: panes.TabView, restore = true): void {
  if (next === tabView) return
  if (tabView === 'code') {
    kept = anchorNow()
    pick = null
    closeOutdated()
    hidePickButton()
  } else void here?.feedback.flush()
  tabView = next
  confirming = null
  showView()
  drawHead()
  if (next !== 'code') return drawComments()
  const target = waiting ?? (kept && kept.path === place.file ? kept : 'step')
  waiting = null
  if (restore) void drawFile(target)
  drawDrafts()
  syncFiles()
}

/** The comments and drafts that have no place in the code on screen. */
function drawDrafts(): void {
  const feedback = here?.feedback
  if (!feedback || !review) return
  const cards: Card[] = []
  if (feedback.draft && feedback.draft.diff !== review.diff)
    cards.push(draftCard('These lines changed. Select lines again to move this comment to them.'))
  // The dialog has the edits of the comments it lists.
  const listed = new Set(outdatedShown.map((c) => c.id))
  cards.push(...strayEdits((c) => !c || (!isCurrent(c, review) && !listed.has(c.id))))
  reconcile($('drafts'), cards)
}
/** The edits of comments that `without` says have no box of their own. */
function strayEdits(without: (now: Comment | undefined) => boolean): Card[] {
  const feedback = here!.feedback
  if (!feedback.data) return []
  return [...feedback.edits].flatMap(([id, edit]) => {
    const now = commentById(id)
    if (!without(now)) return []
    const gone = now
      ? ''
      : 'This comment was removed, so it cannot be saved. Copy the text to keep it.'
    return [editCard(`e:${id}`, edit, gone)]
  })
}

/** A comment with its code, as the Comments view and the outdated ones' dialog list it. */
function entryCard(c: Comment, rows?: number): Card {
  const edit = here!.feedback.edits.get(c.id)
  const current = isCurrent(c, review)
  const marks = {
    // An outdated comment's lines are not those of the file any more.
    open: current && fileOpens(c.file),
    confirming: confirming === c.id,
    sent: isSent(c),
    current,
    rows,
  }
  return {
    key: `c:${c.id}`,
    html: entryHtml(c, marks, edit ? editorHtml(c.id, 'Save') : '', repliesTo(c)),
    patch: edit && ((el) => patchEditor(el, edit, whereOf(c), '', repliesTo(c))),
  }
}

function drawComments(): void {
  const feedback = here!.feedback
  const data = feedback.data
  const field = feedback.field({ kind: 'overall' })
  setValue($<HTMLTextAreaElement>('overall'), field.value)
  $<HTMLTextAreaElement>('overall').readOnly = !data
  setHtml($('overall-state'), statusHtml(field))
  const noted = !!data && noteSent(data) && field.status === 'saved'
  setHtml($('overall-sent'), noted ? sentTag() : '')
  if (!data) return void reconcile($('comment-list'), [])
  reconcile(
    $('list-drafts'),
    strayEdits((c) => !c),
  )
  const cards = byFile(data.comments).flatMap(([file, comments]): Card[] => [
    { key: `file:${file}`, html: fileGroupHtml(file) },
    ...comments.map((c) => entryCard(c)),
  ])
  reconcile($('comment-list'), cards.length ? cards : [{ key: 'none', html: noCommentsHtml() }])
}

/** Runs `draw`, and gives the focus back to the draft that had it when its box was made anew. */
function keepingDraft(draw: () => void): void {
  const was = document.activeElement
  const name = was instanceof HTMLTextAreaElement ? was.dataset.draft : undefined
  const at = name
    ? [(was as HTMLTextAreaElement).selectionStart, (was as HTMLTextAreaElement).selectionEnd]
    : []
  draw()
  if (!name || was!.isConnected) return
  const next = inView(`textarea[data-draft="${CSS.escape(name)}"]`) as HTMLTextAreaElement | null
  next?.focus({ preventScroll: true })
  next?.setSelectionRange(at[0], at[1])
}
const inView = (selector: string) =>
  [
    ...(outdatedShown.length ? $('outdated') : document).querySelectorAll<HTMLElement>(selector),
  ].find((el) => el.offsetParent) ?? null

/* The outdated comments of the file on screen, in a dialog: they have no line of the code to be
   under. */

let outdatedShown: Comment[] = []
function drawOutdated(): void {
  if (!outdatedShown.length) return
  outdatedShown = outdatedHere(fileAt(place.file))
  if (tabView !== 'code' || !outdatedShown.length) return closeOutdated()
  $('outdated-title').textContent =
    `${count(outdatedShown.length, 'outdated comment')} on ${baseName(place.file!)}`
  reconcile(
    $('outdated-list'),
    outdatedShown.map((c) => entryCard(c, OUTDATED_ROWS)),
  )
}
function openOutdated(): void {
  outdatedShown = outdatedHere(fileAt(place.file))
  if (!outdatedShown.length) return
  confirming = null
  $('outdated').hidden = false
  drawOutdated()
  drawDrafts()
  $('outdated-body').scrollTop = 0
  $('outdated-box').focus({ preventScroll: true })
}
/** A text being edited stays: it is over the code while the dialog is closed. */
function closeOutdated(): void {
  if ($('outdated').hidden) return
  const held = $('outdated').contains(document.activeElement)
  outdatedShown = []
  confirming = null
  $('outdated').hidden = true
  reconcile($('outdated-list'), [])
  if (tabView !== 'code') return
  drawDrafts()
  if (!held) return
  const button = $('file-head').querySelector<HTMLElement>('[data-action="outdated"]')
  ;(button ?? code).focus({ preventScroll: true })
}
$('file-head').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'outdated') openOutdated()
})
$('outdated-close').addEventListener('click', closeOutdated)
$('outdated').addEventListener('click', (e) => {
  if (backdropCloses(e.target === $('outdated-backdrop'), false)) closeOutdated()
})
// Before the page's own keys, which do nothing under a dialog.
document.addEventListener(
  'keydown',
  (e) => {
    const open = ['outdated', 'send', 'new'].find((id) => !$(id).hidden)
    if (!open) return
    const box = $(`${open}-box`)
    const at = document.activeElement as HTMLElement | null
    const does = modalKey(e.key, e.ctrlKey || e.metaKey || e.altKey, $(open).contains(at))
    if (does === 'tab') {
      const all = [
        ...box.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex="0"]'),
      ].filter((el) => el.offsetParent && !(el as HTMLButtonElement).disabled)
      const next = trapTab(all.length, all.indexOf(at!), e.shiftKey)
      if (next === null) return
      ;(all[next] ?? box).focus()
      e.preventDefault()
    } else if (does === 'ignore' && !inField(e.target)) {
      e.preventDefault()
      e.stopPropagation()
    } else if (at === box) {
      const body = $(`${open}-body`)
      const by = pagingKey(e.key, body.clientHeight)
      if (by === null) return
      body.scrollTop = by === 'start' ? 0 : by === 'end' ? body.scrollHeight : body.scrollTop + by
      e.preventDefault()
    }
  },
  true,
)

/** What the reviewer added, or a text of theirs, changed. */
function noted(): void {
  if (!review || here?.review !== review) return
  keepingDraft(() => {
    drawHead()
    drawWalk()
    if (tabView === 'code') {
      const l = drawn && loaded.get(drawn.file.path)
      if (drawn && l) {
        const anchor = anchorNow()!
        const moved = setStarts(l, drawn.file.path)
        if (setNotes(l, drawn.file.path) || moved) showRows(drawn.file, l, anchor)
        else {
          drawNotes(l)
          markPicked()
          markChecks()
          relayout()
        }
      }
      drawFileHead()
      checkTree()
      drawDrafts()
      drawOutdated()
    } else drawComments()
  })
  drawSend()
  lookAtAgent()
  const { failure, error } = here.feedback
  setHtml(
    $('failure'),
    failure ? errorHtml(failure, 'dismiss') : error ? errorHtml(error, 'retry') : '',
  )
}

/* Selecting lines and writing on them. */

/** The rows selected for a comment: where the selection began and where it is. */
let pick: { anchor: number; end: number } | null = null
const picking = (): Range | null =>
  pick && [Math.min(pick.anchor, pick.end), Math.max(pick.anchor, pick.end)]

/** Follows the selected rows into a new version of the file, or drops them when they changed. */
function movePick(before: readonly Row[], rows: readonly Row[]): void {
  if (!pick) return
  const { anchor, end } = pick
  const [a, b] = [placeAgain(before, anchor, rows), placeAgain(before, end, rows)]
  const same = a - b === anchor - end && rows[a]?.[3] === before[anchor]?.[3]
  pick = same && rows[b]?.[3] === before[end]?.[3] ? { anchor: a, end: b } : null
}

function markPicked(): void {
  if (!drawn) return
  const l = loaded.get(drawn.file.path)
  const range = picking() ?? (l ? draftRange(l, drawn.file.path) : null)
  drawn.picked = range
  for (const el of lines.children) {
    const n = drawn.items.at[Number((el as HTMLElement).dataset.item)]
    el.classList.toggle('picked', !!range && n >= 0 && n >= range[0] && n <= range[1])
  }
}

/** Opens the box to write a comment on rows `range`, or moves the one being written to them. */
function openComposer([first, last]: Range): void {
  const l = drawn && loaded.get(drawn.file.path)
  if (!drawn || !l || !review || !here?.feedback.data) return
  const context = contextOf(here.views, l.marks, [first, last], place.flow, place.step)
  pick = null
  hidePickButton()
  here.feedback.select({
    diff: review.diff,
    file: drawn.file.path,
    first,
    last,
    code: l.rows.slice(first, last + 1),
    ...context,
  })
  markPicked()
  const box = noteBox.querySelector<HTMLElement>('[data-card="draft"]')
  if (!box) return
  box.querySelector('textarea')!.focus({ preventScroll: true })
  const top = box.offsetTop
  const bottom = top + box.offsetHeight
  if (bottom > code.scrollTop + code.clientHeight) code.scrollTop = bottom - code.clientHeight
  else if (top < code.scrollTop) code.scrollTop = top
}
/** Comments on the selected rows, else on the one the keyboard is on. */
function commentHere(): void {
  if (!drawn) return
  const selected = textRows()
  const n = drawn.items.at[drawn.active]
  const bar = n < 0 ? drawn.items.bars[-1 - n] : null
  const row = rowOf(drawn.items, drawn.active)
  openComposer(picking() ?? selected ?? (bar?.kind === 'fold' ? bar.rows : [row, row]))
}
/** Extends the selection from the row the keyboard is on. */
function extend(by: 1 | -1): void {
  if (!drawn) return
  const { items } = drawn
  pick ??= { anchor: rowOf(items, drawn.active), end: rowOf(items, drawn.active) }
  let at = drawn.active + by
  // Only rows and folds hold lines.
  while (items.at[at] < 0 && items.bars[-1 - items.at[at]].kind !== 'fold') at += by
  if (items.at[at] === undefined) return
  const n = items.at[at]
  const bar = n < 0 ? items.bars[-1 - n] : null
  pick.end = bar?.kind === 'fold' ? bar.rows[by > 0 ? 1 : 0] : rowOf(items, at)
  setActive(at, true)
  markPicked()
  const [a, b] = picking()!
  say(`${count(b - a + 1, 'line')} selected`)
}

/** The rows the mouse has selected text across. */
function textRows(): Range | null {
  const selected = getSelection()
  if (!drawn || !selected || selected.isCollapsed) return null
  const row = (node: Node | null) => {
    const el = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(
      '#code-rows .row',
    )
    return el ? drawn!.items.at[Number(el.dataset.item)] : null
  }
  const a = row(selected.anchorNode)
  const b = row(selected.focusNode)
  return a === null || b === null ? null : [Math.min(a, b), Math.max(a, b)]
}
const pickButton = $<HTMLButtonElement>('pick-button')
const hidePickButton = () => (pickButton.hidden = true)
function offerComment(x: number, y: number): void {
  if (!textRows()) return void hidePickButton()
  const box = code.getBoundingClientRect()
  pickButton.hidden = false
  pickButton.style.left = `${Math.max(8, Math.min(x - box.left + 8, box.width - pickButton.offsetWidth - 8))}px`
  pickButton.style.top = `${Math.max(8, Math.min(y - box.top + 12, box.height - pickButton.offsetHeight - 8))}px`
}

/** A press on a row's button is being dragged: where the pointer is. */
let drag: { x: number; y: number; timer: ReturnType<typeof setInterval> } | null = null
function dragTo(): void {
  if (!drag || !drawn || !pick) return
  const box = code.getBoundingClientRect()
  // Past an edge, or near it, the code scrolls under the pointer.
  const over = drag.y < box.top + 24 ? drag.y - box.top - 24 : drag.y - box.bottom + 24
  if (drag.y < box.top + 24 || drag.y > box.bottom - 24) code.scrollTop += over / 2
  const y = Math.max(box.top + 1, Math.min(box.bottom - 12, drag.y))
  const el = document
    .elementFromPoint(box.left + 80, y)
    ?.closest<HTMLElement>('#code-rows [data-item]')
  if (!el) return
  const at = Number(el.dataset.item)
  const n = drawn.items.at[at]
  if (isNote(drawn.items, at)) return
  const bar = n < 0 ? drawn.items.bars[-1 - n] : null
  pick.end =
    bar?.kind === 'fold' ? bar.rows[bar.rows[0] > pick.anchor ? 1 : 0] : rowOf(drawn.items, at)
  markPicked()
}
function endDrag(open: boolean): void {
  if (!drag) return
  clearInterval(drag.timer)
  drag = null
  const range = picking()
  if (open && range) openComposer(range)
  else {
    pick = null
    markPicked()
  }
}

/** Opens a comment's first line in Orca. */
async function openComment(c: Comment): Promise<void> {
  const file = fileAt(c.file)
  if (!file) return
  let line = c.lines[0]
  if (c.side === 'old') {
    try {
      const rows = await here!.rows(file)
      line =
        openLines(rows)[
          Math.max(
            0,
            rows.findIndex((r) => r[1] === c.lines[0]),
          )
        ] ?? 1
    } catch (e) {
      return showOpenError(messageOf(e))
    }
  }
  await openInOrca(c.file, line)
}
function gotoComment(c: Comment): void {
  going = c.id
  setView('code', false)
  waiting = null
  if (place.file === c.file) void drawFile('flow')
  else openFile(c.file)
  code.focus({ preventScroll: true })
}

/* What is pressed and typed in the boxes. */

const cardOf = (el: Element) => el.closest<HTMLElement>('[data-card]')?.dataset.card ?? ''
const press = (card: string, act: string) =>
  inView(`[data-card="${CSS.escape(card)}"] [data-act="${act}"]`)?.focus({ preventScroll: true })

async function saveDraft(name: string): Promise<void> {
  const feedback = here!.feedback
  const card = cardOf(document.activeElement ?? document.body)
  const saved = name === 'new' ? await feedback.add() : await feedback.keep(name)
  if (!saved) return
  say('Comment saved')
  // The box that held the focus is gone.
  if (document.activeElement !== document.body) return
  if (name !== 'new') press(card.startsWith('e:') ? `c:${name}` : card, 'edit')
  if (document.activeElement === document.body && tabView === 'code')
    code.focus({ preventScroll: true })
}
function cancelDraft(name: string, card: string): void {
  if (name === 'new') {
    here!.feedback.cancel()
    markPicked()
    if (tabView === 'code') code.focus({ preventScroll: true })
  } else {
    here!.feedback.drop(name)
    press(card, 'edit')
  }
}

async function commentAct(act: string, card: string, button: Element): Promise<void> {
  const feedback = here!.feedback
  const name = button.closest('[data-card]')!.querySelector('textarea')?.dataset.draft
  if (act === 'save' && name) return saveDraft(name)
  if (act === 'cancel' && name) return cancelDraft(name, card)
  const c = commentById(card.slice(2))
  if (!c) return
  if (act === 'open') return openComment(c)
  if (act === 'goto') return gotoComment(c)
  if (act === 'edit') {
    confirming = null
    feedback.edit(c)
    const input = inView(`textarea[data-draft="${CSS.escape(c.id)}"]`) as HTMLTextAreaElement | null
    input?.focus({ preventScroll: true })
    input?.setSelectionRange(input.value.length, input.value.length)
  } else if (act === 'ask-delete' || act === 'keep') {
    confirming = act === 'keep' ? null : c.id
    noted()
    press(card, act === 'keep' ? 'ask-delete' : 'keep')
  } else if (act === 'delete') {
    confirming = null
    if (await feedback.removeComment(c.id)) say('Comment deleted')
    noted()
    if (document.activeElement === document.body)
      (outdatedShown.length
        ? $('outdated-box')
        : tabView === 'code'
          ? code
          : $(`view-${tabView}`)
      ).focus({ preventScroll: true })
  }
}

for (const box of [noteBox, $('drafts'), $('list-drafts'), $('comment-list'), $('outdated-list')]) {
  box.addEventListener('click', (e) => {
    const button = (e.target as Element).closest('[data-act]')
    if (button && here) void commentAct(button.getAttribute('data-act')!, cardOf(button), button)
  })
  box.addEventListener('input', (e) => {
    const input = e.target as HTMLTextAreaElement
    const name = input.dataset.draft
    if (name === 'new') here?.feedback.write(input.value)
    else if (name) here?.feedback.rewrite(name, input.value)
  })
  box.addEventListener('keydown', (e) => {
    // Escape cancels from the box's buttons too.
    const name = (e.target as Element).closest('.is-editing')?.querySelector('textarea')
      ?.dataset.draft
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && name) void saveDraft(name)
    else if (e.key === 'Escape' && name) cancelDraft(name, cardOf(e.target as Element))
    else if (e.key === 'Escape' && confirming) {
      const card = cardOf(e.target as Element)
      confirming = null
      noted()
      press(card, 'ask-delete')
    } else return
    e.preventDefault()
    e.stopPropagation()
  })
}

const overall = { kind: 'overall' } as const
$('comments-view').addEventListener('input', (e) => {
  const input = e.target as HTMLTextAreaElement
  if (input.id === 'overall' && review) here?.feedback.type(overall, input.value, review.diff)
})
$('comments-view').addEventListener('focusout', (e) => {
  if ((e.target as Element).id === 'overall') void here?.feedback.flush(overall)
})
$('comments-view').addEventListener('click', (e) => {
  if (!attr(e, 'action') && attr(e, 'act') === 'retry-save') void here?.feedback.flush(overall)
})
for (const event of ['visibilitychange', 'pagehide', 'resize'])
  (event === 'visibilitychange' ? document : window).addEventListener(event, () => {
    if (document.hidden || !innerWidth || event === 'pagehide') void here?.feedback.flush()
  })

$('failure').addEventListener('click', (e) => {
  const action = attr(e, 'action')
  if (action === 'dismiss') here?.feedback.dismiss()
  else if (action === 'retry') void here?.feedback.reload()
})

$('head').addEventListener('click', (e) => {
  const view = attr(e, 'view')
  const action = attr(e, 'action')
  if (view) setView(view as panes.TabView)
  else if (action === 'send') void openSend()
  else if (action === 'agent') void showAgent()
})
$('head').addEventListener('keydown', (e) => {
  if (!attr(e, 'view')) return
  const at = panes.TAB_VIEWS.indexOf(tabView)
  const n = panes.TAB_VIEWS.length
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: n - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  setView(panes.TAB_VIEWS[(to + n) % n])
  $(`view-${tabView}`).focus()
})

/* What the reader does. */

/** A step picked in the code leaves the code where it is. */
let staying = false
function selectHere(id: string): void {
  staying = true
  here?.selectStep(id)
  staying = false
}

/** The place changed, here or in the sidebar. */
function move(was: Where, cause: Cause): void {
  place = here!.where
  code.classList.remove('is-led')
  const flow = was.flow !== place.flow
  const step = flow || was.step !== place.step
  if (step || was.file !== place.file) pick = null
  // A step or file chosen in the sidebar is shown: the code comes forward.
  if (cause === 'there' && (step || was.file !== place.file || place.ref !== null || place.at))
    setView('code', false)
  if (was.file !== place.file) closeOutdated()
  if (step) {
    aimed = ''
    drawWalk()
    drawFileHead()
  }
  if (flow) drawTree()
  else markTree()
  if (cause === 'review') return
  if (step && cause === 'here') sayStep(here!)
  if (place.ref !== null) return void showRef(place.ref)
  if (place.at) return void showLine(place.at)
  if (!step && was.file !== place.file) return void drawFile('flow')
  const l = drawn && loaded.get(drawn.file.path)
  const anchor = anchorNow()
  if (staying && drawn && l && anchor) showRows(drawn.file, l, anchor)
  else void drawFile('step')
}

/** Shows the code of the step's reference `n`. */
async function showRef(n: number): Promise<void> {
  const ref = here?.step?.refs[n]
  const file = ref && fileAt(ref.file)
  if (!ref || ref.diff || !file) return drawFile('step')
  let row = 0
  try {
    row = refRanges(await here!.rows(file), ref)[0]?.[0] ?? 0
  } catch {}
  if (place.ref === n && place.file === file.path) await drawFile(row)
}

/** The rows opened where a line the reader went to is folded, from that line on. */
const UNFOLDED = 20
/** Shows a line of the file, and opens the fold it is in. */
async function showLine(at: At): Promise<void> {
  const file = fileAt(place.file)
  if (!file) return
  const range = rangesOf(here).find(
    (r) => r.file === file.path && r.side === at.side && r.lines[0] === at.line,
  )
  let row = -1
  try {
    const rows = await here!.rows(file)
    row = range ? range.rows[0] : rowOfLine(rows, at)
  } catch {}
  if (place.at !== at || place.file !== file.path) return
  if (row < 0) return drawFile('flow')
  await drawFile(row)
  if (place.at !== at || tabView !== 'code' || drawn?.file.path !== file.path) return
  if (drawn.items.at[itemOfRow(drawn.items, row)] < 0) {
    openFold([row, Math.min(row + UNFOLDED, drawn.rows.length - 1)])
    scrollToItem(drawn.active)
  }
  code.classList.add('is-led')
  if (range) aimed = keyOf(range)
}

/* The key that marks the ranges of the selected step, one after the other. */

/** The range the reader was taken to, until they move on their own: a scroll to it can be under way, and
 * the last ones of a file never reach the top. */
let aimed = ''
for (const event of ['wheel', 'pointerdown', 'touchmove'])
  $('code').parentElement!.addEventListener(event, () => (aimed = ''), { passive: true })

/** The range of the selected step that is in view: the first one that is not reviewed, else the first. */
function rangeInView(ranges: readonly StepRange[]): StepRange | undefined {
  if (!drawn) return undefined
  const { items, file } = drawn
  const own = ranges.filter((r) => r.file === file.path)
  const led = own.find((r) => keyOf(r) === aimed)
  if (led) return led
  const top = code.scrollTop
  // The rows a jump leaves over a heading belong to what is before it.
  const over = Math.min(top, height.row * 3)
  const seen = own.filter(
    (r) =>
      items.top[headOf(items, itemOfRow(items, r.rows[0]))] < top + code.clientHeight &&
      items.top[itemOfRow(items, r.rows[1]) + 1] > top + over,
  )
  return seen.find((r) => !r.reviewed) ?? seen[0]
}
/** Marks the range in view and goes to the next one that has no mark, or takes its mark back. */
function markRange(): void {
  const ranges = rangesOf(here)
  if (!here || !review) return
  if (!ranges.length) return say('This step has no ranges to mark')
  const { change, next } = markInView(ranges, rangeInView(ranges))
  toggleRange(here, change)
  if (next) here.goToLine(next.file, atRange(next, review.diff))
  aimed = next ? keyOf(next) : change ? keyOf(change) : ''
}

function openFile(path: string): void {
  treeTab = path
  here?.openFile(path)
}

function jumpBlock(by: 1 | -1): void {
  if (!drawn || !blocks.length) return
  aimed = ''
  block = (block + by + blocks.length) % blocks.length
  setActive(itemOfRow(drawn.items, blocks[block]))
  scrollToItem(drawn.active)
}

function openFold(rows: Range): void {
  const l = drawn && loaded.get(drawn.file.path)
  if (!l) return
  openRows(l, rows)
  redrawCode()
  if (drawn) setActive(itemOfRow(drawn.items, rows[0]))
}

/** What Enter or a click does on an item: opens a fold, or selects the step it belongs to. A row of
 * several steps goes to the next of them each time. */
function act(at: number): void {
  if (!drawn) return
  const n = drawn.items.at[at]
  if (n < 0) {
    const bar = drawn.items.bars[-1 - n]
    if (bar.kind === 'fold') openFold(bar.rows)
    else if (bar.kind === 'step' && bar.mark.step.id !== place.step) selectHere(bar.mark.step.id)
    return
  }
  const ids = drawn.marks.filter((m) => inRanges(m.ranges, n)).map((m) => m.step.id)
  if (!ids.length) return
  const next = ids[(ids.indexOf(place.step ?? '') + 1) % ids.length]
  if (next !== place.step) selectHere(next)
}

/** Marks the range whose heading the keyboard is on, or takes the mark back. False when it is on none. */
function markHeading(at: number): boolean {
  const n = drawn!.items.at[at]
  const bar = n < 0 ? drawn!.items.bars[-1 - n] : null
  const check = bar?.kind === 'step' && bar.mark.step.id === place.step
  const range = check ? drawn!.checks?.get(bar.row) : undefined
  if (range) toggleRange(here!, rangesOf(here)[range.n])
  return !!range
}

/** Shows why a file could not be opened, over the view in front. */
const showOpenError = (message: string) => {
  $(tabView === 'code' ? 'diff-error' : 'open-error').innerHTML = errorHtml(message, 'dismiss')
}
let asking = false
async function openInOrca(path: string, line: number): Promise<void> {
  if (asking || !review) return
  asking = true
  $('diff-error').innerHTML = $('open-error').innerHTML = ''
  say(`Opening ${baseName(path)} at line ${line} in Orca`)
  try {
    const input: OpenFileInput = { root: here!.root, id: review.id, path, line }
    await ask('review.openFile', input)
  } catch (e) {
    showOpenError(messageOf(e))
  } finally {
    asking = false
  }
}
function openActive(): void {
  if (!drawn) return
  const row = rowOf(drawn.items, drawn.active)
  if (drawn.file.status === 'deleted') {
    $('diff-error').innerHTML = errorHtml(
      `${drawn.file.path} is deleted in this change: there is no file to open`,
      'dismiss',
    )
    return
  }
  void openInOrca(drawn.file.path, drawn.lines[row])
}
/** Shows the review panel in Orca's sidebar. */
async function openPanel(): Promise<void> {
  $('diff-error').innerHTML = ''
  try {
    await ask('review.openPanel', here ? { root: here.root } : undefined)
  } catch (e) {
    $('diff-error').innerHTML = errorHtml(messageOf(e), 'dismiss')
  }
}

/* The review as it comes in. */

function draw(state: State, fresh: boolean): void {
  const none = !state.review
  $('reviews').hidden = !none
  $('notice').innerHTML = state.review && state.error ? errorHtml(state.error, 'retry') : ''
  watch.follow()
  drawStrip()
  if (!state.review) {
    review = null
    drawn = null
    loaded.clear()
    closeOutdated()
    closeSend()
    showView()
    $('failure').innerHTML = ''
    setHtml($('head'), '<h1 class="head-title">Flow Review</h1>')
    $('reviews').innerHTML =
      state.phase === 'loading'
        ? panes.tabSkeletonHtml()
        : `${state.phase === 'empty' ? noReviewsHtml(state.finished.length) : ''}${state.phase === 'gone' ? goneHtml(state.gone ?? '') : ''}${state.error ? errorHtml(state.error, 'retry') : ''}`
    menus.sync()
    return
  }
  const before = review
  const anchor = tabView === 'code' ? anchorNow() : kept
  if (fresh) {
    if (before?.diff !== state.review.diff) loaded.clear()
    if (before?.id !== state.review.id) {
      pick = null
      confirming = null
      kept = null
    }
    review = state.review
    tree = treeOf(review.files)
    place = here!.where
  }
  showView()
  drawHead()
  syncFiles()
  drawWalk()
  if (!fresh) return
  // The same code with other flows: its rows stay, what the flows take in them is worked out again.
  for (const [path, l] of loaded) {
    const file = fileAt(path)
    if (file) loaded.set(path, { ...prepare(file, l.rows), opened: l.opened })
  }
  drawTree()
  // The reader stays on a file that was renamed too.
  if (anchor && anchor.path !== place.file && fileAt(place.file)?.old === anchor.path)
    anchor.path = place.file!
  const stays = anchor && anchor.path === place.file && before
  if (!stays) pick = null
  if (stays) void drawFile(anchor)
  else if (place.ref !== null) void showRef(place.ref)
  else if (place.at) void showLine(place.at)
  else void drawFile('step')
  noted()
  if (before)
    say(
      before.id === state.review.id
        ? `${state.review.title} was updated`
        : `Showing the review ${state.review.title}`,
    )
}

/* Sending the comments and failed tests to an agent, and that agent's state. */

const shown = () => here && { root: here.root, review: here.review, feedback: here.feedback }
const sender = createSender(ask, shown, () => drawSend())
const following = (): AgentInput | null => {
  const last = followed(here?.feedback.data ?? null)
  return here?.review && last && !fromPage(last)
    ? { root: here.root, id: here.review.id, send: last.id }
    : null
}
const agentWatch = createAgentWatch(ask, following, () => drawHead())
const lookAtAgent = (soon = false) => {
  if (!hidden()) void agentWatch.look(soon)
}
setInterval(() => lookAtAgent(), 1000)
document.addEventListener('visibilitychange', () => lookAtAgent(true))
addEventListener('focus', () => lookAtAgent(true))
orca.plugin.on('review.agentChanged', (post) => agentWatch.posted(post as unknown as AgentPost))

const MOD = /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'
const sendControl = (selector: string) => $('send').querySelector<HTMLElement>(selector)
/** Draws the dialog. Its parts stay the same elements, so a redraw keeps the field being typed in and
 * the place in the text. */
function drawSend(): void {
  const s = sender.state
  if (!s) return
  if (!s.busy && here?.review?.id !== s.id) return closeSend()
  if (s.sent) {
    reconcile($('send-body'), [{ key: 'receipt', html: receiptHtml(s.sent) }])
    setHtml($('send-foot'), receiptFootHtml())
    return
  }
  const feedback = here?.feedback
  const drafts = [...(feedback?.edits.values() ?? [])].length
  const writing = drafts + (feedback?.draft?.text.trim() ? 1 : 0)
  const parts = sendParts(s, doubtful(feedback?.data ?? null), writing)
  reconcile(
    $('send-body'),
    parts.map(({ key, html }) => ({
      key,
      html,
      patch:
        key === 'extra'
          ? (el) => {
              const field = el.querySelector('textarea')!
              setValue(field, s.extra)
              field.readOnly = s.busy
            }
          : undefined,
    })),
  )
  setHtml($('send-foot'), footHtml(MOD, canSend(s), s.busy))
  menus.sync()
}
async function openSend(): Promise<void> {
  if (sender.state || !here?.review) return
  closeOutdated()
  const loaded = sender.open()
  $('send').hidden = false
  $('send-body').scrollTop = 0
  drawSend()
  $('send-box').focus({ preventScroll: true })
  await loaded
  if (document.activeElement === $('send-box')) sendControl('[data-act="target"]')?.focus()
}
function closeSend(): void {
  if (!sender.close()) return
  const held = $('send').contains(document.activeElement)
  $('send').hidden = true
  reconcile($('send-body'), [])
  if (held) $('head').querySelector<HTMLElement>('[data-action="send"]')?.focus()
}
async function sendNow(): Promise<void> {
  const s = sender.state
  if (!s || !canSend(s)) return
  // The buttons are off while it sends, and one that is off cannot hold the focus.
  $('send-box').focus({ preventScroll: true })
  const went = await sender.send()
  if (sender.state !== s) return
  if (document.activeElement === $('send-box') || document.activeElement === document.body)
    sendControl(went ? '[data-act="cancel"]' : '[data-act="target"]')?.focus()
  if (!went || !s.sent || needsReading(s.sent)) return
  const close = () => {
    if (sender.state !== s) return
    if ($('send-box').matches(':hover')) setTimeout(close, RECEIPT_MS)
    else closeSend()
  }
  setTimeout(close, RECEIPT_MS)
}
$('send').addEventListener('click', (e) => {
  const on = attr(e, 'act')
  const action = attr(e, 'action')
  if (on === 'cancel' || backdropCloses(e.target === $('send-backdrop'), false)) closeSend()
  else if (on === 'send') void sendNow()
  else if (on === 'scope-new' || on === 'scope-all')
    sender.scope(on === 'scope-all' ? 'all' : 'new')
  else if (action === 'dismiss') sender.dismiss()
  else if (action === 'retry') void sender.retry()
})
$('send').addEventListener('input', (e) => {
  const field = e.target as HTMLTextAreaElement
  if (field.id === 'extra') sender.type(field.value)
})
$('send').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !sender.state || sender.state.sent) return
  e.preventDefault()
  void sendNow()
})
menus.define('target', () => {
  const s = sender.state
  if (!s?.picker || s.loading || s.busy) return null
  return pickerMenu(s.picker, {
    pick: (key) => sender.pick(key),
    surface: (to) => sender.surface(to),
  })
})
async function showAgent(): Promise<void> {
  const at = following()
  if (!at) return
  try {
    const { focused } = (await ask('review.showAgent', at)) as ShowAgentResult
    if (!focused) showOpenError('Orca did not bring the agent forward')
  } catch (e) {
    showOpenError(messageOf(e))
    lookAtAgent(true)
  }
}

/* The strip that tells the code has changed: Refresh, and the update of the review by an agent. */

const asker = createAskDialog(menus, MOD, {
  root: () => here?.root ?? null,
  covered: () => {},
  poll: () => void here?.poll(),
  leave: () => leaveStrip('[data-action="update"]'),
})
/** The agent that updates the review on screen. */
const board = createBoard(
  ask,
  () => {
    const request = here && updateOf(here.state, here.review?.id)
    return request ? { root: here!.root, state: { list: [], requests: [request] } } : null
  },
  () => drawStrip(),
)
function drawStrip(): void {
  const review = here?.review ?? null
  const request = here ? updateOf(here.state, review?.id) : undefined
  const agent = request && board.board.requests[request.id]
  const finished = !!here && isFinished(here.state, review?.id)
  keepingFocus(() =>
    setHtml($('stale'), staleHtml(watch.state, { review, request, agent, finished })),
  )
}
/** Gives the focus to a control of the strip, or to the view when it is gone. */
function leaveStrip(selector: string): void {
  const button = $('stale').querySelector<HTMLElement>(selector)
  ;(button ?? (tabView === 'code' ? code : $(`view-${tabView}`))).focus({ preventScroll: true })
}

const watch = createWatch(
  ask,
  // A finished review no longer follows the code.
  () =>
    here && {
      root: here.root,
      review: isFinished(here.state, here.review?.id) ? null : here.review,
      load: () => here!.load(),
    },
  () => drawStrip(),
)
const look = (soon = false) => {
  if (!hidden()) void watch.look(soon)
}
setInterval(() => {
  look()
  if (!hidden()) void board.look()
}, 1000)
document.addEventListener('visibilitychange', () => look(true))
addEventListener('focus', () => look(true))
$('stale').addEventListener('click', async (e) => {
  const action = attr(e, 'action')
  const request = attr(e, 'dismiss')
  if (action === 'update' && here?.review) {
    closeOutdated()
    return void asker.open({ id: here.review.id, title: here.review.title })
  }
  if (request && here) {
    await ask('review.dismiss', { root: here.root, request }).then(
      () => here?.poll(),
      (err) => showOpenError(messageOf(err)),
    )
    if (document.activeElement === document.body) leaveStrip('button')
    return
  }
  if (action !== 'refresh') return
  say('Refreshing')
  const done = await watch.refresh()
  if (done) {
    const all = here?.feedback.data?.comments ?? []
    const lost = all.filter((c) => !isCurrent(c, review)).length
    say(`Refreshed. ${count(lost, 'comment')} outdated`)
  }
  // The button that held the focus was drawn again, or is gone.
  if (document.activeElement !== document.body) return
  leaveStrip('button')
})

menus.define('flows', () => {
  const views = here?.views ?? []
  if (!views.length) return null
  return {
    label: 'Flows of this review',
    current: place.flow,
    pick: (id) => here?.selectFlow(id),
    groups: [
      {
        items: views.map((v, i) => ({
          value: v.id,
          label: v.leftOut ? v.name : `${i + 1}. ${v.name}`,
          detail: count(v.steps.length, v.leftOut ? 'file' : 'step'),
        })),
      },
    ],
  }
})

/* Events. */

code.addEventListener('scroll', () => paint(), { passive: true })
new ResizeObserver(() => {
  if (!code.clientWidth) return
  code.style.setProperty('--view-width', `${code.clientWidth}px`)
  paint(true)
  drawRuler()
}).observe(code)
code.addEventListener('scroll', hidePickButton, { passive: true })

lines.addEventListener('click', (e) => {
  const item = attr(e, 'item')
  if (item == null || !drawn) return
  const line = attr(e, 'open')
  const selecting = !getSelection()?.isCollapsed
  const check = attr(e, 'check')
  if (check) return here ? toggleRange(here, rangesOf(here)[Number(check)]) : undefined
  if ((e.target as Element).closest('[data-add]')) {
    // A press is handled as it is made; this is a click with no press, from assistive technology.
    const n = drawn.items.at[Number(item)]
    if (e.detail === 0) openComposer([n, n])
    return
  }
  setActive(Number(item))
  if (line) void openInOrca(drawn.file.path, Number(line))
  else if (!selecting) act(Number(item))
})
// A press on a row's button leaves the focus on the code, whose rows come and go.
lines.addEventListener('mousedown', (e) => {
  if (!(e.target as Element).closest('.row-open, .tick')) return
  e.preventDefault()
  code.focus({ preventScroll: true })
})
lines.addEventListener('pointerdown', (e) => {
  const button = (e.target as Element).closest('[data-add]')
  if (!button || e.button !== 0 || !drawn) return
  e.preventDefault()
  getSelection()?.removeAllRanges()
  code.focus({ preventScroll: true })
  const at = Number(button.closest<HTMLElement>('[data-item]')!.dataset.item)
  const row = drawn.items.at[at]
  // Shift takes the lines from where the selection, the draft or the keyboard is.
  const draft = here?.feedback.draft
  const l = loaded.get(drawn.file.path)!
  const written = draft ? draftRange(l, drawn.file.path) : null
  const anchor = !e.shiftKey
    ? row
    : (pick?.anchor ??
      (written ? written[row < written[0] ? 1 : 0] : rowOf(drawn.items, drawn.active)))
  setActive(at)
  pick = { anchor, end: row }
  drag = { x: e.clientX, y: e.clientY, timer: setInterval(dragTo, 40) }
  markPicked()
})
document.addEventListener('pointermove', (e) => {
  if (!drag) return
  drag.x = e.clientX
  drag.y = e.clientY
  dragTo()
})
document.addEventListener('pointerup', (e) => {
  if (drag) return endDrag(true)
  if ((e.target as Element).closest('#pick-button')) return
  // The selection settles after the release.
  setTimeout(() => offerComment(e.clientX, e.clientY))
})
document.addEventListener('pointercancel', () => endDrag(false))
document.addEventListener('selectionchange', () => {
  if (getSelection()?.isCollapsed) hidePickButton()
})
pickButton.addEventListener('mousedown', (e) => e.preventDefault())
pickButton.addEventListener('click', () => {
  const range = textRows()
  if (!range) return
  getSelection()?.removeAllRanges()
  openComposer(range)
})
code.addEventListener('keydown', (e) => {
  if (!drawn || e.target !== code || e.ctrlKey || e.metaKey || e.altKey) return
  const page = Math.max(1, Math.floor(code.clientHeight / height.row) - 2)
  const by: Record<string, number> = {
    ArrowDown: 1,
    ArrowUp: -1,
    PageDown: page,
    PageUp: -page,
    Home: -Infinity,
    End: Infinity,
  }
  if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
    code.scrollLeft += e.key === 'ArrowRight' ? 80 : -80
  else if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) extend(by[e.key] as 1 | -1)
  else if (e.key in by) {
    pick = null
    aimed = ''
    setActive(drawn.active + by[e.key], true)
    markPicked()
  } else if (e.key === 'c') commentHere()
  else if (e.key === 'Escape' && pick) {
    pick = null
    markPicked()
  } else if (e.key === 'Enter' || e.key === ' ') {
    if (!markHeading(drawn.active)) act(drawn.active)
  } else if (e.key === 'o') openActive()
  else return
  e.preventDefault()
})
$('ruler').addEventListener('click', (e) => {
  if (!drawn) return
  const box = $('ruler').getBoundingClientRect()
  const total = Math.max(drawn.items.top[drawn.items.at.length], code.clientHeight)
  scrollTo(((e.clientY - box.top) / box.height) * total - code.clientHeight / 2)
})
$('code-none').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'retry') void drawFile('step')
})
for (const id of ['diff-error', 'open-error'])
  $(id).addEventListener('click', (e) => {
    if (attr(e, 'action') === 'dismiss') $(id).innerHTML = ''
  })
for (const id of ['notice', 'reviews'])
  $(id).addEventListener('click', (e) => {
    if (attr(e, 'action') === 'retry') void here?.load()
  })

$('walk').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'mark' && here) return toggleMark(here)
  const way = attr(e, 'move')
  if (way) here?.moveStep(way === 'next' ? 1 : -1)
  else if (attr(e, 'action') === 'panel') void openPanel()
})

function toggleFolder(path: string, open?: boolean): void {
  if (open ?? closed.has(path)) closed.delete(path)
  else closed.add(path)
  treeTab = path
  drawTree()
}
$('file-head').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'mark-file') toggleFile(place.file)
})
$('tree').addEventListener('click', (e) => {
  const check = attr(e, 'check')
  if (check) return toggleFile(check)
  const folder = attr(e, 'folder')
  const file = attr(e, 'file')
  if (folder) toggleFolder(folder)
  else if (file) {
    openFile(file)
    showFiles(null)
  }
})
$('tree').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const rows = [...$('tree').querySelectorAll<HTMLElement>('[role="treeitem"]')]
  const now = rows.indexOf(document.activeElement as HTMLElement)
  if (now < 0) return
  const row = rows[now]
  const { folder, file } = row.dataset
  const open = row.getAttribute('aria-expanded') === 'true'
  const go = (n: number) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, n))]
    row.tabIndex = -1
    next.tabIndex = 0
    next.focus()
    treeTab = next.dataset.file ?? next.dataset.folder ?? null
  }
  const up = () => {
    const level = Number(row.getAttribute('aria-level'))
    for (let i = now - 1; i >= 0; i--)
      if (Number(rows[i].getAttribute('aria-level')) < level) return go(i)
  }
  if (e.key === 'ArrowDown') go(now + 1)
  else if (e.key === 'ArrowUp') go(now - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(rows.length - 1)
  else if (e.key === 'ArrowRight') {
    if (folder && !open) toggleFolder(folder, true)
    else if (folder) go(now + 1)
  } else if (e.key === 'ArrowLeft') {
    if (folder && open) toggleFolder(folder, false)
    else up()
  } else if (e.key === 'Enter' || e.key === ' ') {
    if (folder) toggleFolder(folder)
    else if (file) openFile(file)
  } else return
  e.preventDefault()
})
$('only').addEventListener('change', () => {
  only = $<HTMLInputElement>('only').checked
  drawTree()
})
$('focus').addEventListener('change', () =>
  code.classList.toggle('is-focused', $<HTMLInputElement>('focus').checked),
)

/* The file list: beside the code, or over it in a narrow window, where it starts closed. */
function showFiles(on: boolean | null): void {
  const box = $('review')
  box.classList.toggle('show-files', on === true)
  box.classList.toggle('hide-files', on === false)
  syncFiles()
}
const filesShown = () => getComputedStyle($('files')).display !== 'none'
function syncFiles(): void {
  $('files-toggle').setAttribute('aria-expanded', String(filesShown()))
}
$('files-toggle').addEventListener('click', () => {
  const narrow = matchMedia('(max-width: 700px)').matches
  const on = !filesShown()
  showFiles(on === !narrow ? null : on)
  if (on && narrow)
    $('tree').querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
})
document.addEventListener('pointerdown', (e) => {
  const at = e.target as Element
  if ($('review').classList.contains('show-files') && !at.closest('#files, #files-toggle'))
    showFiles(null)
})
addEventListener('resize', syncFiles)

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !here || !review) return
  if (!$('outdated').hidden) {
    if (e.key === 'Escape') closeOutdated()
    return
  }
  if (!$('send').hidden) {
    if (e.key === 'Escape') closeSend()
    return
  }
  if (!$('new').hidden) return
  if (tabView !== 'code' || inField(e.target)) return
  if (walkKey(e, here)) e.preventDefault()
  else if (e.key === 'r') toggleMark(here)
  else if (e.key === 'v') markRange()
  else if (e.key === 'c') commentHere()
  else if (e.key === 'f') $('focus').click()
  else if (e.key === ']') jumpBlock(1)
  else if (e.key === '[') jumpBlock(-1)
  else if (e.key === 'Escape' && $('review').classList.contains('show-files')) {
    showFiles(null)
    $('files-toggle').focus()
  } else return
  e.preventDefault()
})

/* Start: the file names the workspace; the store is watched while the page is in view. */

/** The workspace folder the tab's file names. */
function rootIn(text: string): string | null {
  try {
    const root = JSON.parse(text)?.root
    return typeof root === 'string' && root ? root : null
  } catch {
    return null
  }
}
function bind(root: string | null): void {
  if (root && root === here?.root) return
  here = null
  if (!root)
    return draw(
      {
        phase: 'error',
        list: [],
        finished: [],
        requests: [],
        review: null,
        error:
          "This tab's file names no workspace. Open the tab again from the Flow Review sidebar.",
      },
      true,
    )
  const mine = createFollower(ask, 'tab', root, {
    draw: (state, fresh) => here === mine && draw(state, fresh),
    move: (was, cause) => here === mine && move(was, cause),
    noted: () => here === mine && noted(),
    showing: () => here === mine && !hidden(),
  })
  here = mine
  draw(mine.state, true)
  void mine.poll()
}
follow('tab', () => here)

void followTypography(
  orca as unknown as Parameters<typeof followTypography>[0],
  (style) => {
    for (const [name, value] of Object.entries(style.vars))
      document.documentElement.style.setProperty(name, value)
    height = { row: style.rowHeight, bar: Math.max(style.rowHeight, 24) }
    document.documentElement.style.setProperty('--bar-line', `${height.bar}px`)
    for (const l of loaded.values()) l.laid.clear()
    redrawCode()
  },
  /mac/i.test(navigator.platform),
)
syncFiles()
$('reviews').innerHTML = panes.tabSkeletonHtml()
try {
  orca.document!.onDidChange((doc) =>
    bind(doc.content.kind === 'text' ? rootIn(doc.content.text) : null),
  )
} catch {
  bind(null)
}
