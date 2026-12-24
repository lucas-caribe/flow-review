// The states of the sidebar's Classes tab. The demo's graph is `classes.json`, what `flow-review classes`
// answers for it. `flows.json` holds four flows of a real review of this repository, with the part of its
// graph their steps point at. The class based code is made up.
import { readFileSync } from 'node:fs'
import type {
  ClassGraph,
  ClassNode,
  Feedback,
  FileEntry,
  Flow,
  Member,
  Ref,
  Step,
} from '../../src/protocol'
import {
  classBarHtml,
  classesHtml,
  classStepHtml,
  legendHtml,
  noClassesHtml,
  touchedBy,
  type Drawing,
  type Reading,
} from '../../ui/classes'
import { menuListHtml } from '../../ui/menu'
import { count, LEFT_OUT, viewsOf } from '../../ui/model'
import { fileMarks } from '../../ui/ranges'
import { errorHtml } from '../../ui/view'
import { bring, EDGE, fit, home, type Frame } from '../../ui/zoom'
import {
  demo,
  fill,
  LONG,
  long,
  manyFlows,
  none,
  results,
  swap,
  withLeftOut,
  type Shown,
  type SidebarState,
  type Stored,
  type TabState,
} from './tab'

/** What the Classes tab holds in a state: the graph, when it is not the demo's, and what the reader chose. */
export type Classes = Partial<Pick<Drawing, 'tests' | 'open' | 'full' | 'file' | 'at'>> & {
  now?: Reading
  /** The box under the pointer. */
  near?: number
  /** The menu of the flows is open. */
  menu?: boolean
}

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')) as T

/** About what the header, the tabs and the two bars leave the diagram of the window's height. */
const AROUND = 200

/** The Classes tab, the way frontends/orca/ui/sidebar.ts puts it together. */
export function classTab(
  shell: string,
  stored: Stored,
  s: Shown,
  fb: Feedback,
  width: number,
  tall: number,
): string {
  const { review } = stored
  const views = viewsOf(review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  const {
    now = { is: 'ready', graph: read<ClassGraph>('classes.json') },
    menu,
    near,
    ...own
  } = s.classes ?? {}
  const rows = (f: FileEntry) => stored.rows[f.path]
  const graph = now.is === 'ready' ? now.graph : null
  const d: Drawing | null = graph && {
    view,
    step,
    flow: touchedBy(
      graph,
      view.steps.flatMap((x) => x.refs),
      review.files,
      rows,
    ),
    touched: touchedBy(graph, step.refs, review.files, rows),
    tests: false,
    files: review.files,
    open: new Set(),
    full: new Set(),
    file: null,
    at: null,
    marks: fileMarks(fb, review, view.id, step.id),
    room: width - 2 * EDGE.x,
    ...own,
  }
  const some = !!d && [...d.flow.keys()].some((i) => graph!.nodes[i].test)
  let html = fill(shell, 'class-bar', classBarHtml(views, view, some ? d!.tests : null))
  html = fill(html, 'class-step', classStepHtml(graph, d, view, step))
  if (menu) {
    const items = views.map((v, i) => ({
      value: v.id,
      label: v.leftOut ? v.name : `${i + 1}. ${v.name}`,
      detail: count(v.steps.length, 'step'),
    }))
    const list = menuListHtml(
      'flows',
      { label: 'Flows of this review', groups: [{ items }], current: view.id },
      0,
    )
    html = swap(
      html,
      '</body>',
      `<div class="menu-pop" style="left:12px;top:148px;width:${width - 24}px">${list}</div></body>`,
    )
    html = swap(
      html,
      'aria-haspopup="listbox" aria-expanded="false" aria-label="Flow:',
      'aria-haspopup="listbox" aria-expanded="true" aria-label="Flow:',
    )
  }
  if (now.is === 'loading')
    return fill(
      html,
      'class-none',
      '<p class="class-wait"><span class="spinner"></span>Reading the classes</p>',
    )
  if (now.is === 'error') return fill(html, 'class-none', errorHtml(now.error, 'retry'))
  const chart = classesHtml(graph!, d!).replace(
    /class="edge class-link([^"]*)"(?=[^>]* data-ends="(\d+) (\d+)")/g,
    (line, is, ...ends) =>
      ends.slice(0, 2).includes(String(near)) ? `class="edge class-link${is} is-near"` : line,
  )
  if (!chart) return fill(html, 'class-none', noClassesHtml(graph!, d!))
  const [, w, h] = /style="width:([\d.]+)px;height:([\d.]+)px"/.exec(chart)!
  const frame: Frame = {
    box: { width, height: tall - AROUND },
    chart: { width: Number(w), height: Number(h) },
    corner: { width: 114, height: 40 },
  }
  const at = (s.place ?? inView(chart))(frame)
  const placed = `;transform:translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) scale(${at.scale})"`
  html = fill(html, 'class-chart', chart.replace(/(?<=height:[\d.]+px)"/, placed))
  return fill(html, 'class-keys', legendHtml(graph!, d!))
}
/** Where the diagram goes with the boxes of the selected step in view. */
const inView = (chart: string) => (f: Frame) => {
  const boxes = [
    ...chart.matchAll(
      /is-touched" data-node="\d+" style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px/g,
    ),
  ].map((m) => m.slice(1).map(Number))
  if (!boxes.length) return home(f)
  const x = Math.min(...boxes.map((b) => b[0]))
  const y = Math.min(...boxes.map((b) => b[1]))
  return bring(f, home(f), {
    x,
    y,
    width: Math.max(...boxes.map((b) => b[0] + b[2])) - x,
    height: Math.max(...boxes.map((b) => b[1] + b[3])) - y,
  })
}

/** The demo with other flows and files. */
function reviewOf(flows: Flow[], files: Partial<FileEntry>[]): Stored {
  const d = demo()
  const review = { ...d.review, flows, files: files as FileEntry[] }
  review.coverage = { ...review.coverage, leftOut: [] }
  review.overview = { ...review.overview, requirements: [] }
  return { review, rows: {} }
}

/** Four flows of a real review of this repository. */
function real(): { stored: Stored; graph: ClassGraph } {
  const { flows, files, graph } = read<{ flows: Flow[]; files: FileEntry[]; graph: ClassGraph }>(
    'flows.json',
  )
  return { stored: reviewOf(flows, files), graph }
}

const classNode = (file: string, name: string, more: Partial<ClassNode> = {}): ClassNode => ({
  file,
  name,
  kind: 'class',
  line: 1,
  end: 99,
  change: 'changed',
  ctx: false,
  test: false,
  members: [],
  ...more,
})
/** Methods of ten lines each, the first at line 10: those marked with `+` are new, with `=` as they were. */
const methods = (...names: string[]): Member[] =>
  names.map((name, i) => [
    name.replace(/^[+=]/, ''),
    'method',
    '+',
    10 * (i + 1),
    10 * (i + 1) + 9,
    name[0] === '+' ? 'new' : name[0] === '=' ? 'same' : 'changed',
  ])

/** Code made of classes: some extend or implement others, in the flow and outside it, and one file holds
 * two. `more` goes after each name. */
function payments(more = ''): { stored: Stored; graph: ClassGraph } {
  const name = (n: string) => n + more
  const at = (folder: string, n: string) => `app/${folder}/${name(n)}.php`
  const nodes = [
    classNode(at('Http', 'CheckoutController'), name('CheckoutController'), {
      members: methods('store', '=show'),
    }),
    classNode(at('Payments', 'ChargeOrder'), name('ChargeOrder'), {
      change: 'new',
      members: methods('+handle', '+retry', '+fail'),
    }),
    classNode(at('Payments', 'GatewayFactory'), name('GatewayFactory'), {
      members: methods('for', '=default'),
    }),
    classNode(at('Payments', 'Gateway'), name('Gateway'), {
      kind: 'abstract',
      members: methods('charge', '+idempotencyKey', '=name'),
    }),
    classNode(at('Payments', 'Refundable'), name('Refundable'), {
      kind: 'interface',
      change: 'new',
      members: methods('+refund'),
    }),
    classNode(at('Payments', 'CardGateway'), name('CardGateway'), {
      members: methods('charge', '+refund', '=name'),
    }),
    classNode(at('Payments', 'PixGateway'), name('PixGateway'), {
      change: 'new',
      members: methods('+charge'),
    }),
    classNode(at('Payments', 'LegacyGateway'), name('LegacyGateway'), {
      change: 'removed',
      members: methods('charge'),
    }),
    classNode(at('Models', 'Order'), name('Order'), {
      end: 49,
      members: methods('markPaid', '+markPending'),
    }),
    classNode(at('Models', 'Order'), name('OrderStatus'), {
      kind: 'enum',
      line: 60,
      end: 69,
      change: 'new',
    }),
    classNode('config/payments.php', 'payments.php', { kind: 'config', change: 'changed' }),
    classNode('tests/Payments/CardGatewayTest.php', name('CardGatewayTest'), {
      test: true,
      members: methods('+test_a_card_is_charged_once', '+test_a_refund_goes_back_to_the_card'),
    }),
    classNode('vendor/Model.php', 'Model', { ctx: true, change: 'same' }),
    classNode('app/Contracts/HasStatus.php', 'HasStatus', { ctx: true, kind: 'interface' }),
  ]
  const edges: ClassGraph['edges'] = [
    [0, 1, 'uses'],
    [1, 2, 'uses'],
    [1, 8, 'uses'],
    [1, 3, 'uses'],
    [2, 3, 'uses'],
    [2, 5, 'uses'],
    [2, 6, 'uses'],
    [5, 3, 'ext'],
    [6, 3, 'ext'],
    [7, 3, 'ext'],
    [5, 4, 'impl'],
    [8, 9, 'uses'],
    [8, 12, 'ext'],
    [8, 13, 'impl'],
    [11, 5, 'tests'],
  ]
  const ref = (i: number, a = 10, b = 11): Ref => ({
    file: nodes[i].file,
    side: nodes[i].change === 'removed' ? 'old' : 'new',
    lines: [a, b],
  })
  const step = (id: string, label: string, ...refs: Ref[]): Step => ({
    id,
    label,
    kind: 'step',
    change: 'changed',
    refs,
  })
  const flows: Flow[] = [
    {
      id: 'pay',
      name: 'A shopper pays an order' + more,
      why: '',
      edges: [],
      steps: [
        step('post', 'The order is sent', ref(0)),
        step(
          'charge',
          'Charge it, or keep it for later',
          ref(1, 10, 39),
          ref(8, 10, 29),
          ref(9, 60, 69),
        ),
        step('pick', 'Pick the gateway', ref(2), ref(5), ref(6)),
        step('card', 'Charge and refund the card', ref(5, 10, 29), ref(3, 10, 29), ref(4)),
        step('old', 'The old gateway is gone', ref(7)),
        step('settings', 'The settings of the gateways', ref(10, 1, 9)),
        step('styles', 'The page of the receipt', { ...ref(0), file: 'resources/receipt.css' }),
        step('tests', 'Tests of the card', ref(11, 10, 29)),
      ],
    },
    {
      id: 'test',
      name: 'Only its tests',
      why: '',
      edges: [],
      steps: [step('t', 'The tests', ref(11))],
    },
    {
      id: 'style',
      name: 'Only styles',
      why: '',
      edges: [],
      steps: [step('s', 'The styles', { ...ref(0), file: 'resources/receipt.css' })],
    },
  ]
  const status = {
    new: 'added',
    changed: 'modified',
    removed: 'deleted',
    same: 'unchanged',
  } as const
  const files = [...new Set(nodes.filter((n) => !n.ctx).map((n) => n.file))].map((path) => {
    const n = nodes.find((x) => x.file === path)!
    return { path, status: status[n.change], added: 9, removed: 3 }
  })
  files.push({ path: 'resources/receipt.css', status: 'modified', added: 4, removed: 0 })
  return {
    stored: reviewOf(flows, files),
    graph: { diff: demo().review.diff, nodes, edges },
  }
}

/** The sidebar's Classes tab: each state of the diagram, at the widths it can have. */
export function classStates(state: SidebarState): TabState[] {
  const node = 'class="class-node'
  const tab = 'classes' as const
  const one = { flow: 'checkout', step: 'charge', tab }
  const { stored: own, graph } = real()
  const now: Reading = { is: 'ready', graph }
  const update = { flow: 'update', step: own.review.flows[3].steps[6].id, tab }
  const code = payments()
  const oo: Reading = { is: 'ready', graph: code.graph }
  const pay = { flow: 'pay', step: 'card', tab }
  const wide = payments(LONG.replace(/\W+/g, ''))
  const tests = own.review.flows[3].steps[7].id
  const twelve = manyFlows()
  twelve.review.flows.push(
    ...Array.from({ length: 5 }, (_, i) => ({ ...twelve.review.flows[0], id: `x${i}` })),
  )
  const passed = { ...none(), tests: results(demo()) }
  const error = 'the classes were not worked out: the store is locked by another command'
  const empty: Reading = { is: 'ready', graph: { ...graph, nodes: [], edges: [] } }
  return [280, 440, 600].flatMap((w) => [
    state(`classes-${w}`, node, demo(), one, w),
    state(`classes-tests-${w}`, 'checked', demo(), { ...one, classes: { tests: true } }, w),
    state(
      `classes-largest-${w}`,
      'No links to the others',
      own,
      { ...update, classes: { now }, read: { [update.step]: [0, 1] } },
      w,
    ),
    state(
      `classes-largest-tests-${w}`,
      'checked',
      own,
      { ...update, step: tests, classes: { now, tests: true } },
      w,
    ),
    state(
      `classes-largest-fitted-${w}`,
      'scale(0.',
      own,
      { ...update, step: tests, classes: { now, tests: true }, place: fit },
      w,
    ),
    state(`classes-folds-${w}`, node, own, { flow: 'overview', tab, classes: { now } }, w),
    state(
      `classes-near-${w}`,
      'is-near',
      own,
      {
        ...update,
        step: own.review.flows[3].steps[3].id,
        classes: { now, near: graph.nodes.findIndex((n) => n.name === 'refresh.py') },
      },
      w,
    ),
    state(
      `classes-list-${w}`,
      'Show fewer',
      own,
      {
        flow: 'walk',
        step: own.review.flows[1].steps[2].id,
        tab,
        classes: { now, full: new Set(['frontends/orca/ui/zoom.ts zoom.ts']) },
        focus: '[data-more]',
      },
      w,
    ),
    state(
      `classes-shared-${w}`,
      'All of Order.php',
      code.stored,
      { ...pay, step: 'charge', classes: { now: oo } },
      w,
    ),
    state(
      `classes-kinds-${w}`,
      'class-tip',
      code.stored,
      { ...pay, classes: { now: oo }, read: { card: [0] } },
      w,
    ),
    state(
      `classes-opened-${w}`,
      'aria-current="true"',
      code.stored,
      {
        ...pay,
        step: 'pick',
        classes: {
          now: oo,
          open: new Set([
            'app/Models/Order.php Order',
            'app/Models/Order.php OrderStatus',
            'app/Payments/ChargeOrder.php ChargeOrder',
          ]),
          file: 'app/Payments/ChargeOrder.php',
          at: { diff: '', side: 'new', line: 20 },
        },
      },
      w,
    ),
    state(
      `classes-removed-${w}`,
      'is-removed',
      code.stored,
      { ...pay, step: 'old', classes: { now: oo } },
      w,
    ),
    state(
      `classes-class-tests-${w}`,
      'CardGatewayTest',
      code.stored,
      { ...pay, step: 'tests', classes: { now: oo, tests: true } },
      w,
    ),
    state(
      `classes-long-${w}`,
      node,
      wide.stored,
      { ...pay, step: 'charge', classes: { now: { is: 'ready', graph: wide.graph } } },
      w,
    ),
    state(
      `classes-no-box-${w}`,
      'Nothing in the diagram',
      code.stored,
      { ...pay, step: 'styles', classes: { now: oo } },
      w,
    ),
    state(
      `classes-hidden-${w}`,
      'Only in tests, not shown',
      code.stored,
      { ...pay, step: 'tests', classes: { now: oo } },
      w,
    ),
    state(
      `classes-only-tests-${w}`,
      'Show tests',
      code.stored,
      { flow: 'test', tab, classes: { now: oo } },
      w,
    ),
    state(
      `classes-empty-flow-${w}`,
      'No classes in this flow',
      code.stored,
      { flow: 'style', tab, classes: { now: oo } },
      w,
    ),
    state(
      `classes-none-${w}`,
      'No classes in this change',
      code.stored,
      { ...pay, classes: { now: empty } },
      w,
    ),
    state(
      `classes-loading-${w}`,
      'Reading the classes',
      demo(),
      { ...one, classes: { now: { is: 'loading' } } },
      w,
    ),
    state(
      `classes-error-${w}`,
      'data-action="retry"',
      demo(),
      { ...one, classes: { now: { is: 'error', error } } },
      w,
    ),
    state(`classes-left-out-${w}`, node, withLeftOut(), { flow: LEFT_OUT, tab }, w),
    state(`classes-archived-${w}`, 'is-archived', demo(), { ...one, archived: true }, w),
    state(`classes-menu-${w}`, 'menu-pop', own, { ...update, classes: { now, menu: true } }, w),
    state(`classes-long-review-${w}`, 'class-none', long(), { tab, classes: { now: empty } }, w),
    state(
      `classes-focus-${w}`,
      'data-focus',
      twelve,
      { ...one, feedback: passed, focus: '[data-at="5"]' },
      w,
    ),
    state(
      `classes-check-${w}`,
      'data-focus',
      own,
      { ...update, classes: { now }, focus: '[data-check="cli/main.py"]' },
      w,
    ),
    state(`classes-field-${w}`, 'data-focus', demo(), { ...one, focus: '.flow-field' }, w),
    state(`classes-short-${w}`, node, demo(), { ...one, focus: '[data-at="5:0"]' }, w, 420),
  ])
}
