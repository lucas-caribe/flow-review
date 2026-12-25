// The diff as items (frontends/orca/ui/diff.ts) and the panes' markup (frontends/orca/ui/panes.ts).
import { assert, test } from 'orca/testing'
import type { FileEntry, Review, Row, Step } from '../../src/protocol'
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
} from '../diff'
import { openLines, viewsOf, type View } from '../model'
import {
  chartHtml,
  flowMenu,
  flowPickHtml,
  overviewHtml,
  progress,
  overviewTotals,
  stepHtml,
  timeText,
} from '../panes'
import { noteLostHtml, resultHtml } from '../sheets'
import { menuListHtml } from '../menu'
import { ICON } from '../view'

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

test('each range of the selected step has a heading with its check, the other steps none', () => {
  const rows = lines(12)
  for (const i of [2, 9]) rows[i] = ['+', null, i + 1, 'new']
  const marks = [
    // One run of lines with two ranges, the second from row 9 on.
    { step: step('a'), number: 1, ranges: [[2, 9]] as [number, number][], starts: [2, 9] },
    { step: step('b'), number: 2, ranges: [[2, 2]] as [number, number][], starts: [2] },
  ]
  const checks = new Map([
    [2, { n: 0, lines: 'Line 3', name: 'Line 3 of a.ts', on: true }],
    [9, { n: 1, lines: 'Line <10>', name: 'Line 10 of a.ts', on: false }],
  ])
  const out = html(drawn(rows, { marks, selected: 'a', checks }))
  assert.equal(out.match(/class="row bar bar-step/g)?.length ?? out.match(/bar-step/g)?.length, 3)
  const found = [
    ...out.matchAll(/aria-checked="(\w+)"[^>]*data-check="(\d)"[^>]*aria-label="([^"]+)"/g),
  ]
  assert.deepEqual(
    found.map((m) => m.slice(1)),
    [
      ['true', '0', 'Line 3 of a.ts'],
      ['false', '1', 'Line 10 of a.ts'],
    ],
  )
  assert.match(out, /class="bar-lines">Line &lt;10&gt;</)
  // The headings stay in place when another step is selected.
  const other = drawn(rows, { marks, selected: 'b', checks: new Map() })
  assert.equal(other.items.at.length, 15)
  assert.ok(!html(other).includes('role="checkbox"'))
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
  id: 'fr-12',
  title: 'T',
  created: '',
  updated: '',
  root: '/r',
  branch: null,
  base: { ref: 'main', commit: null },
  head: 'abcdef0123',
  diff: '22fcad7ebcf32e62',
  written: '22fcad7ebcf32e62',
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
  const out = overviewHtml(r, viewsOf(r), () => true)
  assert.match(out, /1 changed line is not in any flow/)
  assert.ok(out.includes('<b>Bold</b> <code>&lt;i&gt;</code>'))
  assert.ok(out.includes('&lt;x&gt;') && out.includes('&lt;Flow&gt;'))
  assert.equal(out.match(/class="flow-link /g)?.length, 1)
})

test('a folded requirement hides its text, and one with nothing to open is no button', () => {
  const r = review()
  r.overview.requirements = [
    { id: 'a', title: 'Bare', status: 'covered', flows: [] },
    { id: 'b', title: 'Told', text: 'More', status: 'missing', flows: [] },
  ]
  const folded = overviewHtml(r, viewsOf(r), () => false)
  assert.equal(folded.match(/data-req=/g)?.length, 1)
  assert.ok(folded.includes('data-req="b" aria-expanded="false"'))
  assert.ok(folded.includes('<div class="fold-body" hidden><p>More</p>'))
  assert.ok(folded.indexOf('Told') < folded.indexOf('Bare'))
  const open = overviewHtml(r, viewsOf(r), () => true)
  assert.ok(open.includes('aria-expanded="true"') && !open.includes('class="fold-body" hidden'))
})

test('the summary stands over what was built, and alone when there are no points', () => {
  const r = { ...review(), summary: 'In `short`' }
  const sum = '<p class="built-sum">In <code>short</code></p>'
  assert.ok(overviewHtml(r, viewsOf(r), () => false).includes(`${sum}<ul class="built">`))
  r.overview.built = []
  assert.ok(overviewHtml(r, viewsOf(r), () => false).includes(`${sum}</section>`))
})

test("a test's line says its result, an earlier version and a note that is not saved", () => {
  const entry = { result: 'fail' as const, note: 'n', diff: 'd', updated: '' }
  assert.equal(resultHtml(undefined, 'd', ''), '')
  assert.match(resultHtml(entry, 'd', ''), /is-missing.*Failed/)
  assert.ok(!resultHtml(entry, 'd', '').includes('earlier version'))
  assert.match(resultHtml({ ...entry, result: 'pass' }, 'e', ''), /earlier version.*Passed/)
  assert.match(resultHtml(entry, 'd', 'unsaved'), /Saving note/)
  assert.equal(noteLostHtml('saved'), '')
  assert.match(noteLostHtml('failed'), /Note not saved/)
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

test('the progress counts the steps of the flows, and not the files in none', () => {
  const flow = (id: string, ids: string[], leftOut = false): View => ({
    id,
    name: id,
    steps: ids.map((s) => step(s)),
    edges: [],
    color: 1,
    leftOut,
  })
  const views = [flow('a', ['1', '2']), flow('b', ['1', '2']), flow('rest', ['f'], true)]
  const done = new Map([
    ['a', new Set(['1', '2'])],
    ['b', new Set(['1'])],
  ])
  assert.match(progress(views, done)!.html, /width:75%.*<b>3 of 4<\/b> steps reviewed/)
  assert.equal(progress(views), null)
  assert.equal(progress([views[2]], new Map()), null)
})

test('the selected flow shows on one line, with how much of it is reviewed', () => {
  const flow = (id: string, name: string, color: number): View => ({
    id,
    name,
    steps: [step('1'), step('2')],
    edges: [],
    color,
    leftOut: !color,
  })
  const views = [flow('a', 'Pay <now>', 1), flow('b', 'Refund', 2), flow('rest', 'In no flow', 0)]
  const done = new Map([['b', new Set(['1'])]])
  const pick = (i: number) => flowPickHtml(views, views[i], done)
  assert.ok(pick(1).includes('flow-num flow-2">2<') && pick(1).includes('>1/2<'))
  assert.ok(pick(1).includes('aria-label="Flow 2: Refund, 1 of 2 steps reviewed" title="Refund"'))
  assert.ok(pick(0).includes('>2 steps<') && pick(0).includes('title="Pay &lt;now&gt;"'))
  assert.ok(pick(2).includes(ICON.warn) && pick(2).includes('aria-label="In no flow, 2 files"'))
  assert.equal(flowPickHtml([], undefined), '')
})

test('the menu of the flows holds the progress of the review, and what each flow does', () => {
  const flow = (id: string, why?: string, leftOut = false): View => ({
    id,
    name: id,
    why,
    steps: [step('1'), step('2')],
    edges: [],
    color: 1,
    leftOut,
  })
  const views = [flow('a', 'Runs `pay` <b>'), flow('b'), flow('rest', 'Lines in no flow.', true)]
  const done = new Map([
    ['a', new Set(['1', '2'])],
    ['b', new Set(['1'])],
  ])
  const picked: string[] = []
  const menu = flowMenu(views, 'b', (id) => picked.push(id), done, [3, 5])
  assert.equal(menu.describe, '3 of 4 steps, 3 of 5 ranges reviewed')
  assert.ok(menu.top!.includes('width:75%'))
  const [[a, b], [rest]] = menu.groups.map((g) => g.items)
  assert.equal(a.text, 'Runs <code>pay</code> &lt;b&gt;')
  assert.ok(
    a.tail!.includes(`${ICON.checkCircle}<span>2/2</span>`) &&
      a.describe === '2 of 2 steps reviewed',
  )
  assert.ok(b.tail!.includes('>1/2<') && b.text === undefined)
  assert.ok(rest.icon!.includes(ICON.warn) && rest.tail!.includes('>2 files<'))
  const html = menuListHtml('flows', menu, 1)
  assert.equal(html.match(/aria-selected="true"/g)?.length, 1)
  assert.match(html, /is-current" role="option" id="flows-opt-1"/)
  menu.pick('a')
  assert.deepEqual(picked, ['a'])
  assert.equal(flowMenu(views, null, () => {}).top, undefined)
})

test('a time shows its day only when it is not today', () => {
  const now = new Date('2026-01-31T12:00:00')
  assert.equal(timeText('2026-01-31T09:30:00', now, 'en-GB'), '09:30')
  assert.equal(timeText('2026-01-30T09:30:00', now, 'en-GB'), '30 Jan, 09:30')
  assert.equal(timeText('never', now), '')
})
