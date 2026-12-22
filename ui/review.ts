// The review tab (a custom editor for files named "Flow Review"): the reviews of the workspace its
// file names, with the files and the diff. The flows are in the sidebar (ui/sidebar.ts), and
// ui/follow.ts keeps both on the same step. The markup comes from ui/panes.ts and ui/diff.ts; this
// file puts it on the page and answers the keyboard and the pointer.
import type { FileEntry, OpenFileInput, Review, Row } from '../src/protocol'
import {
  bareEnds,
  columns,
  headOf,
  itemAt,
  itemOfRow,
  itemsHtml,
  itemsOf,
  LINE_MAX,
  noRows,
  rulerHtml,
  type Drawn,
  type Items,
  type Marked,
} from './diff'
import { createFollower, type Cause, type Follower, type Where } from './follow'
import { createMenus } from './menu'
import {
  baseName,
  count,
  filesOf,
  inRanges,
  joined,
  openLines,
  rangesIn,
  refRanges,
  sameRow,
  type Range,
} from './model'
import { $, ask, attr, fillIcons, follow, keepingFocus, say, sayStep, walkKey } from './page'
import * as panes from './panes'
import { messageOf, STALE, type State } from './session'
import { treeOf, treeRows, type Folder } from './tree'
import { followTypography, ROW_HEIGHT } from './typography'
import { errorHtml, noReviewsHtml } from './view'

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

let here: Follower | null = null
let review: Review | null = null
let tree: Folder | null = null
let place: Readonly<Where> = { flow: null, step: null, file: null, ref: null }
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
    laid: new Map(),
  }
}

function paint(all = false): void {
  if (!drawn) return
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

function scrollTo(top: number, smooth = true): void {
  const near = Math.abs(top - code.scrollTop) < code.clientHeight * 2
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  code.scrollTo({ top, behavior: smooth && near && !calm ? 'smooth' : 'instant' })
  paint()
}
/** Scrolls item `at` near the top, with its headings and a few lines over it. */
const scrollToItem = (at: number) =>
  scrollTo(Math.max(0, drawn!.items.top[headOf(drawn!.items, at)] - height.row * 3))

function setActive(at: number, reveal = false): void {
  if (!drawn) return
  const { items } = drawn
  $(`item-${drawn.active}`)?.classList.remove('is-active')
  drawn.active = Math.max(0, Math.min(items.at.length - 1, at))
  if (reveal) {
    const top = items.top[drawn.active]
    const bottom = items.top[drawn.active + 1]
    if (top < code.scrollTop) scrollTo(top, false)
    else if (bottom > code.scrollTop + code.clientHeight)
      scrollTo(bottom - code.clientHeight, false)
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

function laidOut(l: Loaded) {
  const id = place.flow ?? ''
  const tall = code.clientHeight
  let laid = l.laid.get(id)
  if (!laid) {
    const marks = l.marks.get(id) ?? []
    laid = { items: itemsOf(l.rows, [...l.keep, ...l.opened], marks, height), ruler: '', tall: -1 }
    l.laid.set(id, laid)
  }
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
function drawRuler(): void {
  const l = drawn && loaded.get(drawn.file.path)
  const ruler = l ? laidOut(l).ruler : ''
  if (ruler !== rulerNow) $('ruler-file').innerHTML = rulerNow = ruler
  $('ruler-step').innerHTML = drawn ? rulerHtml(drawn, code.clientHeight, 'step') : ''
}

function showRows(file: FileEntry, l: Loaded, target: Target): void {
  $('code-none').hidden = true
  code.hidden = false
  const v = here?.view
  const marks = l.marks.get(place.flow ?? '') ?? []
  let first = 0
  if (typeof target === 'object') {
    first = target.rows === l.rows ? target.top : (sameRow(target.rows, target.top, l.rows) ?? 0)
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
  }
  const chosen = marks.find((m) => m.step.id === place.step)?.ranges
  const held = joined(marks.flatMap((m) => m.ranges))
  blocks = (chosen ?? (held.length ? held : l.keep)).map((r) => r[0])
  if (!blocks.length) blocks = firstRows(l.rows)
  block = 0

  space.style.height = `${items.top[items.at.length] + 24}px`
  space.style.minWidth = `calc(var(--gutter) + ${l.width})`
  code.setAttribute('aria-rowcount', String(items.at.length))
  code.setAttribute('aria-label', `Code of ${file.path}`)
  drawRuler()

  if (typeof target === 'object') {
    const same = target.rows === l.rows
    const row = same ? target.active : (sameRow(target.rows, target.active, l.rows) ?? first)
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
  code.hidden = true
  drawRuler()
  $('code-none').hidden = false
  $('code-none').innerHTML = html
}
const noteHtml = (text: string) => `<div class="empty"><p class="empty-title">${text}</p></div>`

let opening = 0
async function drawFile(target: Target): Promise<void> {
  const mine = ++opening
  const file = fileAt(place.file)
  $('file-head').innerHTML = file ? panes.fileHeadHtml(file) : ''
  if (!file) return showInstead(noteHtml('This review has no files.'))
  if (!file.rows) return showInstead(noteHtml(noRows(file)))
  const has = loaded.get(file.path)
  if (has) return showRows(file, has, target)
  const slow = setTimeout(() => showInstead(panes.codeSkeletonHtml()), SLOW_MS)
  try {
    const rows = await here!.rows(file)
    if (mine !== opening) return
    const l = prepare(file, rows)
    loaded.set(file.path, l)
    showRows(file, l, target)
  } catch (e) {
    if (mine === opening && messageOf(e) !== STALE) showInstead(errorHtml(messageOf(e), 'retry'))
  } finally {
    clearTimeout(slow)
  }
}

/** Draws the code again after its items changed (a fold, the font), with the view where it is. */
function redrawCode(): void {
  const l = drawn && loaded.get(drawn.file.path)
  const anchor = anchorNow()
  if (drawn && l && anchor) showRows(drawn.file, l, anchor)
}

/* The other panes. */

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
  }
  keepingFocus(() => ($('tree').innerHTML = panes.treeHtml(rows, marks)))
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
}

/** The line over the code, and the color of the selected flow. */
function drawWalk(): void {
  const v = here?.view
  $('review').className =
    $('review').className.replace(/ ?\bflow-\d\b/g, '') + ` ${panes.flowClass(v)}`
  const panel = here?.sidebar === false
  keepingFocus(
    () => ($('walk').innerHTML = panes.walkHtml(here?.views ?? [], v, here?.step, panel)),
  )
  menus.sync()
}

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
  const flow = was.flow !== place.flow
  const step = flow || was.step !== place.step
  if (step) drawWalk()
  if (flow) drawTree()
  else markTree()
  if (cause === 'review') return
  if (step && cause === 'here') sayStep(here!)
  if (place.ref !== null) return void showRef(place.ref)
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
  if (!ref || !file) return drawFile('step')
  let row = 0
  try {
    row = refRanges(await here!.rows(file), ref)[0]?.[0] ?? 0
  } catch {}
  if (place.ref === n && place.file === file.path) await drawFile(row)
}

function openFile(path: string): void {
  treeTab = path
  here?.openFile(path)
}

function jumpBlock(by: 1 | -1): void {
  if (!drawn || !blocks.length) return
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
    else if (bar.mark.step.id !== place.step) selectHere(bar.mark.step.id)
    return
  }
  const ids = drawn.marks.filter((m) => inRanges(m.ranges, n)).map((m) => m.step.id)
  if (!ids.length) return
  const next = ids[(ids.indexOf(place.step ?? '') + 1) % ids.length]
  if (next !== place.step) selectHere(next)
}

let asking = false
async function openInOrca(path: string, line: number): Promise<void> {
  if (asking || !review) return
  asking = true
  $('diff-error').innerHTML = ''
  say(`Opening ${baseName(path)} at line ${line} in Orca`)
  try {
    const input: OpenFileInput = { id: review.id, path, line }
    await ask('review.openFile', input)
  } catch (e) {
    $('diff-error').innerHTML = errorHtml(messageOf(e), 'dismiss')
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
    await ask('review.openPanel')
  } catch (e) {
    $('diff-error').innerHTML = errorHtml(messageOf(e), 'dismiss')
  }
}

/* The review as it comes in. */

function draw(state: State, fresh: boolean): void {
  const none = !state.review
  $('review').hidden = none
  $('reviews').hidden = !none
  $('notice').innerHTML = state.review && state.error ? errorHtml(state.error, 'retry') : ''
  if (!state.review) {
    review = null
    drawn = null
    loaded.clear()
    $('head').innerHTML = '<h1 class="head-title">Flow Review</h1>'
    $('reviews').innerHTML =
      state.phase === 'loading'
        ? panes.tabSkeletonHtml()
        : `${state.phase === 'empty' ? noReviewsHtml() : ''}${state.error ? errorHtml(state.error, 'retry') : ''}`
    menus.sync()
    return
  }
  const time = panes.timeText(state.review.updated)
  keepingFocus(
    () => ($('head').innerHTML = panes.headHtml(state.review!, state.list.length > 1, time)),
  )
  syncFiles()
  const before = review
  const anchor = anchorNow()
  if (fresh) {
    if (before?.diff !== state.review.diff) loaded.clear()
    review = state.review
    tree = treeOf(review.files)
    place = here!.where
  }
  drawWalk()
  if (!fresh) return
  // The same code with other flows: its rows stay, what the flows take in them is worked out again.
  for (const [path, l] of loaded) {
    const file = fileAt(path)
    if (file) loaded.set(path, { ...prepare(file, l.rows), opened: l.opened })
  }
  drawTree()
  const stays = anchor && anchor.path === place.file && before
  if (stays) void drawFile(anchor)
  else if (place.ref !== null) void showRef(place.ref)
  else void drawFile('step')
  if (before)
    say(
      before.id === state.review.id
        ? `${state.review.title} was updated`
        : `Showing the review ${state.review.title}`,
    )
}

const menus = createMenus()
menus.define('reviews', () => {
  const list = here?.state.list ?? []
  if (!list.length) return null
  return {
    label: 'Reviews of this workspace',
    current: review?.id ?? null,
    pick: (id) => void here?.pick(id),
    groups: [
      {
        items: list.map((r) => ({
          value: r.id,
          label: r.title,
          detail: [r.branch, `updated ${panes.timeText(r.updated)}`].filter(Boolean).join(', '),
        })),
      },
    ],
  }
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
  paint(true)
  drawRuler()
}).observe(code)

lines.addEventListener('click', (e) => {
  const item = attr(e, 'item')
  if (item == null || !drawn) return
  const line = attr(e, 'open')
  const selecting = !getSelection()?.isCollapsed
  setActive(Number(item))
  if (line) void openInOrca(drawn.file.path, Number(line))
  else if (!selecting) act(Number(item))
})
// A press on a row's button leaves the focus on the code, whose rows come and go.
lines.addEventListener('mousedown', (e) => {
  if (!(e.target as Element).closest('.row-open')) return
  e.preventDefault()
  code.focus({ preventScroll: true })
})
code.addEventListener('keydown', (e) => {
  if (!drawn || e.ctrlKey || e.metaKey || e.altKey) return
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
  else if (e.key in by) setActive(drawn.active + by[e.key], true)
  else if (e.key === 'Enter' || e.key === ' ') act(drawn.active)
  else if (e.key === 'o') openActive()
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
$('diff-error').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'dismiss') $('diff-error').innerHTML = ''
})
for (const id of ['notice', 'reviews'])
  $(id).addEventListener('click', (e) => {
    if (attr(e, 'action') === 'retry') void here?.load()
  })

$('walk').addEventListener('click', (e) => {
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
$('tree').addEventListener('click', (e) => {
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
  if (walkKey(e, here)) e.preventDefault()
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
        review: null,
        error:
          "This tab's file names no workspace. Open the tab again from the Flow Review sidebar.",
      },
      true,
    )
  const mine = createFollower(ask, 'tab', root, {
    draw: (state, fresh) => here === mine && draw(state, fresh),
    move: (was, cause) => here === mine && move(was, cause),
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
