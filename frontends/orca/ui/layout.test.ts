// The chart's layout and the file tree (frontends/orca/ui/layout.ts, frontends/orca/ui/tree.ts).
import { assert, test } from 'orca/testing'
import type { Edge, FileEntry, Step } from '../src/protocol'
import { labelSize, layout, layoutIn, NODE } from './layout'
import { treeOf, treeRows } from './tree'

const steps = (...ids: string[]) =>
  ids.map((id): Step => ({ id, label: id, kind: 'step', change: 'changed', refs: [] }))
const chart = (ids: string[], edges: Edge[]) => layout({ steps: steps(...ids), edges })

test('each step is below the steps that lead to it, and a branch is centered under its parent', () => {
  const c = chart(
    ['a', 'b', 'c', 'd'],
    [
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'd'],
      ['c', 'd'],
    ],
  )
  const y = (id: string) => c.at.get(id)!.y
  assert.ok(y('a') < y('b') && y('b') === y('c') && y('c') < y('d'))
  assert.equal(c.at.get('a')!.x, c.at.get('d')!.x)
  assert.equal(c.at.get('c')!.x - c.at.get('b')!.x, NODE.width + NODE.gapX)
})

test('a loop, a step to itself and an edge to a missing step are laid out', () => {
  const c = chart(
    ['a', 'b'],
    [
      ['a', 'b'],
      ['b', 'a', 'again'],
      ['b', 'b'],
      ['b', 'gone'],
    ],
  )
  assert.equal(c.lines.length, 3)
  assert.ok(c.at.get('a')!.y < c.at.get('b')!.y)
  const again = c.lines.find((l) => l.label === 'again')!
  assert.ok(again.at.x > NODE.width && again.at.x < c.width)
})

test('an edge over a row goes around the step in its way', () => {
  const c = chart(
    ['a', 'b', 'c'],
    [
      ['a', 'b'],
      ['b', 'c'],
      ['a', 'c'],
    ],
  )
  assert.ok(c.lines[2].at.x >= NODE.width)
})

test('steps without edges sit in two columns, and any id is a step', () => {
  const c = chart(['constructor', 'toString', 'x'], [])
  assert.deepEqual(c.at.get('toString'), { x: NODE.width + NODE.gapX, y: 0 })
  assert.equal(c.at.get('x')!.x, 0)
  assert.equal(chart(['constructor', 'toString'], [['constructor', 'toString']]).lines.length, 1)
})

const files = (...paths: string[]) => paths.map((path) => ({ path }) as FileEntry)
const names = (rows: ReturnType<typeof treeRows>) =>
  rows.map((r) => '  '.repeat(r.depth) + (r.kind === 'folder' ? `${r.folder.name}/` : r.file.path))

test('folders come first, and one that holds only a folder shares its row', () => {
  const root = treeOf(files('z.py', 'app/api/a.py', 'app/b/c/d.py', 'tests/unit/t.py'))
  assert.deepEqual(names(treeRows(root, new Set(), new Set(), false)), [
    'app/',
    '  api/',
    '    app/api/a.py',
    '  b/c/',
    '    app/b/c/d.py',
    'tests/unit/',
    '  tests/unit/t.py',
    'z.py',
  ])
})

test('a closed folder hides its files, and the filter keeps only those of the flow', () => {
  const root = treeOf(files('app/a.py', 'app/b.py', 'lib/c.py'))
  assert.deepEqual(names(treeRows(root, new Set(['app']), new Set(), false)), [
    'app/',
    'lib/',
    '  lib/c.py',
  ])
  assert.deepEqual(names(treeRows(root, new Set(), new Set(['app/b.py']), true)), [
    'app/',
    '  app/b.py',
  ])
})

test('a chart takes the widest steps that fit, and keeps the usual ones when it scrolls anyway', () => {
  const pair = {
    steps: steps('a', 'b', 'c'),
    edges: [
      ['a', 'b'],
      ['a', 'c'],
    ] as Edge[],
  }
  const wide = layoutIn(pair, 1000)
  assert.ok(wide.node > NODE.width)
  const narrow = layoutIn(pair, wide.width - 1)
  assert.ok(narrow.node < wide.node && narrow.width < wide.width)
  assert.equal(layoutIn(pair, 100).node, NODE.width)
})

type Box = { x: number; y: number; width: number; height: number }
const meets = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** No label beside a line meets a step or another label, and each is inside the chart. */
function assertClear(c: ReturnType<typeof layout>, what: string): void {
  const steps = [...c.at.values()].map((p) => ({ ...p, width: c.node, height: NODE.height }))
  const sides = c.lines.filter((l) => l.side)
  const boxes = sides.map((l) => ({ ...l.side!, x: l.at.x, y: l.at.y - l.side!.height / 2 }))
  // The labels between neighboring rows are centered on their place, at most 120 wide.
  const middles = c.lines
    .filter((l) => !l.side && l.label)
    .map((l) => ({ x: l.at.x - 8, y: l.at.y - 8, width: 16, height: 16 }))
  boxes.forEach((box, i) => {
    const at = `${what}: ${sides[i].label}`
    assert.ok(box.x >= 0 && box.y >= 0, at)
    assert.ok(box.x + box.width <= c.width && box.y + box.height <= c.height, at)
    for (const other of [...steps, ...middles, ...boxes.slice(i + 1)])
      assert.ok(!meets(box, other), at)
  })
}

const LABELS = [
  'yes, nothing was saved since',
  'WWWWWWWW MMMMMMMM WWWWWWWW MMMMMMMM WWWWWWWW',
  'ConfigurableRetryableSoftDeclineSchedulerFactoryBeanPostProcessor',
  'no',
]

test('a label right of its line covers no step and no label, and stays in the chart', () => {
  for (const skip of LABELS)
    for (const loop of LABELS) {
      const flows: Edge[][] = [
        // Over the same rows, apart, a step that leads to itself, and a loop past a wider row.
        [
          ['a', 'b', 'no'],
          ['b', 'c'],
          ['c', 'd'],
          ['a', 'd', skip],
          ['d', 'e'],
          ['e', 'b', loop],
        ],
        [
          ['a', 'b'],
          ['b', 'c'],
          ['c', 'd'],
          ['a', 'c', skip],
          ['d', 'e'],
          ['e', 'd', loop],
        ],
        [
          ['a', 'b'],
          ['b', 'b', skip],
          ['b', 'c'],
          ['c', 'c', loop],
          ['c', 'd'],
          ['d', 'e'],
        ],
        [
          ['a', 'b'],
          ['a', 'c'],
          ['a', 'd'],
          ['b', 'e', 'yes'],
          ['b', 'b', skip],
          ['e', 'a', loop],
        ],
      ]
      flows.forEach((edges, n) => {
        for (const room of [200, 246, 406, 566, 900])
          assertClear(layoutIn({ steps: steps('a', 'b', 'c', 'd', 'e'), edges }, room), `flow ${n}`)
      })
    }
})

test('steps, then labels, narrow before a chart scrolls sideways', () => {
  const flow = {
    steps: steps('a', 'b', 'c'),
    edges: [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a', 'the file is not in the kept rows'],
    ] as Edge[],
  }
  const narrow = layoutIn(flow, 246)
  assert.ok(narrow.width <= 246)
  assert.equal(narrow.node, 144)
  assert.ok(narrow.lines[2].side!.width < layoutIn(flow, 600).lines[2].side!.width)
})

test('a label wraps to four lines at most, and a long word breaks', () => {
  assert.equal(labelSize('no', 100).height, 14)
  assert.ok(labelSize('no', 100).width < 30)
  assert.deepEqual(labelSize('W'.repeat(80), 100), { width: 100, height: 56 })
  assert.ok(labelSize('yes, nothing was saved since', 100).height > 14)
})
