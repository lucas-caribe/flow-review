// What the review tab works out from a stored review: which rows a reference takes, the changed lines
// in no flow, and where the reader is. Pure functions, so the tests read them in Node.
import type { FileEntry, Flow, Ref, Review, Row, Side, Step } from '../src/protocol'

/** Rows `from` to `to` of a file, both included. */
export type Range = [from: number, to: number]

/** Sorts ranges and joins the ones that touch or overlap. */
export function joined(ranges: readonly Range[]): Range[] {
  const out: Range[] = []
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  return out
}

/** The rows for which `test` holds, as ranges. */
function where(rows: readonly Row[], test: (row: Row) => boolean): Range[] {
  const out: Range[] = []
  rows.forEach((row, i) => {
    if (!test(row)) return
    const last = out[out.length - 1]
    if (last && last[1] === i - 1) last[1] = i
    else out.push([i, i])
  })
  return out
}

/** The rows a reference takes ("References" in docs/store.md). On the new side `[a, b]` takes the
 * rows whose new line is in `a..b`, and the deleted rows whose previous new line (0 at the start of
 * the file) is in `a-1..b`; on the old side, the rows whose old line is in `a..b`. */
export function refRanges(rows: readonly Row[], ref: Pick<Ref, 'lines' | 'side'>): Range[] {
  const [a, b] = ref.lines
  if (ref.side === 'old') return where(rows, (r) => r[1] !== null && r[1] >= a && r[1] <= b)
  let before = 0
  return where(rows, (r) => {
    if (r[2] === null) return before >= a - 1 && before <= b
    before = r[2]
    return r[2] >= a && r[2] <= b
  })
}

/** The row that shows a line, or -1. */
export const rowOfLine = (rows: readonly Row[], at: { side: Side; line: number }): number =>
  rows.findIndex((r) => r[at.side === 'old' ? 1 : 2] === at.line)

/** Whether a step points at code that was not found when the present code was loaded. */
export const isOutdated = (step: Step): boolean => step.refs.some((r) => r.diff)

/** The rows of `path` that a step takes. An outdated reference takes none. */
export const stepRanges = (rows: readonly Row[], step: Step, path: string): Range[] =>
  joined(step.refs.filter((r) => r.file === path && !r.diff).flatMap((r) => refRanges(rows, r)))

/** The changed rows that `coverage.leftOut` names. Its references hold only lines in no flow, so an
 * unchanged row between them, or a deleted row beside them, is not one of these. */
export function leftOutRanges(rows: readonly Row[], refs: readonly Ref[], path: string): Range[] {
  const spans = (side: Side) =>
    refs.filter((r) => r.file === path && r.side === side).map((r) => r.lines)
  const within = (lines: readonly Ref['lines'][], n: number | null) =>
    n !== null && lines.some(([a, b]) => n >= a && n <= b)
  const added = spans('new')
  const deleted = spans('old')
  return where(rows, (r) =>
    r[0] === '+' ? within(added, r[2]) : r[0] === '-' && within(deleted, r[1]),
  )
}

/** Whether row `i` is in one of the sorted ranges. */
export function inRanges(ranges: readonly Range[], i: number): boolean {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (i < ranges[mid][0]) hi = mid - 1
    else if (i > ranges[mid][1]) lo = mid + 1
    else return true
  }
  return false
}

/** The new-side line to open each row on: its own, or for a deleted line the closest line that
 * exists on the new side, the one below when two are as close. 1 when the file has no line left. */
export function openLines(rows: readonly Row[]): Int32Array {
  const out = new Int32Array(rows.length)
  const near = new Int32Array(rows.length).fill(rows.length)
  const pass = (from: number, to: number, step: 1 | -1) => {
    let line = 0
    let away = 0
    for (let i = from; i !== to; i += step) {
      away++
      if (rows[i][2] !== null) [line, away] = [rows[i][2]!, 0]
      if (line && away < near[i]) [out[i], near[i]] = [line, away]
    }
  }
  pass(rows.length - 1, -1, -1)
  pass(0, rows.length, 1)
  return out.map((line) => line || 1)
}

/** The id of the entry that holds the changed lines in no flow. A flow's id cannot start with `:`. */
export const LEFT_OUT = ':left-out'

/** A flow as the tab lists it. `color` is its number in the palette (--flow-1 and up), 0 for the
 * lines in no flow. */
export type View = Flow & { color: number; leftOut: boolean }
export const PALETTE = 8

const linesIn = (refs: readonly Ref[]): number =>
  refs.reduce((n, r) => n + r.lines[1] - r.lines[0] + 1, 0)
export const count = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The review's flows, then the changed lines in no flow, with a step for each file that has any. */
export function viewsOf(review: Review): View[] {
  const views: View[] = review.flows.map((f, i) => ({
    ...f,
    color: (i % PALETTE) + 1,
    leftOut: false,
  }))
  const { leftOut } = review.coverage
  if (!leftOut.length) return views
  const files = [...new Set(leftOut.map((r) => r.file))]
  views.push({
    id: LEFT_OUT,
    name: 'Not in any flow',
    why: 'Changed lines that none of the flows point at.',
    color: 0,
    leftOut: true,
    edges: [],
    steps: files.map((path) => {
      const refs = leftOut.filter((r) => r.file === path)
      const n = linesIn(refs)
      return {
        id: path,
        label: baseName(path),
        kind: 'step',
        change: 'changed',
        note: `${count(n, 'changed line')} in \`${path}\` that no flow covers. Review ${n === 1 ? 'it' : 'them'} here, or ask for a flow that explains ${n === 1 ? 'it' : 'them'}.`,
        refs,
      }
    }),
  })
  return views
}

/** The rows of `path` that a step of `view` takes. */
export const rangesIn = (view: View, step: Step, rows: readonly Row[], path: string): Range[] =>
  view.leftOut ? leftOutRanges(rows, step.refs, path) : stepRanges(rows, step, path)

/** The files a step points at, in the order of its references. */
export const filesOf = (step: Step): string[] => [
  ...new Set(step.refs.filter((r) => !r.diff).map((r) => r.file)),
]

/** Where the reader is. `step` is null when nothing is selected. */
export type Place = { flow: string | null; step: string | null; file: string | null }

/** The place in `review` closest to `was`: the same flow, step and file when they still exist, else
 * the first step of the flow and the file it points at. */
export function keepPlace(was: Place, views: readonly View[], files: readonly FileEntry[]): Place {
  const has = (path: string | null | undefined): path is string =>
    !!path && files.some((f) => f.path === path)
  const view = views.find((v) => v.id === was.flow) ?? views[0]
  const step = view?.steps.find((s) => s.id === was.step) ?? view?.steps[0]
  const kept = view?.id === was.flow && step?.id === was.step
  // A file renamed since is the same one.
  const on = has(was.file) ? was.file : files.find((f) => f.old && f.old === was.file)?.path
  // A reader who opened another file than the step's stays on it.
  const file =
    on && (kept || !step?.refs.length)
      ? on
      : ((step && filesOf(step).find(has)) ?? on ?? files[0]?.path ?? null)
  return { flow: view?.id ?? null, step: step?.id ?? null, file }
}

/** The row of `rows` that shows what row `at` of `before` showed: the same kind of row with the same
 * text, the one closest to where it was. Null when there is none. */
export function sameRow(before: readonly Row[], at: number, rows: readonly Row[]): number | null {
  const was = before[at]
  if (!was) return null
  const same = (i: number) => rows[i]?.[3] === was[3] && rows[i][0] === was[0]
  // Lines above it may have come or gone: the row's distance to the end is as good a guess as its
  // distance to the start.
  const guesses = [at, rows.length - (before.length - at)]
  for (let d = 0; d < Math.max(rows.length, before.length); d++)
    for (const guess of guesses) {
      if (same(guess + d)) return guess + d
      if (same(guess - d)) return guess - d
    }
  return null
}

/** How far from a row its neighbors are looked at. */
const NEAR = 60
/** Where the reader who had row `at` of `before` on screen is in `rows`: by that row when its text is
 * once in the new rows, else by the closest one that is, else by the closest with the same text. */
export function placeAgain(before: readonly Row[], at: number, rows: readonly Row[]): number {
  const seen = new Map<string, number>()
  rows.forEach((r, i) => seen.set(r[3], seen.has(r[3]) ? -1 : i))
  for (let d = 0; d <= NEAR; d++)
    for (const i of d ? [at + d, at - d] : [at]) {
      const now = before[i] && seen.get(before[i][3])
      if (now !== undefined && now >= 0) return clamp(now - (i - at), rows)
    }
  return sameRow(before, at, rows) ?? clamp(at, rows)
}
const clamp = (i: number, rows: readonly Row[]) => Math.max(0, Math.min(rows.length - 1, i))
