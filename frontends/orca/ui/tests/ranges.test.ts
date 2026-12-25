// What is reviewed of a step, a file and a review (frontends/orca/ui/ranges.ts), and how the pages show it.
import { assert, test } from 'orca/testing'
import type { Feedback, FileEntry, Step, StepMarks, StepRange } from '../../src/protocol'
import type { View } from '../model'
import { fileHeadHtml, markHtml, progress, stepHtml, treeHtml } from '../panes'
import {
  atRange,
  doneSteps,
  fileMarks,
  linesText,
  marking,
  markInView,
  rangeLines,
  rangesDone,
  withMark,
} from '../ranges'

const REVIEW = { diff: 'two' }
const range = (file: string, first: number, reviewed = false, last = first): StepRange => ({
  file,
  rows: [first - 1, last - 1],
  side: 'new',
  lines: [first, last],
  core: [first - 1, last - 1],
  reviewed,
})
const step = (id: string, ranges: StepRange[], alone = !ranges.length): StepMarks => ({
  id,
  ranges,
  alone,
  reviewed: !alone && ranges.every((r) => r.reviewed),
})
const feedback = (flows: Record<string, StepMarks[]>, diff = REVIEW.diff): Feedback => ({
  overall: '',
  overallUpdated: '',
  comments: [],
  tests: {},
  reviewed: {},
  sends: [],
  steps: { diff, flows: Object.entries(flows).map(([id, steps]) => ({ id, steps })) },
})
const file = (path: string, status: FileEntry['status'] = 'modified') =>
  ({
    path,
    status,
    old: null,
    added: 1,
    removed: 0,
    noFinalNewline: [],
  }) as unknown as FileEntry
const count = (html: string, part: RegExp) => html.match(part)?.length ?? 0

test('a mark made on another diff does not count', () => {
  const reviewed = { f: { s: { diff: 'one', at: '' }, t: { diff: 'two', at: '' } } }
  const data = { ...feedback({}), reviewed, steps: undefined }
  const of = (id: string) => marking(data, REVIEW, 'f', id)
  assert.deepEqual([of('s'), of('t'), of('u')], ['earlier', 'yes', 'no'])
  // Nor do the ranges of another diff.
  const old = feedback({ f: [step('s', [range('a.ts', 1, true)])] }, 'one')
  assert.equal(marking(old, REVIEW, 'f', 's'), 'no')
  assert.equal(rangesDone(old, REVIEW), undefined)
  assert.equal(fileMarks(old, REVIEW, 'f', 's').size, 0)
  const [r] = old.steps!.flows[0].steps[0].ranges
  const change = {
    do: 'range-unmark' as const,
    diff: 'two',
    ranges: [{ file: r.file, rows: r.core }],
  }
  assert.deepEqual(withMark(old, change).steps, old.steps)
})

test('the progress counts a range that steps share once', () => {
  const data = feedback({
    f: [
      step('s', [range('a.ts', 1, true), range('a.ts', 20)]),
      step('t', [range('a.ts', 1, true)]),
    ],
    g: [step('u', [range('b.ts', 1)])],
  })
  assert.deepEqual(rangesDone(data, REVIEW), [1, 3])
  const views = ['f', 'g'].map(
    (id) =>
      ({
        id,
        leftOut: false,
        steps: (id === 'f' ? ['s', 't'] : ['u']).map((s) => ({ id: s })),
      }) as unknown as View,
  )
  const done = doneSteps(data, REVIEW, views)
  assert.deepEqual([...done.get('f')!, ...done.get('g')!], ['t'])
  const { html } = progress(views, done, rangesDone(data, REVIEW))!
  assert.match(html, /<b>1 of 3<\/b> steps,<.*><b>1 of 3<\/b> ranges reviewed/)
})

test("a file's check stands for the selected step, else the flow, else the whole file", () => {
  const data = feedback({
    f: [
      step('s', [range('a.ts', 1, true), range('a.ts', 20)]),
      step('t', [range('a.ts', 1, true), range('b.ts', 1)]),
    ],
    g: [step('u', [range('a.ts', 40), range('c.ts', 1, true)])],
  })
  const of = (flow: string | null, id: string | null) =>
    [...fileMarks(data, REVIEW, flow, id)]
      .map(([path, m]) => `${path} ${m.of} ${m.done}/${m.ranges.length}`)
      .sort()
  assert.deepEqual(of('f', 's'), ['a.ts step 1/2', 'b.ts flow 0/1', 'c.ts file 1/1'])
  assert.deepEqual(of('f', 't'), ['a.ts step 1/1', 'b.ts step 0/1', 'c.ts file 1/1'])
  assert.deepEqual(of('g', null), ['a.ts flow 0/1', 'b.ts file 0/1', 'c.ts flow 1/1'])
  assert.deepEqual(of(null, null), ['a.ts file 1/3', 'b.ts file 0/1', 'c.ts file 1/1'])
})

test('the key marks the range in view and names the next one not reviewed', () => {
  const [a, b, c] = [range('a.ts', 1), range('a.ts', 20, true), range('b.ts', 1)]
  assert.deepEqual(markInView([a, b, c], a), { change: a, next: c })
  // From the last one it goes on at the first.
  assert.deepEqual(markInView([a, b, c], c), { change: c, next: a })
  // A reviewed one is taken back, and the reader stays there.
  assert.deepEqual(markInView([a, b, c], b), { change: b })
  // With none in view, it only goes to one.
  assert.deepEqual(markInView([a, b, c], undefined), { change: undefined, next: a })
  assert.deepEqual(markInView([b], undefined), { change: undefined, next: undefined })
  assert.deepEqual(markInView([a, b], a), { change: a, next: undefined })
})

test('a range names its lines and leads to the first', () => {
  const old: StepRange = { ...range('a.ts', 3, false, 5), side: 'old' }
  assert.deepEqual([rangeLines(old), linesText(old)], ['old 3-5', 'Old lines 3-5'])
  assert.deepEqual([rangeLines(range('a.ts', 7)), linesText(range('a.ts', 7))], ['7', 'Line 7'])
  assert.deepEqual(atRange(old, 'two'), { diff: 'two', side: 'old', line: 3 })
})

test('the selected step lists its ranges with their checks, also a single one', () => {
  const s: Step = {
    id: 's',
    label: 'S',
    kind: 'step',
    change: 'changed',
    refs: [
      { file: 'src/a.ts', lines: [1, 30], side: 'new' },
      { file: 'gone.ts', lines: [1, 2], side: 'old' },
      { file: 'src/same.ts', lines: [4, 4], side: 'new' },
      { file: 'src/late.ts', lines: [9, 9], side: 'new', diff: 'one' },
    ],
  }
  const view: View = { id: 'f', name: 'F', steps: [s], edges: [], color: 1, leftOut: false }
  const files = [file('src/a.ts'), file('gone.ts', 'deleted'), file('src/same.ts')]
  const gone: StepRange = { ...range('gone.ts', 1, false, 2), side: 'old' }
  const ranges = [range('src/a.ts', 1, true), range('src/a.ts', 30), gone]
  const html = stepHtml(view, s, files, 'src/a.ts', 'no', ranges)
  assert.match(html, /Ranges <span>1\/3 reviewed<\/span>/)
  assert.equal(count(html, /role="checkbox"/g), 3)
  assert.match(html, /aria-checked="true"[^>]*aria-label="Line 1 of a\.ts"/)
  assert.match(html, /aria-checked="false"[^>]*aria-label="Old lines 1-2 of gone\.ts"/)
  // The code with no range keeps its line, without a check: unchanged code, and an outdated reference.
  assert.equal(count(html, /data-ref="/g), 1)
  assert.match(html, /data-ref="2"[^>]*data-path="src\/same\.ts"/)
  assert.match(html, /was 9/)
  assert.equal(count(html, /data-open-range=/g), 2)
  // One range has its check too, and nothing is said of ranges before they are known.
  assert.equal(count(stepHtml(view, s, files, null, 'no', [ranges[0]]), /role="checkbox"/g), 1)
  assert.equal(count(stepHtml(view, s, files), /role="checkbox"|class="ranges/g), 0)
})

test("the step's button says how many of its ranges are done", () => {
  const ranges = [range('a.ts', 1, true), range('a.ts', 20)]
  const part = markHtml('no', ranges)
  assert.match(part, /aria-pressed="mixed"/)
  assert.match(part, /aria-label="Mark reviewed, 1 of 2 ranges done"/)
  assert.match(markHtml('no', [ranges[1]]), /aria-pressed="false".*aria-label="Mark reviewed"/)
  assert.match(markHtml('yes', [ranges[0]]), /aria-pressed="true"/)
  // An outdated step whose other ranges are all done is not reviewed, and not done in part.
  assert.match(markHtml('earlier', [ranges[0]]), /aria-pressed="false".*earlier version/)
})

test('a file has its check in the list and over the code, and none without a range', () => {
  const data = feedback({ f: [step('s', [range('src/a.ts', 1, true), range('src/a.ts', 20)])] })
  const marks = fileMarks(data, REVIEW, 'f', 's')
  const row = (path: string) => ({ kind: 'file' as const, depth: 0, file: file(path) })
  const html = treeHtml([row('src/a.ts'), row('src/<b>.ts')], {
    view: undefined,
    steps: new Map(),
    chosen: new Set(),
    current: null,
    tab: null,
    marks,
  })
  assert.equal(count(html, /role="checkbox"/g), 1)
  assert.match(
    html,
    /aria-checked="mixed"[^>]*aria-label="a\.ts: 1 of 2 ranges of this step reviewed"/,
  )
  assert.match(
    html,
    /role="treeitem"[^>]*aria-label="a\.ts, [^"]*1 of 2 ranges of this step reviewed"/,
  )
  const head = fileHeadHtml(file('src/a.ts'), 0, marks.get('src/a.ts'))
  assert.match(head, /aria-checked="mixed"[^>]*data-action="mark-file"/)
  assert.match(head, /Mark them all/)
  assert.ok(!fileHeadHtml(file('src/b.ts')).includes('mark-file'))
})
