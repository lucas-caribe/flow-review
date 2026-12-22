// Where the reviewer's entries belong in a review: a comment's rows in the diff, the flow and step
// they are part of, the comments' order and whether a step counts as reviewed. Pure functions, so the
// tests read them in Node.
import type { Comment, Feedback, FileEntry, Review, Row } from '../src/protocol'
import { joined, type Range, type View } from './model'

const lineOf = (r: Row) => `${r[0]} ${r[1]} ${r[2]}`

/** The rows each comment is on, in the rows of its file in the diff it was made on: from the first row
 * of its code to the last. A comment whose code is not there is left out. */
export function placeComments(
  rows: readonly Row[],
  comments: readonly Comment[],
): Map<string, Range> {
  const out = new Map<string, Range>()
  const wanted = new Map<string, number>()
  for (const { code } of comments)
    for (const r of code.length ? [code[0], code[code.length - 1]] : []) wanted.set(lineOf(r), -1)
  if (!wanted.size) return out
  rows.forEach((row, i) => {
    const line = lineOf(row)
    if (wanted.has(line)) wanted.set(line, i)
  })
  for (const { id, code } of comments) {
    if (!code.length) continue
    const first = wanted.get(lineOf(code[0]))!
    const last = wanted.get(lineOf(code[code.length - 1]))!
    if (first >= 0 && last >= first) out.set(id, [first, last])
  }
  return out
}

/** Whether a comment is on the diff the review is about, and so has a place in its code. One that is
 * not is outdated: its code was not found when the diff was loaded. */
export const isCurrent = (c: Pick<Comment, 'diff'>, review: Pick<Review, 'diff'> | null): boolean =>
  c.diff === review?.diff

/** The outdated comments of a file of the review, also those made on it under its former path. */
export function outdatedOf(
  comments: readonly Comment[],
  review: Pick<Review, 'diff' | 'files'>,
  file: Pick<FileEntry, 'path' | 'old'>,
): Comment[] {
  const here = (path: string) =>
    path === file.path || (path === file.old && !review.files.some((f) => f.path === path))
  return comments
    .filter((c) => !isCurrent(c, review) && here(c.file))
    .sort((a, b) => a.lines[0] - b.lines[0] || a.lines[1] - b.lines[1])
}

/** The flow and step that rows belong to: the selected flow first, and the selected step first in
 * it. `marks` holds each flow's steps with the rows they take in the file. */
export function contextOf(
  views: readonly View[],
  marks: ReadonlyMap<string, readonly { step: { id: string }; ranges: Range[] }[]>,
  [first, last]: Range,
  flow: string | null,
  step: string | null,
): { flow: string; step: string } | null {
  const order = [...views].sort((a, b) => Number(b.id === flow) - Number(a.id === flow))
  for (const v of order) {
    if (v.leftOut) continue
    const held = (marks.get(v.id) ?? []).filter((m) =>
      m.ranges.some(([a, b]) => a <= last && b >= first),
    )
    const chosen = held.find((m) => v.id === flow && m.step.id === step) ?? held[0]
    if (chosen) return { flow: v.id, step: chosen.step.id }
  }
  return null
}

/** The lines of a comment or of selected rows, as `label` in cli/flow_review_cli/feedback.py words
 * them. */
export function linesLabel(code: readonly Row[]): string {
  const now = code.map((r) => r[2]).filter((n): n is number => n !== null)
  const old = code.map((r) => r[1]).filter((n): n is number => n !== null)
  const lines = now.length ? now : old
  if (!lines.length) return ''
  const a = lines[0]
  const b = lines[lines.length - 1]
  const text = a === b ? `L${a}` : `L${a}-${b}`
  if (!now.length) return `old ${text}`
  return code.some((r) => r[0] === '-') ? `${text} (with removed lines)` : text
}

/** The comments by file and then by line, as `gather` in cli/flow_review_cli/feedback.py orders
 * them. */
export function byFile(comments: readonly Comment[]): [file: string, comments: Comment[]][] {
  const sorted = [...comments].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.lines[0] - b.lines[0] ||
      a.lines[1] - b.lines[1],
  )
  const out = new Map<string, Comment[]>()
  for (const c of sorted) out.set(c.file, [...(out.get(c.file) ?? []), c])
  return [...out]
}

/** Whether a step counts as reviewed: marked on this diff, on an earlier one, or not at all. */
export type Marking = 'yes' | 'earlier' | 'no'
export function marking(
  data: Feedback | null,
  review: Pick<Review, 'diff'>,
  flow: string,
  step: string,
): Marking {
  const mark = data?.reviewed[flow]?.[step]
  return !mark ? 'no' : mark.diff === review.diff ? 'yes' : 'earlier'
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

/** The tests of the review that have a result, and their number. */
export function testsDone(data: Feedback | null, review: Pick<Review, 'tests'>): [number, number] {
  return [review.tests.filter((t) => data?.tests[t.id]?.result).length, review.tests.length]
}

/** The rows that show a comment: each range, joined. */
export const commented = (places: ReadonlyMap<string, Range>): Range[] =>
  joined([...places.values()])
