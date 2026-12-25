// The chart's layout and the file tree (frontends/orca/ui/layout.ts, frontends/orca/ui/tree.ts).
import { assert, test } from 'orca/testing'
import type { Edge, FileEntry, Step } from '../../src/protocol'
import { labelSize, layout, layoutIn, NODE } from '../layout'
import { treeOf, treeRows } from '../tree'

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

/** The labels of the lines that pass a row or more between its steps, and of those that go around. */
function assertPassingClear(c: ReturnType<typeof layout>, what: string): number {
  const y = (id: string) => c.at.get(id)!.y
  const labels = c.lines
    .filter((l) => l.label)
    .map((l) => {
      const on = Math.min(l.max ?? 120, labelSize(l.label, 10_000).width)
      const { width, height } = l.side ?? { width: on, height: 18 }
      return {
        passes: !l.side && y(l.to) - y(l.from) > NODE.height + NODE.gapY,
        side: !!l.side,
        box: { x: l.side ? l.at.x : l.at.x - width / 2, y: l.at.y - height / 2, width, height },
        name: `${what}: ${l.from} to ${l.to}`,
      }
    })
  const steps = [...c.at.values()].map((p) => ({ ...p, width: c.node, height: NODE.height }))
  const checked = labels.filter((l) => l.passes || l.side)
  for (const { box, name } of checked) {
    assert.ok(box.x >= 0 && box.x + box.width <= c.width, name)
    assert.ok(box.y >= 0 && box.y + box.height <= c.height, name)
    for (const s of steps) assert.ok(!meets(box, s), name)
    for (const other of labels) assert.ok(other.box === box || !meets(box, other.box), name)
  }
  return labels.filter((l) => l.passes).length
}

test('a label on a line between the steps of the rows it passes covers no step and no label', () => {
  const long = 'yes, nothing was saved since the last one'
  const flow = (rows: string[][], edges: Edge[]) => ({ steps: steps(...rows.flat()), edges })
  // From one step past 1 to 4 rows of two, which leave the line a gap in the middle.
  for (let n = 1; n <= 4; n++) {
    const rows = Array.from({ length: n }, (_, i) => [`l${i}`, `r${i}`])
    const edges = rows.flatMap(([l, r], i): Edge[] => [
      [i ? `l${i - 1}` : 'a', l],
      [i ? `r${i - 1}` : 'a', r],
      ...(i === n - 1 ? ([[l, 'z']] as Edge[]) : []),
    ])
    for (const room of [246, 406, 900]) {
      const c = layoutIn(flow([['a'], ...rows, ['z']], [...edges, ['a', 'z', long]]), room)
      assert.equal(assertPassingClear(c, `${n} rows at ${room}`), 1)
    }
  }
  // Flows made by a fixed sequence of numbers.
  let seed = 7
  const pick = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return Math.floor(seed / 65536) % n
  }
  const label = () => ['', 'no', ...LABELS][pick(LABELS.length + 2)]
  let passing = 0
  for (let k = 0; k < 300; k++) {
    const ids = Array.from({ length: 4 + pick(9) }, (_, i) => `s${i}`)
    const edges = ids
      .slice(1)
      .map((id, i): Edge => [ids[Math.max(0, i - pick(3))], id, label()])
      .concat(
        Array.from({ length: pick(6) }, (): Edge => [
          ids[pick(ids.length)],
          ids[pick(ids.length)],
          label(),
        ]),
      )
    for (const room of [246, 406])
      passing += assertPassingClear(layoutIn(flow([ids], edges), room), `made flow ${k} at ${room}`)
  }
  assert.ok(passing > 20)
})

test('a line with no clear place on it for its label goes around the steps', () => {
  const long = 'yes, nothing was saved since'
  const c = chart(
    ['a', 'b', 'c', 'd'],
    [
      ['a', 'b', long],
      ['a', 'c', long],
      ['b', 'd', long],
      ['c', 'd', long],
      ['a', 'd', long],
    ],
  )
  assert.ok(c.lines[4].side && c.lines[4].at.x > 2 * NODE.width + NODE.gapX)
})

/** The labels between neighboring rows cover no label and no step and stay in the chart, and only
 * those that would cover another on the middle of their line are off it. Returns how many are off. */
function assertMiddlesClear(c: ReturnType<typeof layout>, what: string): number {
  const boxed = (l: (typeof c.lines)[number], { x, y }: { x: number; y: number }, max = 120) => {
    const on = Math.min(max, labelSize(l.label, 10_000).width)
    const { width, height } = l.side ?? { width: on, height: 18 }
    return { x: l.side ? x : x - width / 2, y: y - height / 2, width, height }
  }
  const labels = c.lines.filter((l) => l.label)
  const boxes = labels.map((l) => boxed(l, l.at, l.max))
  const steps = [...c.at.values()].map((p) => ({ ...p, width: c.node, height: NODE.height }))
  const middles = labels.flatMap((l, i) => {
    const [a, b] = [c.at.get(l.from)!, c.at.get(l.to)!]
    if (l.side || b.y - a.y !== NODE.height + NODE.gapY) return []
    const at = { x: (a.x + b.x + c.node) / 2, y: (a.y + NODE.height + b.y - 2) / 2 }
    return [{ i, line: l, at, box: boxed(l, at) }]
  })
  let off = 0
  for (const { i, line, at, box } of middles) {
    const name = `${what}: ${line.from} to ${line.to}`
    const own = boxes[i]
    assert.ok(own.x >= 0 && own.x + own.width <= c.width, name)
    for (const s of steps) assert.ok(!meets(own, s), name)
    boxes.forEach((other, j) => assert.ok(i === j || !meets(own, other), name))
    if (middles.some((m) => m.i !== i && meets(box, m.box))) {
      if (line.at.x !== at.x || line.at.y !== at.y) off++
    } else {
      assert.deepEqual(line.at, at, name)
      assert.equal(line.max, undefined, name)
    }
  }
  return off
}

test('labels between two neighboring rows cover no label and no step, and move only for that', () => {
  const long = 'yes, nothing was saved since the last one'
  const between = (above: string, below: string): Edge[] =>
    [...above].flatMap((a) => [...below].map((b): Edge => [a, b, long]))
  const flows: [string, string, Edge[], boolean][] = [
    ['two branches', 'abc', between('a', 'bc'), true],
    ['three branches', 'abcd', between('a', 'bcd'), true],
    ['five branches', 'abcdef', between('a', 'bcdef'), true],
    ['two joined', 'abc', between('ab', 'c'), true],
    ['three joined', 'abcd', between('abc', 'd'), true],
    [
      'crossed',
      'abcd',
      [
        ['a', 'c'],
        ['a', 'd', long],
        ['b', 'c', long],
        ['b', 'd'],
      ],
      true,
    ],
    ['two to two', 'abcd', between('ab', 'cd'), false],
    ['two to three', 'abcde', between('ab', 'cde'), false],
  ]
  for (const [name, ids, edges, whole] of flows)
    for (const room of [200, 280, 440]) {
      const c = layoutIn({ steps: steps(...ids), edges }, room)
      assert.ok(assertMiddlesClear(c, `${name} at ${room}`) > 0, name)
      if (whole) assert.ok(!c.lines.some((l) => l.max), `${name} at ${room} is narrower`)
    }
  // Flows made by a fixed sequence of numbers, with one line at most from a step to another.
  let seed = 11
  const pick = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return Math.floor(seed / 65536) % n
  }
  const label = () => ['', 'no', ...LABELS][pick(LABELS.length + 2)]
  let off = 0
  for (let k = 0; k < 300; k++) {
    const ids = Array.from({ length: 4 + pick(9) }, (_, i) => `s${i}`)
    const edges = new Map<string, Edge>()
    const add = (from: string, to: string) => edges.set(`${from} ${to}`, [from, to, label()])
    ids.slice(1).forEach((id, i) => add(ids[Math.max(0, i - pick(3))], id))
    for (let n = pick(6); n > 0; n--) add(ids[pick(ids.length)], ids[pick(ids.length)])
    for (const room of [200, 280, 440]) {
      const c = layoutIn({ steps: steps(...ids), edges: [...edges.values()] }, room)
      off += assertMiddlesClear(c, `made flow ${k} at ${room}`)
    }
  }
  assert.ok(off > 100)
})
