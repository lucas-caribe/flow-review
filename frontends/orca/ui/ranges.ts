// The reviewed marks of a review, by the ranges of its steps: which ranges a step or a file stands for,
// what is marked, and how a change shows before the store has it. The command says which ranges a step has
// (`flow-review ranges`, "Marks" in docs/store.md); nothing here works them out. No DOM, so the tests read
// it in Node.
import type { At, Change, Feedback, Review, StepMarks, StepRange } from '../src/protocol'
import { baseName, count, type View } from './model'

/** What tells a range apart: steps that show the same change have ranges with one key. */
export const keyOf = (r: Pick<StepRange, 'file' | 'core'>): string => `${r.core.join()} ${r.file}`

/** The ranges once each, in their order. */
export function unique(ranges: readonly StepRange[]): StepRange[] {
  const seen = new Map<string, StepRange>()
  for (const r of ranges) if (!seen.has(keyOf(r))) seen.set(keyOf(r), r)
  return [...seen.values()]
}
export const doneOf = (ranges: readonly StepRange[]): number =>
  ranges.filter((r) => r.reviewed).length

/** The marks of each step, once they are known for the code on screen. */
const marksOf = (data: Feedback | null, review: Pick<Review, 'diff'>) =>
  data?.steps?.diff === review.diff ? data.steps : undefined
export const stepMarks = (
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
  flow: string,
  step: string,
): StepMarks | undefined =>
  marksOf(data, review)
    ?.flows.find((f) => f.id === flow)
    ?.steps.find((s) => s.id === step)

/** Whether a step counts as reviewed: on this diff, on an earlier one, or not at all. */
export type Marking = 'yes' | 'earlier' | 'no'
export function marking(
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
  flow: string,
  step: string,
): Marking {
  const own = data?.reviewed[flow]?.[step]?.diff
  if (stepMarks(data, review, flow, step)?.reviewed ?? own === review.diff) return 'yes'
  return own && own !== review.diff ? 'earlier' : 'no'
}

/** The reviewed steps of each flow, by flow. */
export function doneSteps(
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
  views: readonly View[],
): Map<string, Set<string>> {
  return new Map(
    views
      .filter((v) => !v.leftOut)
      .map((v) => [
        v.id,
        new Set(
          v.steps.filter((s) => marking(data, review, v.id, s.id) === 'yes').map((s) => s.id),
        ),
      ]),
  )
}

/** The reviewed ranges of the review and all of them, once they are known. */
export function rangesDone(
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
): [done: number, all: number] | undefined {
  const marks = marksOf(data, review)
  if (!marks) return undefined
  const all = unique(marks.flows.flatMap((f) => f.steps.flatMap((s) => s.ranges)))
  return [doneOf(all), all.length]
}

/** The ranges that the check of a file stands for: those of the selected step in it, else of the flow,
 * else all that any step has there. */
export type FileMark = { of: 'step' | 'flow' | 'file'; done: number; ranges: StepRange[] }
export function fileMarks(
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
  flow: string | null,
  step: string | null,
): Map<string, FileMark> {
  const out = new Map<string, FileMark>()
  const flows = marksOf(data, review)?.flows ?? []
  const steps = flows.find((f) => f.id === flow)?.steps ?? []
  const add = (of: FileMark['of'], from: readonly StepMarks[]) => {
    const files = new Map<string, StepRange[]>()
    for (const r of from.flatMap((s) => s.ranges))
      files.set(r.file, [...(files.get(r.file) ?? []), r])
    for (const [path, all] of files) {
      if (out.has(path)) continue
      const ranges = unique(all)
      out.set(path, { of, done: doneOf(ranges), ranges })
    }
  }
  add(
    'step',
    steps.filter((s) => s.id === step),
  )
  add('flow', steps)
  add(
    'file',
    flows.flatMap((f) => f.steps),
  )
  return out
}

/** The lines of a range, as a reference to code shows them. */
export function rangeLines(r: Pick<StepRange, 'side' | 'lines'>): string {
  const [a, b] = r.lines
  return `${r.side === 'old' ? 'old ' : ''}${a === b ? a : `${a}-${b}`}`
}
/** The same in words. */
export function linesText({ side, lines: [a, b] }: Pick<StepRange, 'side' | 'lines'>): string {
  const words = `${side === 'old' ? 'old ' : ''}${a === b ? `line ${a}` : `lines ${a}-${b}`}`
  return words[0].toUpperCase() + words.slice(1)
}
export const rangeName = (r: Pick<StepRange, 'file' | 'side' | 'lines'>): string =>
  `${linesText(r)} of ${baseName(r.file)}`
export const countText = ([done, all]: readonly [number, number], what = 'range'): string =>
  `${done} of ${count(all, what)}`
export const fileMarkName = (path: string, m: FileMark): string =>
  `${baseName(path)}, ${count(m.ranges.length, 'range')} of this ${m.of}`
/** What the check of a file says. */
export const fileMarkText = (m: FileMark): string =>
  `${countText([m.done, m.ranges.length])} of this ${m.of} reviewed`

/** What the key that marks ranges does, by the ranges of the step. `at` is the one in view, if any: it is
 * marked, or its mark is taken back. `next` is the unmarked one to go to: the first after it, from the
 * start again past the end. */
export function markInView(
  ranges: readonly StepRange[],
  at: StepRange | undefined,
): { change?: StepRange; next?: StepRange } {
  if (at?.reviewed) return { change: at }
  const from = at ? ranges.indexOf(at) + 1 : 0
  const next = [...ranges.slice(from), ...ranges.slice(0, from)].find(
    (r) => !r.reviewed && r !== at,
  )
  return { change: at, next }
}

/** Where going to a range leads: its first line, in the diff on screen. */
export const atRange = (r: StepRange, diff: string): At => ({
  diff,
  side: r.side,
  line: r.lines[0],
})

type MarkChange = Extract<Change, { do: 'mark' | 'unmark' | 'range-mark' | 'range-unmark' }>
/** The feedback with a change of marks made, as the store makes it (`store/marks.py`). */
export function withMark(data: Feedback, change: MarkChange): Feedback {
  const reviewed = structuredClone(data.reviewed)
  const own = (flow: string, step: string, diff?: string) => {
    if (diff) (reviewed[flow] ??= {})[step] = { diff, at: '' }
    else delete reviewed[flow]?.[step]
  }
  const { steps: marks } = data
  if ('flow' in change)
    own(change.flow, change.step, change.do === 'mark' ? change.diff : undefined)
  const diff = marks?.diff
  if (!marks || ('diff' in change && change.diff !== diff)) return { ...data, reviewed }

  const every = marks.flows.flatMap((f) => f.steps.map((s) => ({ flow: f.id, step: s })))
  const on = change.do === 'mark' || change.do === 'range-mark'
  const touched = new Set<string>()
  if ('flow' in change) {
    for (const { flow, step } of every)
      if (flow === change.flow && step.id === change.step)
        for (const r of step.ranges) touched.add(keyOf(r))
    // Another marked step keeps the ranges it shares.
    if (!on)
      for (const { flow, step } of every)
        if (reviewed[flow]?.[step.id]?.diff === diff)
          for (const r of step.ranges) touched.delete(keyOf(r))
  } else for (const { file, rows } of change.ranges) touched.add(keyOf({ file, core: rows }))

  const flows = marks.flows.map((f) => ({
    ...f,
    steps: f.steps.map((s): StepMarks => {
      const has = s.ranges.some((r) => touched.has(keyOf(r)))
      const ranges = has
        ? s.ranges.map((r) => (touched.has(keyOf(r)) ? { ...r, reviewed: on } : r))
        : s.ranges
      const all = !s.alone && doneOf(ranges) === ranges.length
      if (has && !('flow' in change)) {
        if (on && all) own(f.id, s.id, diff)
        else if (!on && reviewed[f.id]?.[s.id]?.diff === diff) own(f.id, s.id)
      }
      return { ...s, ranges, reviewed: s.alone ? reviewed[f.id]?.[s.id]?.diff === diff : all }
    }),
  }))
  return { ...data, reviewed, steps: { ...marks, flows } }
}
