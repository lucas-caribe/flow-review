// What the tab works out from a review (frontends/orca/ui/model.ts).
import { assert, test } from 'orca/testing'
import type { FileEntry, Flow, Ref, Review, Row, Step } from '../../src/protocol'
import {
  LEFT_OUT,
  filesOf,
  inRanges,
  isOutdated,
  joined,
  keepPlace,
  leftOutRanges,
  openLines,
  placeAgain,
  refRanges,
  rowOfLine,
  sameRow,
  stepRanges,
  viewsOf,
} from '../model'

/** Rows from marked lines: ` a`, `-b`, `+c`. */
function rowsOf(...lines: string[]): Row[] {
  let old = 0
  let now = 0
  return lines.map((l): Row => {
    const text = l.slice(1)
    if (l[0] === '+') return ['+', null, ++now, text]
    if (l[0] === '-') return ['-', ++old, null, text]
    return [' ', ++old, ++now, text]
  })
}
const ref = (a: number, b: number, side: Ref['side'] = 'new', file = 'a.py'): Ref => ({
  file,
  lines: [a, b],
  side,
})
const step = (id: string, ...refs: Ref[]): Step => ({
  id,
  label: id,
  kind: 'step',
  change: 'changed',
  refs,
})
const flow = (id: string, ...steps: Step[]): Flow => ({ id, name: id, steps, edges: [] })
const file = (path: string, more: Partial<FileEntry> = {}): FileEntry => ({
  path,
  old: null,
  status: 'modified',
  oldMode: '100644',
  newMode: '100644',
  binary: false,
  noFinalNewline: [],
  added: 1,
  removed: 0,
  rowCount: 1,
  rows: 'files/00001.json',
  ...more,
})
const review = (flows: Flow[], leftOut: Ref[] = []): Review => ({
  id: 'fr-12',
  title: 'A change',
  created: '',
  updated: '',
  root: '/r',
  branch: 'main',
  base: { ref: 'HEAD', commit: null },
  head: null,
  diff: '22fcad7ebcf32e62',
  written: '22fcad7ebcf32e62',
  coverage: { changed: 0, inFlows: 0, leftOut },
  overview: { built: [], requirements: [] },
  flows,
  tests: [],
  files: [file('a.py'), file('b.py'), file('c.py')],
})

const ROWS = rowsOf('-w', ' a', '-x', '-y', '+b', ' c', '-z', ' d')

test('a new-side reference takes its lines and the deleted rows next to them', () => {
  // New lines: a 1, b 2, c 3, d 4. Deleted rows follow new line 0, 1, 1 and 3.
  assert.deepEqual(refRanges(ROWS, ref(1, 1)), [[0, 3]])
  assert.deepEqual(refRanges(ROWS, ref(2, 2)), [[2, 4]])
  assert.deepEqual(refRanges(ROWS, ref(3, 3)), [[5, 6]])
  assert.deepEqual(refRanges(ROWS, ref(4, 4)), [[6, 7]])
  assert.deepEqual(refRanges(ROWS, ref(1, 4)), [[0, 7]])
})

test('an old-side reference takes the rows with those old lines, and no added row', () => {
  assert.deepEqual(refRanges(ROWS, ref(1, 2, 'old')), [[0, 1]])
  assert.deepEqual(refRanges(ROWS, ref(4, 5, 'old')), [
    [3, 3],
    [5, 5],
  ])
})

test("a step's references to one file are joined, and those to another left out", () => {
  const s = step('s', ref(1, 1), ref(2, 2), ref(4, 4), ref(1, 1, 'new', 'b.py'))
  assert.deepEqual(stepRanges(ROWS, s, 'a.py'), [
    [0, 4],
    [6, 7],
  ])
})

test('ranges join when they touch, and a row is found in them', () => {
  const ranges = joined([
    [8, 9],
    [0, 2],
    [3, 4],
  ])
  assert.deepEqual(ranges, [
    [0, 4],
    [8, 9],
  ])
  assert.deepEqual(
    [0, 4, 5, 7, 8, 9, 10].map((i) => inRanges(ranges, i)),
    [true, true, false, false, true, true, false],
  )
})

test('the lines in no flow are the changed rows the coverage names, and no row beside them', () => {
  assert.deepEqual(leftOutRanges(ROWS, [ref(2, 2)], 'a.py'), [[4, 4]])
  assert.deepEqual(
    leftOutRanges(ROWS, [ref(3, 5, 'old')], 'a.py'),
    [
      [2, 3],
      [6, 6],
    ].filter(([a]) => a !== 6) as [number, number][],
  )
})

test('a deleted row opens on the closest line that exists now, the one below when two are', () => {
  assert.deepEqual([...openLines(ROWS)], [1, 1, 1, 2, 2, 3, 4, 4])
  assert.deepEqual([...openLines(rowsOf('-a', '-b'))], [1, 1])
})

test('lines in no flow are listed after the flows, a step for each file', () => {
  assert.equal(viewsOf(review([flow('f', step('s'))])).length, 1)
  const views = viewsOf(
    review([flow('f', step('s'))], [ref(1, 3, 'new', 'b.py'), ref(2, 2, 'old', 'b.py')]),
  )
  assert.equal(views[1].id, LEFT_OUT)
  assert.deepEqual(
    views[1].steps.map((s) => s.id),
    ['b.py'],
  )
  assert.match(views[1].steps[0].note!, /^4 changed lines in `b\.py`/)
})

test('an update keeps the flow, the step and the file while they exist', () => {
  const place = { flow: 'g', step: 't', file: 'c.py' }
  const g = flow('g', step('s', ref(1, 1)), step('t', ref(1, 1, 'new', 'b.py')))
  const at = (flows: Flow[], files = review([]).files) =>
    keepPlace(place, viewsOf(review(flows)), files)
  assert.deepEqual(at([flow('f', step('t')), g]), place)
  // The file is gone: the step's.
  assert.equal(at([g], [file('a.py'), file('b.py')]).file, 'b.py')
  // The step is gone: the first of the flow, with its file.
  assert.deepEqual(at([flow('g', step('s', ref(1, 1)))]), { flow: 'g', step: 's', file: 'a.py' })
  // The flow is gone: the first flow.
  assert.deepEqual(at([flow('f', step('t', ref(1, 1)))]), { flow: 'f', step: 't', file: 'a.py' })
})

test('a row is found again by its text, the closest one when several have it', () => {
  const before = rowsOf(' a', ' }', ' b', ' }', '+c')
  assert.equal(sameRow(before, 3, rowsOf('+0', ' a', ' }', ' b', ' }', '+c')), 4)
  assert.equal(sameRow(before, 4, rowsOf(' a', ' c')), null)
  assert.equal(sameRow(before, 2, before), 2)
})

test('an outdated reference takes no rows and names no file, and marks its step', () => {
  const lost = { ...ref(1, 1), diff: '0000000000000000' }
  const s = step('s', lost, ref(2, 2, 'new', 'b.py'))
  assert.deepEqual(stepRanges(ROWS, s, 'a.py'), [])
  assert.deepEqual(filesOf(s), ['b.py'])
  assert.deepEqual([isOutdated(s), isOutdated(step('t', ref(1, 1)))], [true, false])
})

test('the reader stays on a file that was renamed', () => {
  const files = [file('new.py', { old: 'a.py', status: 'renamed' }), file('b.py')]
  const views = viewsOf(review([flow('f', step('s', ref(1, 1, 'new', 'b.py')))]))
  const place = keepPlace({ flow: 'f', step: 's', file: 'a.py' }, views, files)
  assert.equal(place.file, 'new.py')
})

test('the reader stays at the same code when lines come and go around it', () => {
  const before = rowsOf(' a', ' ', ' b', ' ', ' c', ' ', ' d')
  const after = rowsOf('+x', ' ', ' a', ' ', '+y', ' ', ' c', ' ', ' d')
  // The blank line under `b` is known by `c`; `b` is gone, and its place is over `c` too.
  assert.equal(placeAgain(before, 3, after), 5)
  assert.equal(placeAgain(before, 2, after), 4)
  assert.equal(placeAgain(before, 6, after), 8)
  assert.equal(placeAgain(before, 5, rowsOf('+1', '+2')), 1)
})

test('a line is found on its own side, or not at all', () => {
  const rows = rowsOf(' a', '-b', '+c', ' d')
  assert.equal(rowOfLine(rows, { side: 'new', line: 2 }), 2)
  assert.equal(rowOfLine(rows, { side: 'old', line: 2 }), 1)
  assert.equal(rowOfLine(rows, { side: 'new', line: 9 }), -1)
})
