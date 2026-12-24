// The diff of one file as a list of items (a row of code, a step's heading, a fold of unchanged
// lines), and the markup of the few that are in view: a file of any length costs the same to draw.
import type { FileEntry, Row, Step } from '../src/protocol'
import { highlight, languageOf } from './highlight'
import { inRanges, joined, type Range, type View } from './model'
import { checkHtml, esc, ICON, KIND } from './view'

/** Unchanged lines kept in view around a change and around the lines of a flow. */
export const CONTEXT = 4
/** Fewer unchanged lines than this are shown rather than folded. */
const FOLD = 4
/** A line is drawn up to this many characters; the file in Orca's editor has the rest. */
export const LINE_MAX = 2000

/** A step of the selected flow with the runs of rows it takes. `starts`: the first row of each of its
 * ranges, once they are known. A long run can have several. */
export type Marked = { step: Step; number: number; ranges: Range[]; starts?: readonly number[] }
/** What a check says of a range: its place among the step's, its lines, and whether it is reviewed. */
export type RangeCheck = { n: number; lines: string; name: string; on: boolean }
export type Bar =
  | { kind: 'step'; mark: Marked; row: number }
  | { kind: 'fold'; rows: Range }
  /** The room for a comment's box under the last row it is on (frontends/orca/ui/review.ts draws the box). */
  | { kind: 'note'; key: string; row: number; height: number }
/** A box under rows `from` to `to`, which are never folded. */
export type Note = { key: string; from: number; to: number; height: number }
export type Items = {
  /** The row of each item, or `-1 - n` for `bars[n]`. */
  at: Int32Array
  bars: Bar[]
  /** The top of each item in px, then the height of them all. */
  top: Float64Array
}

/** Each run of changed rows. */
export function changes(rows: readonly Row[]): Range[] {
  const out: Range[] = []
  rows.forEach((r, i) => {
    if (r[0] === ' ') return
    const last = out[out.length - 1]
    if (last && last[1] === i - 1) last[1] = i
    else out.push([i, i])
  })
  return out
}

/** The rows that a step has a heading over: the first of each run and of each range. */
export const headsOf = (m: Marked): number[] =>
  [...new Set([...m.ranges.map((r) => r[0]), ...(m.starts ?? [])])].sort((a, b) => a - b)

/** `keep`: rows that are never folded, on top of the changes. `marks`: the selected flow's steps in
 * this file, whose headings go above their lines. */
export function itemsOf(
  rows: readonly Row[],
  keep: readonly Range[],
  marks: readonly Marked[],
  height: { row: number; bar: number },
  notes: readonly Note[] = [],
): Items {
  const wide = joined([
    ...[...changes(rows), ...keep, ...marks.flatMap((m) => m.ranges)].map(([a, b]): Range => [
      Math.max(0, a - CONTEXT),
      Math.min(rows.length - 1, b + CONTEXT),
    ]),
    // The rows of a comment show, with no context added: opening one moves no other line.
    ...notes.map((n): Range => [n.from, n.to]),
  ])
  const under = new Map<number, Bar[]>()
  for (const { key, to, height } of notes)
    under.set(to, [...(under.get(to) ?? []), { kind: 'note', key, row: to, height }])
  const bars: Bar[] = []
  const heads = new Map<number, Bar[]>()
  for (const mark of marks)
    for (const row of headsOf(mark))
      heads.set(row, [...(heads.get(row) ?? []), { kind: 'step', mark, row }])

  const at: number[] = []
  const show = (from: number, to: number) => {
    for (let i = from; i <= to; i++) {
      for (const bar of heads.get(i) ?? []) at.push(-bars.push(bar))
      at.push(i)
      for (const bar of under.get(i) ?? []) at.push(-bars.push(bar))
    }
  }
  const hide = (from: number, to: number) => {
    if (to - from + 1 < FOLD) show(from, to)
    else at.push(-bars.push({ kind: 'fold', rows: [from, to] }))
  }
  let next = 0
  if (!wide.length) show(0, rows.length - 1)
  else {
    for (const [from, to] of wide) {
      if (from > next) hide(next, from - 1)
      show(from, to)
      next = to + 1
    }
    if (next < rows.length) hide(next, rows.length - 1)
  }

  const items = { at: Int32Array.from(at), bars, top: new Float64Array(at.length + 1) }
  stack(items, height)
  return items
}

/** Works out the top of each item, after a box's height changed. */
export function stack({ at, bars, top }: Items, height: { row: number; bar: number }): void {
  for (let i = 0; i < at.length; i++) {
    const bar = at[i] < 0 ? bars[-1 - at[i]] : null
    top[i + 1] = top[i] + (!bar ? height.row : bar.kind === 'note' ? bar.height : height.bar)
  }
}

/** Whether item `at` is the room of a comment's box. */
export const isNote = (items: Items, at: number): boolean =>
  items.at[at] < 0 && items.bars[-1 - items.at[at]].kind === 'note'

/** The item at `y` px from the top. */
export function itemAt(items: Items, y: number): number {
  let lo = 0
  let hi = Math.max(0, items.at.length - 1)
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (items.top[mid] <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** The item that shows row `row`: its own, or the fold it is in. */
export function itemOfRow(items: Items, row: number): number {
  let lo = 0
  let hi = items.at.length - 1
  const start = (i: number): number => {
    const n = items.at[i]
    if (n >= 0) return n
    const bar = items.bars[-1 - n]
    // A box comes after its row, so a row is found before the box under it.
    return bar.kind === 'fold' ? bar.rows[0] : bar.kind === 'note' ? bar.row + 0.5 : bar.row
  }
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (start(mid) <= row) lo = mid
    else hi = mid - 1
  }
  return Math.max(0, lo)
}

/** The first of the step headings right above item `at`, so a jump to a row shows its heading. */
export function headOf(items: Items, at: number): number {
  let i = at
  while (i > 0 && items.at[i - 1] < 0 && items.bars[-1 - items.at[i - 1]].kind === 'step') i--
  return i
}

/** The columns the longest drawn line takes, wide characters as two and a tab as four. */
export function columns(rows: readonly Row[]): number {
  let most = 0
  for (const row of rows) {
    const text = row[3]
    let n = Math.min(text.length, LINE_MAX)
    // Only a line that could be the longest is counted by character.
    if (n * 4 <= most) continue
    for (let i = 0, end = n; i < end; i++) {
      const c = text.charCodeAt(i)
      if (c === 9) n += 3
      else if (c >= 0x1100) n++
      else if (c < 32) n += 6
    }
    if (n > most) most = n
  }
  return most
}

/** The last row of each side that ends without a newline, -1 when it has one. */
export function bareEnds(file: FileEntry, rows: readonly Row[]): { old: number; new: number } {
  const last = (side: 'old' | 'new', col: 1 | 2) => {
    if (!file.noFinalNewline.includes(side)) return -1
    let i = rows.length - 1
    while (i >= 0 && rows[i][col] === null) i--
    return i
  }
  return { old: last('old', 1), new: last('new', 2) }
}

export type Drawn = {
  file: FileEntry
  rows: readonly Row[]
  /** The line each row opens on (`openLines`). */
  lines: Int32Array
  /** The last row of each side that has no newline at its end. */
  ends: { old: number; new: number }
  items: Items
  view: View | undefined
  marks: readonly Marked[]
  selected: string | null
  /** The item the keyboard is on. */
  active: number
  /** The rows selected for a comment, or that the one being written is on. */
  picked?: Range | null
  /** The ranges of the selected step in this file, by their first row. */
  checks?: ReadonlyMap<number, RangeCheck>
}

const TYPE = { ' ': '', '+': ' add', '-': ' del' } as const
const SAID = { ' ': '', '+': 'added', '-': 'deleted' } as const

function rowHtml(d: Drawn, item: number, i: number, language: string): string {
  const [type, old, now, text] = d.rows[i]
  let cls = `row${TYPE[type]}`
  let held = false
  let chosen = false
  let dim = false
  for (const m of d.marks) {
    const on = m.step.id === d.selected
    const has = inRanges(m.ranges, i)
    if (has) held = true
    if (on && has) chosen = true
    if (on && !has && m.ranges.length) dim = true
  }
  if (held) cls += ' held'
  if (chosen) cls += ' chosen'
  else if (dim) cls += ' other'
  if (d.picked && i >= d.picked[0] && i <= d.picked[1]) cls += ' picked'
  if (item === d.active) cls += ' is-active'
  const cut = text.length > LINE_MAX
  const body = highlight(cut ? text.slice(0, LINE_MAX) : text, language)
  const more = cut
    ? `<span class="row-note">${(text.length - LINE_MAX).toLocaleString('en-US')} more characters</span>`
    : ''
  // A changed last line with no newline after it says so: the newline can be the whole change.
  const newline =
    type !== ' ' && (i === d.ends.old || i === d.ends.new)
      ? '<span class="row-note">No newline at the end of the file</span>'
      : ''
  const line = d.file.status === 'deleted' ? 0 : d.lines[i]
  const open = line
    ? `<button class="row-open" type="button" tabindex="-1" data-open="${line}" aria-label="Open line ${line} in Orca" title="Open line ${line} in Orca (o)">${ICON.openFile}</button>`
    : ''
  const where = now ?? old
  const add = `<button class="row-add" type="button" tabindex="-1" data-add aria-label="Comment on line ${where}" title="Comment (c); drag or Shift-press for several lines">${ICON.chat}</button>`
  const said = SAID[type]
  return `<div class="${cls}" role="row" id="item-${item}" data-item="${item}" aria-rowindex="${item + 1}"><span class="gut"><span class="row-act" role="gridcell">${add}${open}</span><span class="ln" role="gridcell">${old ?? ''}</span><span class="ln" role="gridcell">${now ?? ''}</span><span class="sign" role="gridcell"${said ? ` aria-label="${said}"` : ''}>${type === ' ' ? '' : type}</span></span><span class="tx" role="gridcell">${body}${more}${newline}</span></div>`
}

function barHtml(d: Drawn, item: number, bar: Bar): string {
  if (bar.kind === 'note')
    return `<div class="note-gap" role="presentation" id="item-${item}" data-item="${item}" style="height:${bar.height}px"></div>`
  const active = item === d.active ? ' is-active' : ''
  const row = (cls: string, inner: string, title: string) =>
    `<div class="bar ${cls}${active}" role="row" id="item-${item}" data-item="${item}" aria-rowindex="${item + 1}" title="${esc(title)}"><span class="bar-in" role="gridcell">${inner}</span></div>`
  if (bar.kind === 'fold') {
    const n = bar.rows[1] - bar.rows[0] + 1
    return row(
      'bar-fold',
      `${ICON.unfold}<span>${n.toLocaleString('en-US')} unchanged lines</span>`,
      'Show these lines',
    )
  }
  const { step, number } = bar.mark
  if (d.view?.leftOut) return row('bar-step', `${ICON.warn}<b>Not in any flow</b>`, '')
  const on = step.id === d.selected
  const range = on ? d.checks?.get(bar.row) : undefined
  const check = range
    ? checkHtml(range.on ? 'yes' : 'no', range.name, `data-check="${range.n}"`, { key: 'v' }) +
      `<span class="bar-lines">${esc(range.lines)}</span>`
    : ''
  return row(
    `bar-step${on ? ' is-chosen' : ''}`,
    `${check}${KIND[step.kind].icon}<b>${number} · ${esc(step.label)}</b>${on ? '<span class="bar-note">Selected step</span>' : ''}`,
    on ? '' : 'Select this step',
  )
}

/** Items `from` to `to`, the last one left out. */
export function itemsHtml(d: Drawn, from: number, to: number): string {
  const language = languageOf(d.file.path)
  let out = ''
  for (let i = from; i < to; i++) {
    const n = d.items.at[i]
    out += n < 0 ? barHtml(d, i, d.items.bars[-1 - n]) : rowHtml(d, i, n, language)
  }
  return out
}

/** The marks beside the scrollbar, as percentages of the whole: the lines of the flow on the left and
 * the changes on the right (`file`), and the lines of the selected step (`step`). Marks closer than a
 * five hundredth join. */
export function rulerHtml(
  d: Pick<Drawn, 'rows' | 'items' | 'marks' | 'selected'>,
  height: number,
  what: 'file' | 'step',
): string {
  const total = Math.max(d.items.top[d.items.at.length], height, 1)
  const spans = (ranges: readonly Range[]): [number, number][] => {
    const out: [number, number][] = []
    for (const [a, b] of ranges) {
      const from = d.items.top[itemOfRow(d.items, a)] / total
      const to = d.items.top[itemOfRow(d.items, b) + 1] / total
      const last = out[out.length - 1]
      if (last && from - last[1] < 1 / 500) last[1] = Math.max(last[1], to)
      else out.push([from, to])
    }
    return out
  }
  const draw = (cls: string, ranges: readonly Range[]) =>
    spans(ranges)
      .map(
        ([a, b]) =>
          `<i class="${cls}" style="top:${(a * 100).toFixed(2)}%;height:${((b - a) * 100).toFixed(2)}%"></i>`,
      )
      .join('')
  if (what === 'step')
    return draw('tick-chosen', d.marks.find((m) => m.step.id === d.selected)?.ranges ?? [])
  const of = (type: '+' | '-') => {
    const out: Range[] = []
    d.rows.forEach((r, i) => {
      if (r[0] !== type) return
      const last = out[out.length - 1]
      if (last && last[1] === i - 1) last[1] = i
      else out.push([i, i])
    })
    return out
  }
  return (
    draw('tick-held', joined(d.marks.flatMap((m) => m.ranges))) +
    draw('tick-del', of('-')) +
    draw('tick-add', of('+'))
  )
}

const mode = (m: string | null) => (m ? m.slice(-3) : '')
const SPECIAL: Record<string, string> = { '120000': 'symlink', '160000': 'submodule' }

/** What the header says about the file beyond its counts. */
export function fileNotes(file: FileEntry): string[] {
  const out: string[] = []
  if (file.old && file.old !== file.path) out.push(`Renamed from ${file.old}`)
  const special = SPECIAL[file.newMode ?? file.oldMode ?? '']
  if (special) out.push(special === 'symlink' ? 'Symlink' : 'Submodule')
  if (file.oldMode && file.newMode && file.oldMode !== file.newMode)
    out.push(
      file.oldMode.slice(0, 3) === file.newMode.slice(0, 3)
        ? `Mode ${mode(file.oldMode)} to ${mode(file.newMode)}`
        : 'File type changed',
    )
  if (file.status === 'deleted') out.push('Deleted: there is no file to open in Orca')
  if (file.status === 'unchanged') out.push('Not changed')
  return out
}

/** Why a file has no lines to show. */
export function noRows(file: FileEntry): string {
  if (file.binary) return 'A binary file has no lines to show.'
  if (file.status === 'renamed') return 'Renamed, with the same content.'
  if (file.oldMode !== file.newMode && file.status === 'modified')
    return "Only the file's mode changed."
  return 'This file is empty.'
}
