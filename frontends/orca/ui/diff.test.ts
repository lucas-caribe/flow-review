// The diff as items (frontends/orca/ui/diff.ts) and the panes' markup (frontends/orca/ui/panes.ts).
import { assert, test } from 'orca/testing'
import type { FileEntry, Review, Row, Step } from '../src/protocol'
import {
  bareEnds,
  columns,
  fileNotes,
  headOf,
  itemAt,
  itemOfRow,
  itemsHtml,
  itemsOf,
  LINE_MAX,
  noRows,
  rulerHtml,
  type Drawn,
} from './diff'
import { openLines, viewsOf, type View } from './model'
import { chartHtml, overviewHtml, overviewTotals, stepHtml, timeText } from './panes'
import { ICON } from './view'

const same = (n: number, text = 'x'): Row => [' ', n, n, text]
const lines = (n: number) => Array.from({ length: n }, (_, i) => same(i + 1))
const px = { row: 20, bar: 24 }
const step = (id: string, more: Partial<Step> = {}): Step => ({
  id,
  label: id,
  kind: 'step',
  change: 'changed',
  refs: [],
  ...more,
})
const file = (more: Partial<FileEntry> = {}): FileEntry => ({
  path: 'src/a.ts',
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
function drawn(rows: Row[], more: Partial<Drawn> = {}): Drawn {
  const marks = more.marks ?? []
  const f = more.file ?? file()
  return {
    file: f,
    rows,
    lines: openLines(rows),
    ends: bareEnds(f, rows),
    items: itemsOf(rows, [], marks, px),
    view: undefined,
    marks,
    selected: null,
    active: 0,
    ...more,
  }
}
const html = (d: Drawn) => itemsHtml(d, 0, d.items.at.length)

test('unchanged lines fold, but for four around a change and the lines of a flow', () => {
  const rows = lines(100)
  rows[50] = ['+', null, 51, 'new']
  const items = itemsOf(rows, [[80, 81]], [], px)
  assert.deepEqual(
    items.bars.map((b) => b.kind === 'fold' && b.rows),
    [
      [0, 45],
      [55, 75],
      [86, 99],
    ],
  )
  assert.equal(items.at.length, 3 + 9 + 10)
  assert.equal(items.top[items.at.length], 3 * 24 + 19 * 20)
  // A fold that would hide three lines is not worth its row.
  assert.equal(itemsOf(rows.slice(0, 58), [], [], px).bars.length, 1)
  assert.equal(itemsOf(lines(30), [], [], px).at.length, 30)
})

test("a step's heading is above each block of its lines, and a jump shows it", () => {
  const marks = [
    { step: step('a'), number: 1, ranges: [[2, 4]] as [number, number][] },
    { step: step('b'), number: 2, ranges: [[2, 2]] as [number, number][] },
  ]
  const items = itemsOf(lines(8), [], marks, px)
  assert.deepEqual([...items.at], [0, 1, -1, -2, 2, 3, 4, 5, 6, 7])
  assert.equal(itemOfRow(items, 2), 4)
  assert.equal(headOf(items, 4), 2)
  assert.equal(itemAt(items, 0), 0)
  assert.equal(itemAt(items, 41), 2)
  assert.equal(itemAt(items, 1e9), 9)
})

test('the row of a fold is found by any row in it', () => {
  const rows = lines(100)
  rows[50] = ['+', null, 51, 'new']
  const items = itemsOf(rows, [], [], px)
  assert.equal(itemOfRow(items, 20), 0)
  assert.equal(itemOfRow(items, 99), items.at.length - 1)
})

test('a row carries its marks: the change, the flow, the selected step and the rest', () => {
  const marks = [
    { step: step('a'), number: 1, ranges: [[0, 0]] as [number, number][] },
    { step: step('b'), number: 2, ranges: [[1, 1]] as [number, number][] },
  ]
  const rows: Row[] = [['-', 1, null, 'a'], ['+', null, 1, '<b>'], same(2)]
  const out = html(drawn(rows, { marks, selected: 'a' }))
  assert.match(out, /class="row del held chosen"/)
  assert.match(out, /class="row add held other"/)
  assert.match(out, /class="row other"/)
  assert.ok(out.includes('&lt;') && !out.includes('<b>&lt;b'))
  assert.match(out, /Selected step/)
  assert.match(out, /aria-label="deleted"/)
})

test('a deleted line opens where it was, and a deleted file offers nothing to open', () => {
  const rows: Row[] = [same(1), ['-', 2, null, 'a'], ['+', null, 2, 'b']]
  assert.deepEqual(
    [...html(drawn(rows)).matchAll(/data-open="(\d+)"/g)].map((m) => m[1]),
    ['1', '2', '2'],
  )
  const gone = file({ status: 'deleted' })
  assert.ok(!html(drawn([['-', 1, null, 'a']], { file: gone })).includes('data-open'))
  assert.match(fileNotes(gone).join(), /no file to open in Orca/)
})

test('a very long line is cut and says so, and a missing last newline is told', () => {
  const rows: Row[] = [
    ['+', null, 1, 'x'.repeat(LINE_MAX + 1500)],
    ['-', 1, null, 'end'],
    ['+', null, 2, 'end'],
  ]
  const out = html(drawn(rows, { file: file({ noFinalNewline: ['old'] }) }))
  assert.ok(out.includes('x'.repeat(LINE_MAX)) && !out.includes('x'.repeat(LINE_MAX + 1)))
  assert.match(out, /1,500 more characters/)
  assert.equal(out.match(/No newline at the end/g)?.length, 1)
  assert.equal(columns(rows), LINE_MAX)
  assert.equal(columns([same(1, '\t漢a')]), 7)
})

test('the ruler stays small for a file of any length', () => {
  const rows = lines(100_000).map((r, i): Row => (i % 2 ? ['+', null, r[2], 'x'] : r))
  const out = rulerHtml(drawn(rows), 800, 'file')
  assert.ok(out.length < 60_000)
})

test('a file with no rows says why', () => {
  assert.match(noRows(file({ binary: true })), /binary/)
  assert.match(noRows(file({ status: 'renamed' })), /same content/)
  assert.match(noRows(file({ oldMode: '100644', newMode: '100755' })), /mode changed/)
  assert.match(noRows(file()), /empty/)
  assert.deepEqual(fileNotes(file({ status: 'renamed', old: 'b.ts', newMode: '100755' })), [
    'Renamed from b.ts',
    'Mode 644 to 755',
  ])
})

const review = (): Review => ({
  id: '20260131-3fa9c1',
  title: 'T',
  created: '',
  updated: '',
  root: '/r',
  branch: null,
  base: { ref: 'main', commit: null },
  head: 'abcdef0123',
  diff: '22fcad7ebcf32e62',
  coverage: {
    changed: 1000,
    inFlows: 999,
    leftOut: [{ file: 'src/a.ts', lines: [1, 1], side: 'new' }],
  },
  overview: {
    built: ['**Bold** `<i>`'],
    requirements: [{ id: '<x>', title: 'R', status: 'partial', flows: ['f', 'gone'] }],
  },
  flows: [
    {
      id: 'f',
      name: '<Flow>',
      steps: [step('s', { label: '"<s>"' }), step('t', { change: 'new' })],
      edges: [['s', 't', '<yes>']],
    },
  ],
  tests: [],
  files: [file(), file({ path: 'b', status: 'unchanged', added: 0 })],
})

test('the overview counts the changed files, rounds coverage down and links what is left out', () => {
  const r = review()
  const { files, covered, leftOut } = overviewTotals(r)
  assert.deepEqual([files, covered, leftOut], [1, 99, 1])
  const out = overviewHtml(r, viewsOf(r))
  assert.match(out, /1 changed line is not in any flow/)
  assert.ok(out.includes('<b>Bold</b> <code>&lt;i&gt;</code>'))
  assert.ok(out.includes('&lt;x&gt;') && out.includes('&lt;Flow&gt;'))
  assert.equal(out.match(/class="flow-link /g)?.length, 1)
})

test('each step of a chart is a named button, and one takes Tab', () => {
  const v: View = viewsOf(review())[0]
  const out = chartHtml(v, 't')
  assert.equal(out.match(/<button/g)?.length, 2)
  assert.equal(out.match(/tabindex="0"/g)?.length, 1)
  assert.ok(
    out.includes('Step 1 of 2: &quot;&lt;s&gt;&quot;. Step. Changed. leads to &lt;yes&gt;: t'),
  )
})

test('a step names its code, and a deleted file has no way to open it', () => {
  const refs = [
    { file: 'src/a.ts', lines: [3, 9] as [number, number], side: 'new' as const },
    { file: 'gone.ts', lines: [2, 2] as [number, number], side: 'old' as const },
  ]
  const s = step('s', { refs })
  const v: View = { id: 'f', name: 'F', steps: [s], edges: [], color: 1, leftOut: false }
  const out = stepHtml(v, s, [file(), file({ path: 'gone.ts', status: 'deleted' })])
  assert.ok(out.includes('3-9') && out.includes('old 2'))
  assert.equal(out.match(/data-open-ref/g)?.length, 1)
  assert.ok(out.includes(`title="Open in Orca">${ICON.openFile}</button>`))
  assert.match(out, /Deleted, no file to open/)
})

test('a time shows its day only when it is not today', () => {
  const now = new Date('2026-01-31T12:00:00')
  assert.equal(timeText('2026-01-31T09:30:00', now, 'en-GB'), '09:30')
  assert.equal(timeText('2026-01-30T09:30:00', now, 'en-GB'), '30 Jan, 09:30')
  assert.equal(timeText('never', now), '')
})
