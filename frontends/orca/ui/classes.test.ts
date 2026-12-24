// The Classes tab of the sidebar (frontends/orca/ui/classes.ts): what a step touches, what its boxes hold, their
// markup, and the reading of the graph.
import { assert, test } from 'orca/testing'
import type { ClassGraph, ClassNode, FileEntry, Member, Ref, Row, Step } from '../src/protocol'
import {
  boxesOf,
  classBarHtml,
  classesHtml,
  classStepHtml,
  createClasses,
  legendHtml,
  lineAt,
  nameLines,
  nameOf,
  noClassesHtml,
  placeAt,
  touchedBy,
  type Drawing,
} from './classes'
import type { View } from './model'
import type { FileMark } from './ranges'

const DIFF = 'a'.repeat(16)
const node = (name: string, more: Partial<ClassNode> = {}): ClassNode => ({
  file: `src/${name}.py`,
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
/** The functions of a file outside its classes. */
const module = (path: string, members: Member[], more: Partial<ClassNode> = {}) =>
  node(path.split('/').at(-1)!, { file: path, kind: 'module', members, ...more })
const member = (name: string, line: number, end: number, change: Member[5] = 'changed'): Member => [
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
  ({ path, status, added: 1, removed: 0 }) as FileEntry
const filesOf = (graph: ClassGraph) =>
  [...new Set(graph.nodes.map((n) => n.file))].map((f) => file(f))
const ref = (path: string, first: number, last: number, side: Ref['side'] = 'new'): Ref => ({
  file: path,
  lines: [first, last],
  side,
})
const stepOf = (id: string, ...refs: Ref[]) =>
  ({ id, kind: 'step', label: `Step ${id}`, change: 'changed', refs }) as Step
const viewOf = (...steps: Step[]) =>
  ({ id: 'f', name: 'Flow', color: 1, edges: [], steps }) as unknown as View

const none = () => undefined
/** The drawing of a flow with these steps, the first of them selected. */
function drawing(graph: ClassGraph, steps: Step[], more: Partial<Drawing> = {}): Drawing {
  const files = filesOf(graph)
  const step = more.step ?? steps[0]
  return {
    view: viewOf(...steps),
    step,
    flow: touchedBy(
      graph,
      steps.flatMap((s) => s.refs),
      files,
      none,
    ),
    touched: touchedBy(graph, step.refs, files, none),
    tests: false,
    files,
    open: new Set(),
    full: new Set(),
    file: null,
    at: null,
    marks: new Map(),
    room: 416,
    ...more,
  }
}
/** The names of the touched nodes, each with those of its touched members. */
const names = (graph: ClassGraph, touched: ReturnType<typeof touchedBy>) =>
  [...touched].map(([i, members]) => {
    const n = graph.nodes[i]
    return [n.name, ...[...members].map((k) => n.members[k][0])].join(' ')
  })
/** The text of the box of node `i`, its lines apart. */
const boxText = (html: string, i: number): string => {
  const box = html.split('<div class="class-node').find((x) => x.includes(` data-node="${i}"`))!
  return box
    .slice(box.indexOf('>') + 1)
    .replace(/<svg.*?<\/svg>/g, '')
    .replace(/<[^>]*>/g, '|')
    .replace(/\|+/g, '|')
    .replace(/^\||\|$/g, '')
}

test('a step touches the classes and the functions whose lines it has', () => {
  const graph = graphOf([
    node('A', { members: [member('one', 2, 4), member('two', 5, 9)] }),
    node('B', { file: 'src/A.py', line: 12, end: 20 }),
    node('Far', { file: 'src/A.py', ctx: true }),
    node('C'),
  ])
  const touched = (...refs: Ref[]) =>
    names(graph, touchedBy(graph, refs, [file('src/A.py'), file('src/C.py')], none))
  assert.deepEqual(touched(ref('src/A.py', 3, 4)), ['A one'])
  assert.deepEqual(touched(ref('src/A.py', 4, 13)), ['A one two', 'B'])
  // Two references to one class count as one.
  assert.deepEqual(touched(ref('src/A.py', 6, 6), ref('src/A.py', 2, 2)), ['A two one'])
  // A file the review does not have, and a reference that is outdated.
  assert.deepEqual(touched(ref('src/D.py', 1, 9)), [])
  assert.deepEqual(touched({ ...ref('src/A.py', 1, 9), diff: 'b'.repeat(16) }), [])
})

test('lines outside every function touch the file, or the class after them', () => {
  const graph = graphOf([
    module('src/a.py', [member('go', 10, 19)], { line: 10, end: 19 }),
    node('A', { file: 'src/a.py', line: 30, end: 39 }),
    node('B', { line: 5, end: 9 }),
    node('Last', { file: 'src/B.py', line: 20, end: 29 }),
  ])
  const touched = (...refs: Ref[]) => names(graph, touchedBy(graph, refs, filesOf(graph), none))
  assert.deepEqual(touched(ref('src/a.py', 1, 3)), ['a.py'])
  assert.deepEqual(touched(ref('src/a.py', 12, 12)), ['a.py go'])
  // A class of the file, and not the file too.
  assert.deepEqual(touched(ref('src/a.py', 31, 31)), ['A'])
  assert.deepEqual(touched(ref('src/B.py', 1, 2)), ['B'])
  assert.deepEqual(touched(ref('src/B.py', 12, 12)), ['Last'])
  assert.deepEqual(touched(ref('src/B.py', 40, 41)), ['Last'])
})

test('removed lines touch what they were in, and those of a deleted file its old lines', () => {
  const rows: Row[] = [
    [' ', 1, 1, 'class A:'],
    ['-', 2, null, '  gone'],
    [' ', 3, 2, '  kept'],
    [' ', 4, 3, 'class B:'],
  ]
  const graph = graphOf([
    node('A', { line: 1, end: 2 }),
    node('B', { file: 'src/A.py', line: 3, end: 4 }),
    node('D', { line: 5, end: 9, change: 'removed' }),
  ])
  const files = [file('src/A.py'), file('src/D.py', 'deleted')]
  const old = [ref('src/A.py', 2, 2, 'old'), ref('src/D.py', 5, 6, 'old')]
  assert.deepEqual(
    names(
      graph,
      touchedBy(graph, old, files, () => rows),
    ),
    ['A', 'D'],
  )
  // Until the rows are there the removed lines count for nothing.
  assert.deepEqual(names(graph, touchedBy(graph, old, files, none)), ['D'])
})

/** Classes in the flow and outside it, and a test. */
const shop = () =>
  graphOf(
    [
      node('Pay', {
        members: [member('go', 2, 4, 'new'), member('stop', 5, 6), member('same', 7, 8, 'same')],
      }),
      node('Card', { change: 'new', members: [member('charge', 2, 4, 'new')] }),
      node('Gateway', { ctx: true, change: 'same', kind: 'abstract' }),
      node('Other'),
      node('PayTest', { file: 'tests/PayTest.py', test: true }),
    ],
    [
      [0, 1, 'uses'],
      [1, 2, 'ext'],
      [3, 0, 'uses'],
      [4, 0, 'tests'],
    ],
  )
const PAY = stepOf('1', ref('src/Pay.py', 3, 3))
const CARD = stepOf('2', ref('src/Card.py', 3, 3))
const TESTS = stepOf('3', ref('tests/PayTest.py', 3, 3))

test('the diagram has what the steps of the flow point at, and the tests when they are asked for', () => {
  const graph = shop()
  const of = (tests: boolean) =>
    boxesOf(graph, drawing(graph, [PAY, CARD, TESTS], { tests })).map((i) => graph.nodes[i].name)
  assert.deepEqual(of(false), ['Pay', 'Card'])
  assert.deepEqual(of(true), ['Pay', 'Card', 'PayTest'])
})

test('a box is closed, and the selected step opens those it touches on what it touches', () => {
  const graph = shop()
  const html = classesHtml(graph, drawing(graph, [PAY, CARD]))
  assert.equal(boxText(html, 0), 'Pay|class in src|Changed|go()')
  assert.equal(boxText(html, 1), 'Card|class in src|New')
  assert.equal(html.match(/is-touched/g)!.length, 1)
  assert.ok(
    html.includes('aria-label="Pay. class in src. Changed. In the selected step. uses Card"'),
  )
  assert.ok(html.includes('aria-label="Card. class in src. New. used by Pay"'))
  assert.equal(html.match(/tabindex="0"/g)!.length, 1)
  assert.ok(html.includes('aria-label="go(), New"'))
})

test('a box the reader opens lists its changed functions', () => {
  const graph = shop()
  const open = new Set(graph.nodes.map(nameOf))
  const boxes = (steps: Step[], i: number) =>
    boxText(classesHtml(graph, drawing(graph, steps, { open })), i)
  assert.equal(boxes([CARD, PAY], 0), 'Pay|class in src|Changed|go()|stop()')
  // One the step touches keeps to what the step touches.
  assert.equal(boxes([PAY, CARD], 0), 'Pay|class in src|Changed|go()')
  const still = graphOf([
    node('A'),
    node('B', { change: 'same', members: [member('b', 2, 3, 'same')] }),
  ])
  const on = [stepOf('0'), stepOf('1', ref('src/A.py', 1, 1), ref('src/B.py', 1, 1))]
  const html = classesHtml(still, drawing(still, on, { open: new Set(still.nodes.map(nameOf)) }))
  assert.equal(boxText(html, 0), 'A|class in src|Changed|No functions')
  assert.equal(boxText(html, 1), 'B|class in src|None changed')
})

test('a long list ends in a button for the rest', () => {
  const many = Array.from({ length: 9 }, (_, i) => member(`f${i}`, i + 1, i + 1))
  const graph = graphOf([node('A', { members: many })])
  const step = stepOf('1', ref('src/A.py', 1, 9))
  const text = (full: string[]) =>
    boxText(classesHtml(graph, drawing(graph, [step], { full: new Set(full) })), 0)
  assert.ok(text([]).endsWith('|f5()|3 more'))
  assert.ok(text([nameOf(graph.nodes[0])]).endsWith('|f8()|Show fewer'))
  // One more would take the button's place.
  const seven = graphOf([node('A', { members: many.slice(0, 7) })])
  assert.ok(boxText(classesHtml(seven, drawing(seven, [step])), 0).endsWith('|f5()|f6()'))
})

test('an open class says in words what it extends and implements outside the flow', () => {
  const graph = graphOf(
    [
      node('Card'),
      node('Gateway', { ctx: true }),
      node('Refunds', { ctx: true, kind: 'interface' }),
      node('Base'),
      node('Tool', { ctx: true }),
    ],
    [
      [0, 1, 'ext'],
      [0, 2, 'impl'],
      [0, 3, 'ext'],
      [0, 4, 'uses'],
    ],
  )
  const card = stepOf('1', ref('src/Card.py', 1, 1))
  const base = stepOf('2', ref('src/Base.py', 1, 1))
  const text = (...steps: Step[]) => boxText(classesHtml(graph, drawing(graph, steps)), 0)
  // `Base` is in the flow: a line says it.
  assert.equal(text(card, base), 'Card|class in src|Changed|extends Gateway|implements Refunds')
  assert.equal(text(base, card), 'Card|class in src|Changed')
})

test('where a box says its code is, and what the change did to a file', () => {
  const graph = graphOf([
    module('a/deep/folder/run.py', [member('go', 1, 2, 'same')], { change: 'same' }),
    module('top.py', [], { change: 'same' }),
    node('Status', { file: 'src/order.py', kind: 'enum', change: 'same' }),
    node('Order', { kind: 'interface', change: 'removed' }),
  ])
  const step = stepOf('1', ...graph.nodes.map((n) => ref(n.file, 1, 1)))
  const files = [
    file('a/deep/folder/run.py', 'added'),
    { ...file('top.py'), added: 0 },
    file('src/order.py'),
    file('src/Order.py'),
  ]
  const html = classesHtml(graph, drawing(graph, [step], { files, room: 1200, tests: true }))
  assert.equal(boxText(html, 0), 'run.py|deep/folder|New|go()')
  assert.equal(boxText(html, 1), 'top.py|top folder')
  assert.equal(boxText(html, 2), 'Status|enum in order.py')
  assert.equal(boxText(html, 3), 'Order|interface in src|Removed')
})

test('a name too long for its box goes on where a word of it starts', () => {
  assert.deepEqual(nameLines('Order', 80), ['Order'])
  assert.deepEqual(nameLines('CheckoutController', 80), ['Checkout', 'Controller'])
  assert.deepEqual(nameLines('test_update_parts.py', 100), ['test_update_', 'parts.py'])
  // One word has no place to be cut at.
  assert.deepEqual(nameLines('averylongnamewithoutanyparts', 80), ['averylongnamewithoutanyparts'])
})

test('one line joins two boxes, with an arrow at each end where both use each other', () => {
  const steps = [
    stepOf('1', ref('src/A.py', 1, 1), ref('src/B.py', 1, 1)),
    stepOf('2', ref('src/C.py', 1, 1)),
  ]
  const lines = (edges: ClassGraph['edges']) => {
    const graph = graphOf([node('A'), node('B'), node('C')], edges)
    const html = classesHtml(graph, drawing(graph, steps))
    return [...html.matchAll(/<path class="edge class-link([^"]*)"([^>]*)\/>/g)].map(
      ([, is, rest]) => ({
        ends: /data-ends="([^"]*)"/.exec(rest)![1],
        hot: is.includes('is-hot'),
        dashed: rest.includes('stroke-dasharray'),
        start: /marker-start="url\(#([^)]*)\)"/.exec(rest)?.[1],
        end: /marker-end="url\(#([^)]*)\)"/.exec(rest)?.[1],
      }),
    )
  }
  const plain = { hot: true, dashed: false }
  assert.deepEqual(lines([[0, 1, 'uses']]), [
    { ...plain, ends: '0 1', start: undefined, end: 'class-arrow' },
  ])
  const both = lines([
    [0, 1, 'uses'],
    [1, 0, 'uses'],
  ])
  assert.equal(both.length, 1)
  assert.deepEqual([both[0].start, both[0].end], ['class-arrow', 'class-arrow'])
  // The class that is implemented stands over the one that does it, and the tip is on its side.
  assert.deepEqual(lines([[0, 1, 'impl']]), [
    { ...plain, ends: '1 0', dashed: true, start: 'class-tip', end: undefined },
  ])
  // The lines of the selected step lie over the others.
  assert.deepEqual(
    lines([
      [0, 1, 'uses'],
      [1, 2, 'uses'],
    ]).map((l) => l.hot),
    [false, true],
  )
})

test('a line starts at its box, so that a tip there points along it', () => {
  const graph = shop()
  const html = classesHtml(graph, drawing(graph, [PAY, CARD]))
  const [, path] = /<path class="edge class-link[^>]*? d="([^"]+)"/.exec(html)!
  const [, x, y, next] = /^M([\d.]+),([\d.]+) (.*)$/.exec(path)!
  assert.ok(!next.startsWith(`L${x},${y} `), path)
})

test('the tips have a legend where lines say more than that a class uses another', () => {
  const graph = shop()
  const steps = [PAY, CARD]
  assert.equal(legendHtml(graph, drawing(graph, steps)), '')
  graph.edges.push([1, 0, 'ext'])
  const legend = legendHtml(graph, drawing(graph, steps))
  assert.ok(legend.includes('</svg>extends<') && legend.includes('</svg>uses<'))
  assert.ok(!legend.includes('implements'))
})

test('a file with several boxes has one mark, which names the file', () => {
  const graph = graphOf([
    module('src/a.py', [member('go', 1, 2)]),
    node('A', { file: 'src/a.py', line: 5 }),
    node('B', { file: 'src/b.py', line: 1, end: 4 }),
    node('C', { file: 'src/b.py', line: 5, end: 9 }),
    node('D'),
    node('E'),
  ])
  const step = stepOf('1', ...graph.nodes.map((n) => ref(n.file, 1, 9)))
  const mark: FileMark = { of: 'file', done: 0, ranges: [] }
  const marks = new Map(['src/a.py', 'src/b.py', 'src/D.py'].map((path) => [path, mark]))
  const html = classesHtml(graph, drawing(graph, [step], { marks }))
  const box = (i: number) =>
    html.split('<div class="class-node').find((x) => x.includes(` data-node="${i}"`))!
  const checked = (i: number) => /data-check="([^"]*)"/.exec(box(i))?.[1]
  // The file's own box has it, or the first of its classes on a line for all of them.
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(checked), [
    'src/a.py',
    undefined,
    'src/b.py',
    undefined,
    'src/D.py',
    undefined,
  ])
  assert.ok(boxText(html, 2).endsWith('|All of b.py'))
  assert.equal(html.match(/All of/g)!.length, 1)
})

test('the box or function the reader went to is marked, by its file and line', () => {
  const graph = graphOf([node('A', { members: [member('go', 4, 6)] }), node('B')])
  const steps = [stepOf('1', ref('src/A.py', 4, 4)), stepOf('2', ref('src/B.py', 1, 1))]
  const current = (path: string, line: number) =>
    /data-at="([^"]+)"[^>]*aria-current/.exec(
      classesHtml(
        graph,
        drawing(graph, steps, { file: path, at: { diff: DIFF, side: 'new', line } }),
      ),
    )?.[1]
  assert.equal(current('src/A.py', 4), '0:0')
  assert.equal(current('src/A.py', 1), '0')
  assert.equal(current('src/B.py', 4), undefined)
})

test('a click on a removed class goes to the old side, and on a function to its own line', () => {
  const graph = graphOf([
    node('A', { change: 'removed', line: 3 }),
    node('B', { members: [member('go', 7, 8)] }),
  ])
  const place = (name: string) => placeAt(graph, ...lineAt(graph, name)!)
  assert.deepEqual(place('0'), { diff: DIFF, side: 'old', line: 3 })
  assert.deepEqual(place('1:0'), { diff: DIFF, side: 'new', line: 7 })
  assert.equal(lineAt(graph, '9'), null)
})

test('text of the code goes into the markup escaped', () => {
  const graph = graphOf([node('<b>', { file: '<i>/x.py', members: [member('"<u>', 1, 2)] })])
  const step = stepOf('1', ref('<i>/x.py', 1, 2))
  const html = classesHtml(graph, drawing(graph, [step]))
  assert.ok(!/<[biu]>/.test(html))
  assert.ok(html.includes('&lt;b&gt;') && html.includes('&quot;&lt;u&gt;()'))
})

test('files in no flow are listed without lines', () => {
  const graph = graphOf([node('A'), node('B')], [[0, 1, 'uses']])
  const steps = [stepOf('1', ref('src/A.py', 1, 1)), stepOf('2', ref('src/B.py', 1, 1))]
  const view = { ...viewOf(...steps), name: 'Not in any flow', leftOut: true } as View
  const d = drawing(graph, steps, { view })
  const html = classesHtml(graph, d)
  assert.ok(!html.includes('<path class="edge') && !html.includes('No links to the others'))
  assert.ok(html.includes('Has lines in no flow'))
  assert.equal(legendHtml(graph, d), '')
  assert.ok(classStepHtml(graph, d, view, steps[1]).includes('File 2 of 2'))
})

test('the line at the top names the flow, and turns off a switch with no tests to show', () => {
  const views = [viewOf(PAY), { ...viewOf(CARD), id: 'g', name: 'The <second>' }]
  const bar = classBarHtml(views, views[1], true)
  assert.ok(bar.includes('data-menu="flows"') && bar.includes('>2</span>'))
  assert.ok(bar.includes('The &lt;second&gt;') && bar.includes('data-tests checked'))
  assert.ok(classBarHtml(views, views[0], null).includes('data-tests disabled'))
  assert.equal(classBarHtml([], undefined, null), '')
})

test('the line at the bottom has the step alone, and says when the diagram has nothing of it', () => {
  const graph = shop()
  const styles = stepOf('4', ref('app.css', 1, 1))
  const steps = [PAY, CARD, TESTS, styles]
  const said = (step: Step, tests = false) => {
    const d = drawing(graph, steps, { step, tests })
    return classStepHtml(graph, d, d.view, step)
  }
  assert.ok(said(CARD).includes('Step 2 of 4') && said(CARD).includes('>Step 2</span>'))
  assert.ok(!said(CARD).includes('Flow') && !said(CARD).includes('class-step-none'))
  assert.ok(said(TESTS).includes('Only in tests, not shown'))
  assert.ok(!said(TESTS, true).includes('class-step-none'))
  assert.ok(said(styles).includes('Nothing in the diagram'))
  // While the graph is read, nothing is known.
  assert.ok(!classStepHtml(null, null, viewOf(PAY), PAY).includes('class-step-none'))
})

test('an empty diagram says why, and offers what would fill it', () => {
  const graph = shop()
  const said = (...steps: Step[]) => {
    const d = drawing(graph, steps)
    assert.equal(classesHtml(graph, d), '')
    return noClassesHtml(graph, d)
  }
  assert.ok(said(TESTS).includes('This flow points only at tests'))
  assert.ok(said(TESTS).includes('data-tests>Show tests'))
  assert.ok(said(stepOf('4', ref('app.css', 1, 1))).includes('No classes in this flow'))
  assert.ok(noClassesHtml(graphOf([]), { flow: new Map() }).includes('No classes in this change'))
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
