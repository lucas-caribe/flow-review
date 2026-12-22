// The states of the review tab and of the sidebar's review panel, built from the real markup and a
// stored review: `demo.json` is what
// `flow-review show --json` answers for example/, with the rows of its files.
import { readFileSync } from 'node:fs'
import type { FileEntry, Review, Row, StepKind } from '../../src/protocol'
import { bareEnds, columns, itemsHtml, itemsOf, noRows, rulerHtml, type Drawn } from '../../ui/diff'
import { menuListHtml } from '../../ui/menu'
import {
  filesOf,
  joined,
  LEFT_OUT,
  openLines,
  PALETTE,
  rangesIn,
  viewsOf,
  type Range,
} from '../../ui/model'
import * as panes from '../../ui/panes'
import { treeOf, treeRows } from '../../ui/tree'
import { errorHtml, esc, noReviewsHtml } from '../../ui/view'

type Stored = { review: Review; rows: Record<string, Row[]> }
const demo = (): Stored =>
  JSON.parse(readFileSync(new URL('./demo.json', import.meta.url), 'utf8')) as Stored

/** Puts `inner` in the element with `id`, which the shell leaves empty. */
export function fill(html: string, id: string, inner: string): string {
  const re = new RegExp(`(<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>)\\s*(?=</)`)
  if (!re.test(html)) throw new Error(`the page has no empty #${id}`)
  return html.replace(re, (_, open: string) => open + inner)
}
/** Replaces one piece of a page, failing when the page no longer has it. */
export function swap(html: string, from: string | RegExp, to: string): string {
  if (typeof from === 'string' ? !html.includes(from) : !from.test(html))
    throw new Error(`the page has no ${from}`)
  return html.replace(from, () => to)
}

type Shown = {
  flow?: string
  step?: string
  file?: string
  tab?: 'overview' | 'flows'
  /** The button that shows the review panel. */
  panel?: boolean
  several?: boolean
  /** Classes of the panes' box. */
  cls?: string
  notice?: string
  error?: string
  /** What takes the place of the code. */
  instead?: string
  /** The selector of the element that has the focus. */
  focus?: string
}

/** The tab showing `stored`, the way ui/review.ts puts it together. */
export function tabPage(shell: string, stored: Stored, s: Shown): string {
  const { review } = stored
  const views = viewsOf(review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  const path = s.file ?? filesOf(step)[0]
  const file = review.files.find((f) => f.path === path)!
  const rows = stored.rows[path] ?? []
  const marksIn = (v: typeof view) =>
    v.steps.flatMap((x, i) => {
      const ranges = rangesIn(v, x, rows, path)
      return ranges.length ? [{ step: x, number: i + 1, ranges }] : []
    })
  const marks = marksIn(view)
  const keep: Range[] = joined(views.flatMap(marksIn).flatMap((m) => m.ranges))
  const drawn: Drawn = {
    file,
    rows,
    lines: openLines(rows),
    ends: bareEnds(file, rows),
    items: itemsOf(rows, keep, marks, { row: 20, bar: 24 }),
    view,
    marks,
    selected: step.id,
    active: 0,
  }
  const count = drawn.items.at.length
  const steps = new Map<string, number>()
  for (const x of view.steps) for (const p of filesOf(x)) steps.set(p, (steps.get(p) ?? 0) + 1)

  let html = swap(
    shell,
    /<h1 class="head-title">Flow Review<\/h1>/,
    panes.headHtml(review, !!s.several, '09:30'),
  )
  html = swap(
    html,
    '<main id="review" class="review" hidden>',
    `<main id="review" class="review ${panes.flowClass(view)} ${s.cls ?? ''}">`,
  )
  html = swap(html, '<main id="reviews"', '<main id="reviews" hidden')
  if (s.notice) html = fill(html, 'notice', errorHtml(s.notice, 'retry'))
  if (s.error) html = fill(html, 'diff-error', errorHtml(s.error, 'dismiss'))
  html = fill(
    html,
    'tree',
    panes.treeHtml(treeRows(treeOf(review.files), new Set(), new Set(steps.keys()), false), {
      view,
      steps,
      chosen: new Set(filesOf(step)),
      current: path,
      tab: path,
    }),
  )
  html = fill(html, 'file-head', panes.fileHeadHtml(file))
  const instead =
    s.instead ??
    (file.rows ? '' : `<div class="empty"><p class="empty-title">${noRows(file)}</p></div>`)
  if (instead) {
    html = swap(html, 'class="code is-focused"', 'class="code is-focused" hidden')
    html = swap(html, /id="code-none" hidden(="")?/, 'id="code-none"')
    html = fill(html, 'code-none', instead)
  } else {
    html = swap(
      html,
      'id="code-space"',
      `id="code-space" style="height:${drawn.items.top[count] + 24}px;min-width:calc(var(--gutter) + ${columns(rows)}ch + ${file.noFinalNewline.length ? 280 : 24}px)"`,
    )
    html = fill(html, 'code-rows', itemsHtml(drawn, 0, Math.min(count, 80)))
    html = fill(html, 'ruler-file', rulerHtml(drawn, 700, 'file'))
    html = fill(html, 'ruler-step', rulerHtml(drawn, 700, 'step'))
  }
  html = fill(html, 'walk', panes.walkHtml(views, view, step, !!s.panel))
  if (s.focus)
    html = swap(
      html,
      '<body class="surface-tab"',
      `<body class="surface-tab" data-focus='${s.focus}'`,
    )
  return html
}

/** The sidebar showing `stored`, the way ui/sidebar.ts puts it together. `room`: the chart's width. */
function sidebarPage(shell: string, stored: Stored, s: Shown, room: number): string {
  const { review } = stored
  const views = viewsOf(review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  let html = swap(
    shell,
    '<h1 class="head-title">Flow Review</h1>',
    `<h1 class="head-title" title="${esc(review.title)}"><span class="picker-label">${esc(review.title)}</span></h1>`,
  )
  html = swap(html, '<main class="app"', '<main class="app has-review"')
  html = swap(html, 'class="btn primary"', 'class="btn outline"')
  html = swap(html, 'Open review tab', 'Open tab')
  html = swap(
    html,
    /<section class="panel"[^>]*? hidden(="")?>/,
    `<section class="panel ${panes.flowClass(view)}" id="panel" aria-label="Review">`,
  )
  if (s.error) html = fill(html, 'error-slot', errorHtml(s.error, 'dismiss'))
  html = fill(html, 'flow-total', String(review.flows.length))
  html = fill(html, 'overview', panes.overviewHtml(review, views))
  html = fill(html, 'flow-list', panes.flowListHtml(views, view.id))
  html = fill(html, 'flow-head', panes.flowHeadHtml(view))
  html = fill(html, 'chart', panes.chartHtml(view, step.id, room))
  html = fill(html, 'step', panes.stepHtml(view, step, review.files, filesOf(step)[0]))
  if (s.tab === 'flows') {
    html = swap(
      html,
      /(id="tab-overview"[^>]*)aria-selected="true"/,
      'id="tab-overview" role="tab"',
    )
    html = swap(
      html,
      /(id="tab-flows"[^>]*)aria-selected="false"/,
      'id="tab-flows" aria-selected="true"',
    )
    html = swap(html, 'class="overview" id="overview"', 'class="overview" id="overview" hidden')
    html = swap(html, /(aria-labelledby="tab-flows") hidden/, 'aria-labelledby="tab-flows"')
  }
  if (s.focus)
    html = swap(
      html,
      '<body class="surface-sidebar"',
      `<body class="surface-sidebar" data-focus='${s.focus}'`,
    )
  return html
}

/** The demo with changed lines in no flow: two steps of its flows point at nothing. */
function withLeftOut(): Stored {
  const d = demo()
  const { coverage } = d.review
  coverage.leftOut = [
    { file: 'app/payments/charge.py', lines: [24, 27], side: 'new' },
    { file: 'tests/payments/test_retry.py', lines: [1, 25], side: 'new' },
  ]
  coverage.inFlows = coverage.changed - 29
  for (const f of d.review.flows)
    for (const s of f.steps)
      s.refs = s.refs.filter(
        (r) => !coverage.leftOut.some((l) => l.file === r.file && r.lines[1] >= l.lines[0]),
      )
  return d
}

const LONG =
  'A very long name that goes on without a break: ConfigurableRetryableSoftDeclineSchedulerFactoryBeanPostProcessorImplementation'
/** Long names and texts everywhere, a step of each kind, a loop, and files of each status. */
function long(): Stored {
  const d = demo()
  const r = d.review
  r.title = LONG
  r.summary = `${LONG}. ${LONG}.`
  r.branch = `feature/${LONG.replace(/\W+/g, '-')}`
  r.overview.source = LONG
  r.overview.built = [`${LONG} with \`${LONG}\``]
  const [first] = r.overview.requirements
  r.overview.requirements = (['covered', 'partial', 'missing', 'later'] as const).map(
    (status, i) => ({
      ...first,
      id: i ? `AC${i}` : LONG.slice(0, 60),
      title: i ? `Requirement ${i}` : LONG,
      note: LONG,
      text: `${LONG} ${LONG}`,
      status,
    }),
  )
  const kinds: StepKind[] = ['entry', 'step', 'decision', 'data', 'config', 'output', 'test']
  const path = `app/${'a_long_folder_name/'.repeat(4)}${LONG.replace(/\W+/g, '_')}.py`
  const file: FileEntry = {
    ...r.files[0],
    path,
    old: 'app/api/checkout.py',
    status: 'renamed',
    newMode: '100755',
    noFinalNewline: ['old'],
    added: 12345,
  }
  d.rows[path] = [
    ...d.rows['app/api/checkout.py'].slice(0, 6),
    ...Array.from({ length: 30 }, (_, i): Row => [' ', 7 + i, 8 + i, `unchanged ${i}`]),
    ['+', null, 38, `text = "${'long line '.repeat(300)}"`],
    ['+', null, 39, 'hidden = "\u202e"\r'],
    ['-', 37, null, 'last'],
    ['+', null, 40, 'last'],
  ]
  const gone: FileEntry = {
    ...file,
    path: 'app/gone.py',
    old: null,
    status: 'deleted',
    newMode: null,
  }
  const image: FileEntry = { ...file, path: 'logo.png', old: null, binary: true, rows: null }
  r.files = [file, gone, image, ...r.files]
  r.flows = [
    {
      id: 'long',
      name: LONG,
      why: `${LONG} ${LONG}`,
      steps: kinds.map((kind, i) => ({
        id: kind,
        kind,
        label: i === 1 ? LONG : `Step of kind ${kind}`,
        change: (['new', 'changed', 'same'] as const)[i % 3],
        note: LONG,
        check: LONG,
        example: `\`${LONG}\``,
        refs: [
          { file: path, lines: [1, 5], side: 'new' },
          { file: 'app/gone.py', lines: [1, 5], side: 'old' },
        ],
      })),
      edges: [
        ['entry', 'step'],
        ['step', 'decision', LONG],
        ['decision', 'data', 'yes'],
        ['decision', 'config', 'no'],
        ['data', 'output'],
        ['output', 'step', 'again'],
        ['entry', 'output', 'skips'],
      ],
    },
    ...Array.from({ length: 10 }, (_, i) => ({
      ...r.flows[1],
      id: `f${i}`,
      name: `Flow ${i + 2}`,
    })),
  ]
  return d
}

/** Every syntax color on every fill of a row, for each flow's tint and outside the step. */
function colorsHtml(): string {
  const code = ['return Card("x", 42, $var)  # a comment', 'text'].join(' ')
  const types = [' ', '-', '+'] as const
  const file = demo().review.files[0]
  const rows: Row[] = types.map((t, i) => [t, i + 1, i + 1, code])
  return Array.from({ length: PALETTE + 1 }, (_, color) => {
    const steps = ['a', 'b'].map((id) => ({
      id,
      label: `Flow ${color}`,
      kind: 'data' as const,
      change: 'changed' as const,
      refs: [],
    }))
    const of = (selected: string) =>
      itemsHtml(
        {
          file,
          rows,
          lines: openLines(rows),
          ends: { old: -1, new: -1 },
          items: itemsOf(rows, [], [{ step: steps[0], number: 1, ranges: [[0, 2]] }], {
            row: 20,
            bar: 24,
          }),
          view: undefined,
          marks: [
            { step: steps[0], number: 1, ranges: [[0, 2]] },
            { step: steps[1], number: 2, ranges: [[9, 9]] },
          ],
          selected,
          active: 1,
        },
        0,
        4,
      )
    return `<div class="code is-focused flow-${color}" style="position:relative;overflow:hidden">${of('a')}${color ? '' : of('b')}</div>`
  }).join('')
}

export type TabState = {
  name: string
  width: number
  height: number
  key: string
  html: string
}

/** The sidebar's states with a review, at the widths it can have. */
export function sidebarStates(shell: string): TabState[] {
  const one = { flow: 'checkout', step: 'charge', tab: 'flows' as const }
  const state = (name: string, key: string, stored: Stored, s: Shown, width = 440): TabState => ({
    name: `sidebar-${name}`,
    width,
    height: 920,
    key,
    html: sidebarPage(shell, stored, s, width - 34),
  })
  return [
    ...[280, 440, 600].flatMap((w) => [
      state(`overview-${w}`, 'class="reqs"', demo(), {}, w),
      state(`flows-${w}`, 'class="node', demo(), one, w),
      state(`long-${w}`, 'class="node', long(), { tab: 'flows', step: 'step' }, w),
      state(`long-overview-${w}`, 'is-later', long(), {}, w),
    ]),
    state('left-out', 'no flow covers', withLeftOut(), { flow: LEFT_OUT, tab: 'flows' }),
    state('left-out-overview', 'class="left-out"', withLeftOut(), {}),
    state('open-error', 'Orca could not', demo(), {
      ...one,
      error: 'Orca could not open the file: No Orca workspace contains the current directory',
    }),
    state('focus', 'data-focus', demo(), { ...one, focus: '.node[aria-pressed="true"]' }),
    {
      name: 'sidebar-loading',
      width: 440,
      height: 500,
      key: 'wait-panel',
      html: fill(shell, 'reviews', panes.panelSkeletonHtml()),
    },
    {
      name: 'sidebar-empty',
      width: 440,
      height: 320,
      key: 'No reviews yet',
      html: fill(shell, 'reviews', noReviewsHtml()),
    },
  ]
}

export function tabStates(shell: string): TabState[] {
  const wide = { width: 1130, height: 880 }
  const one = { flow: 'checkout', step: 'charge' }
  const menu = menuListHtml(
    'reviews',
    {
      label: 'Reviews of this workspace',
      current: 'a',
      groups: [
        {
          items: [
            {
              value: 'a',
              label: 'Checkout: retry soft declines once',
              detail: 'master, updated 09:30',
            },
            { value: 'b', label: LONG, detail: 'master, updated 30 Jan, 17:05' },
          ],
        },
      ],
    },
    0,
  )
  const start = (inner: string) => fill(shell, 'reviews', inner)
  return [
    {
      name: 'review-empty',
      width: 900,
      height: 500,
      key: 'No reviews yet',
      html: start(noReviewsHtml()),
    },
    { name: 'review-loading', ...wide, key: 'tab-wait', html: start(panes.tabSkeletonHtml()) },
    {
      name: 'review-error',
      width: 900,
      height: 500,
      key: 'data-action="retry"',
      html: start(errorHtml('Flow Review needs python3 on PATH', 'retry')),
    },
    {
      name: 'review-code',
      ...wide,
      key: 'class="walk-step"',
      html: tabPage(shell, demo(), one),
    },
    {
      name: 'review-panel-closed',
      ...wide,
      key: 'data-action="panel"',
      html: tabPage(shell, demo(), { ...one, panel: true }),
    },
    {
      name: 'review-left-out',
      ...wide,
      key: 'Not in any flow',
      html: tabPage(shell, withLeftOut(), { flow: LEFT_OUT }),
    },
    {
      name: 'review-picker',
      ...wide,
      key: 'class="menu-pop"',
      html: swap(
        tabPage(shell, demo(), { several: true }),
        '</body>',
        `<div class="menu-pop" style="left:12px;top:44px;width:420px">${menu}</div></body>`,
      ),
    },
    {
      name: 'review-file-wait',
      ...wide,
      key: 'class="code-wait"',
      html: tabPage(shell, demo(), { ...one, instead: panes.codeSkeletonHtml() }),
    },
    {
      name: 'review-errors',
      ...wide,
      key: 'Orca could not',
      html: tabPage(shell, demo(), {
        ...one,
        notice: 'another command held the store for 30s; nothing was changed, try again',
        error: 'Orca could not open the file: No Orca workspace contains the current directory',
      }),
    },
    {
      name: 'review-focus-code',
      ...wide,
      key: 'data-focus',
      html: tabPage(shell, demo(), { ...one, focus: '#code' }),
    },
    {
      name: 'review-long',
      ...wide,
      key: 'more characters',
      html: tabPage(shell, long(), { step: 'step', several: true, panel: true }),
    },
    {
      name: 'review-binary',
      ...wide,
      key: 'A binary file',
      html: tabPage(shell, long(), { file: 'logo.png' }),
    },
    {
      name: 'review-narrow',
      width: 680,
      height: 700,
      key: 'class="walk-step"',
      html: tabPage(shell, demo(), { ...one, panel: true }),
    },
    {
      name: 'review-narrow-files',
      width: 680,
      height: 700,
      key: 'show-files',
      html: tabPage(shell, demo(), { ...one, cls: 'show-files' }),
    },
    {
      name: 'review-small',
      width: 440,
      height: 700,
      key: 'class="walk-step"',
      html: tabPage(shell, long(), { panel: true }),
    },
    {
      name: 'code-colors',
      width: 700,
      height: 1080,
      key: 'tk-f',
      html: start(colorsHtml()),
    },
  ]
}
