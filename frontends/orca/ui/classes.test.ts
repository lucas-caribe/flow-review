// The class diagram of the sidebar (frontends/orca/ui/classes.ts): what a step touches, which classes show,
// where they go, their markup, and the reading of the graph.
import { assert, test } from 'orca/testing'
import type { ClassGraph, ClassNode, FileEntry, Member, Ref, Row } from '../src/protocol'
import {
  classesHtml,
  createClasses,
  layClasses,
  legendHtml,
  linesOf,
  membersOf,
  noClassesHtml,
  placeAt,
  scopeOf,
  touchedBy,
  type Drawing,
} from './classes'
import type { View } from './model'

const DIFF = 'a'.repeat(16)
const node = (name: string, more: Partial<ClassNode> = {}): ClassNode => ({
  file: `${name}.py`,
  name,
  kind: 'class',
  line: 1,
  end: 10,
  change: 'changed',
  ctx: false,
  test: false,
  members: [],
  ...more,
})
const member = (name: string, line: number, end: number, change: Member[5] = 'same'): Member => [
  name,
  'method',
  '+',
  line,
  end,
  change,
]
const graphOf = (nodes: ClassNode[], edges: ClassGraph['edges'] = []): ClassGraph => ({
  diff: DIFF,
  nodes,
  edges,
})
const file = (path: string, status: FileEntry['status'] = 'modified') =>
  ({ path, status }) as FileEntry
const ref = (path: string, first: number, last: number, side: Ref['side'] = 'new'): Ref => ({
  file: path,
  lines: [first, last],
  side,
})
const viewOf = (...refs: Ref[]) =>
  ({
    id: 'f',
    name: 'Flow',
    color: 1,
    edges: [],
    steps: [{ id: 's', kind: 'step', label: 'Step', change: 'changed', refs }],
  }) as unknown as View
const names = (graph: ClassGraph, ids: Iterable<number>) =>
  [...ids].map((i) => graph.nodes[i].name).join(' ')

test('a step touches the classes and the members whose lines it has', () => {
  const graph = graphOf([
    node('A', { members: [member('one', 2, 4), member('two', 5, 9)] }),
    node('B', { file: 'A.py', line: 12, end: 20 }),
    node('Far', { file: 'A.py', line: 1, end: 10, ctx: true }),
    node('C'),
  ])
  const lines = linesOf(
    { refs: [ref('A.py', 3, 4)] },
    [file('A.py'), file('C.py')],
    () => undefined,
  )
  const touched = touchedBy(graph, lines)
  assert.equal(names(graph, touched.keys()), 'A')
  assert.deepEqual([...touched.get(0)!], [0])
})

test('removed lines touch what they were in, and those of a deleted file its old lines', () => {
  const rows: Row[] = [
    [' ', 1, 1, 'class A:'],
    ['-', 2, null, '  gone'],
    [' ', 3, 2, '  kept'],
    [' ', 4, 3, 'class B:'],
  ]
  const files = [file('A.py'), file('D.py', 'deleted')]
  const step = { refs: [ref('A.py', 2, 2, 'old'), ref('D.py', 5, 6, 'old')] }
  assert.deepEqual(
    [...linesOf(step, files, () => rows)],
    [
      ['A.py', [[1, 1]]],
      ['D.py', [[5, 6]]],
    ],
  )
  // Until the rows are there the removed lines count for nothing.
  assert.deepEqual(linesOf(step, files, () => undefined).get('A.py'), [])
})

test('a reference that is outdated touches nothing', () => {
  const lines = linesOf(
    { refs: [{ ...ref('A.py', 1, 9), diff: 'b'.repeat(16) }] },
    [file('A.py')],
    () => undefined,
  )
  assert.equal(touchedBy(graphOf([node('A')]), lines).size, 0)
})

test('a flow shows its own classes with those they refer to, and the whole change all', () => {
  const graph = graphOf(
    [
      node('A'),
      node('Base', { ctx: true, change: 'same' }),
      node('Other'),
      node('Idle', { file: 'A.py', line: 20, end: 30, change: 'same' }),
      node('ATest', { file: 'A.py', test: true, line: 40, end: 50 }),
    ],
    [
      [0, 1, 'ext'],
      [2, 1, 'ext'],
      [4, 0, 'tests'],
    ],
  )
  const view = viewOf(ref('A.py', 1, 3))
  const of = (all: boolean, tests: boolean) => names(graph, scopeOf(graph, view, { all, tests }))
  assert.equal(of(false, true), 'A Base ATest')
  assert.equal(of(false, false), 'A Base')
  assert.equal(of(true, true), 'A Base Other ATest')
})

test('no two classes overlap and no line crosses one', () => {
  const ids = Array.from({ length: 24 }, (_, id) => ({ id, height: 48 + (id % 4) * 24 }))
  const edges = ids.flatMap(({ id }): ClassGraph['edges'] =>
    id < 18
      ? [
          [id, id + 5, 'uses'],
          [id, (id * 7) % 18, 'ext'],
        ]
      : [],
  )
  for (const room of [240, 400, 560]) {
    const c = layClasses(ids, edges, room)
    const boxes = [...c.at].map(([id, p]) => ({ id, ...p }))
    assert.equal(boxes.length, 24)
    assert.ok(c.width <= room, `${c.width} in ${room}`)
    for (const a of boxes) {
      assert.ok(a.x >= 0 && a.x + c.box <= c.width)
      for (const b of boxes)
        if (a.id < b.id)
          assert.ok(
            a.x + c.box <= b.x ||
              b.x + c.box <= a.x ||
              a.y + a.height <= b.y ||
              b.y + b.height <= a.y,
          )
    }
    for (const { path } of c.links)
      for (const [x, y] of pointsOf(path))
        for (const b of boxes)
          assert.ok(
            x <= b.x || x >= b.x + c.box || y <= b.y || y >= b.y + b.height,
            `${path} crosses ${b.id} at ${x},${y}`,
          )
  }
})
/** Points along a path of moves, lines and curves. */
function pointsOf(path: string): [number, number][] {
  const out: [number, number][] = []
  let from: [number, number] = [0, 0]
  for (const [, kind, rest] of path.matchAll(/([MLCQ])([^MLCQ]*)/g)) {
    const n = rest.trim().split(/[ ,]+/).map(Number)
    const ps = Array.from({ length: n.length / 2 }, (_, i): [number, number] => [
      n[2 * i],
      n[2 * i + 1],
    ])
    const to = ps.at(-1)!
    if (kind !== 'M')
      for (let t = 0; t <= 1; t += 0.05) {
        let all = [from, ...ps]
        while (all.length > 1)
          all = all
            .slice(1)
            .map((p, i): [number, number] => [
              all[i][0] + (p[0] - all[i][0]) * t,
              all[i][1] + (p[1] - all[i][1]) * t,
            ])
        out.push(all[0])
      }
    from = to
  }
  return out
}

test('a class shows its changed members, and the others when it is open', () => {
  const some = node('A', { members: [member('a', 1, 1), member('b', 2, 2, 'new')] })
  assert.deepEqual(membersOf(some, false), { shown: [1], more: 1 })
  assert.deepEqual(membersOf(some, true), { shown: [0, 1], more: 0 })
  assert.deepEqual(membersOf({ ...some, change: 'same' }, false), { shown: [], more: 2 })
})

const drawing = (more: Partial<Drawing> = {}): Drawing => {
  const view = viewOf(ref('A.py', 2, 2))
  return {
    view,
    step: view.steps[0],
    touched: new Map([[0, new Set([0])]]),
    scope: { all: false, tests: true },
    open: new Set(),
    file: null,
    at: null,
    room: 300,
    ...more,
  }
}

test('the diagram says in words what its colors and lines show', () => {
  const graph = graphOf(
    [
      node('A', { members: [member('go', 2, 3, 'new')] }),
      node('<Base>', { ctx: true, change: 'same', kind: 'abstract' }),
    ],
    [[0, 1, 'ext']],
  )
  const html = classesHtml(graph, drawing())
  assert.ok(
    html.includes(
      'aria-label="A. Class. Changed. A.py. extends &lt;Base&gt;. in the selected step"',
    ),
  )
  assert.ok(html.includes('Not in this change, opens in Orca'))
  assert.ok(html.includes('aria-label="go(), New, in the selected step"'))
  assert.ok(!html.includes('<Base>'))
  assert.equal(html.match(/tabindex="0"/g)!.length, 1)
  // The class that is extended lies over the one that extends it, and comes first.
  assert.deepEqual(
    [...html.matchAll(/data-node="(\d)"/g)].map((m) => m[1]),
    ['1', '0'],
  )
  assert.ok(legendHtml(graph, drawing()).endsWith('extends</span>'))
  assert.ok(!legendHtml(graph, drawing()).includes('implements'))
})

test('the class or member the reader went to is marked, by its file and line', () => {
  const graph = graphOf([node('A', { members: [member('go', 4, 6, 'new')] }), node('B')])
  const current = (path: string, line: number) =>
    /data-at="([^"]+)"[^>]*aria-current/.exec(
      classesHtml(graph, drawing({ file: path, at: { diff: DIFF, side: 'new', line } })),
    )?.[1]
  assert.equal(current('A.py', 4), '0:0')
  assert.equal(current('A.py', 1), '0')
  assert.equal(current('B.py', 4), undefined)
})

test('a click on a removed class goes to the old side, and on a member to its own line', () => {
  const gone = node('A', { change: 'removed', line: 3 })
  const graph = graphOf([gone])
  assert.deepEqual(placeAt(graph, gone), { diff: DIFF, side: 'old', line: 3 })
  assert.deepEqual(placeAt(graph, node('B'), member('go', 7, 8)), {
    diff: DIFF,
    side: 'new',
    line: 7,
  })
})

test('an empty diagram says why, and offers what would fill it', () => {
  const graph = graphOf([node('A', { test: true })])
  const said = (view: View | undefined, all: boolean, tests: boolean, g = graph) =>
    noClassesHtml(g, { view, scope: { all, tests } })
  const mine = viewOf(ref('A.py', 1, 1))
  const other = viewOf(ref('B.py', 1, 1))
  assert.ok(said(mine, false, false).includes('Show tests'))
  assert.ok(said(other, false, true).includes('Show all classes'))
  assert.ok(said(mine, false, true, graphOf([])).includes('No classes in this change'))
})

test('the graph is read once a review shows, again after an update, and on Retry', async () => {
  let answers: (() => unknown)[] = []
  let reads = 0
  let drawn = 0
  const settle = () => new Promise((done) => setTimeout(done, 5))
  const ask = async (name: string, _: unknown, wait?: number) => {
    assert.equal(name, 'review.classes')
    assert.ok(wait! > 45_000)
    reads++
    const data = Buffer.from(JSON.stringify(answers.shift()!())).toString('base64')
    return { data, parts: 1, version: 'v' }
  }
  const classes = createClasses(ask as never, () => drawn++)
  const first = { id: 'fr-1', diff: DIFF }
  const failing = () => {
    throw new Error('locked')
  }
  answers = [failing, () => graphOf([]), () => ({ ...graphOf([]), diff: 'c'.repeat(16) })]
  classes.show(first)
  classes.show(first)
  assert.equal(classes.now.is, 'loading')
  await settle()
  assert.deepEqual(classes.now, { is: 'error', error: 'locked' })
  assert.equal(reads, 1)
  classes.retry(first)
  await settle()
  assert.equal(classes.now.is, 'ready')
  // The graph of a later diff than the page has is not shown over its code.
  classes.show({ id: 'fr-1', diff: 'b'.repeat(16) })
  await settle()
  assert.equal(classes.now.is, 'loading')
  assert.equal(reads, 3)
  assert.ok(drawn >= 3)
})
