// The markup of both pages' panes, as strings: the tab's header, file list and the line that names the
// selected step; the sidebar's overview, flows, chart and step. frontends/orca/ui/diff.ts draws the code.
import type {
  FileEntry,
  Picture,
  Requirement,
  RequirementStatus,
  Review,
  Step,
  StepRange,
} from '../src/protocol'
import { inOrder } from './folds'
import { baseName, count, isOutdated, type View } from './model'
import {
  countText,
  doneOf,
  fileMarkText,
  rangeLines,
  rangeName,
  type FileMark,
  type Marking,
} from './ranges'
import { layout, layoutIn, NODE } from './layout'
import type { TreeRow } from './tree'
import { fileNotes } from './diff'
import type { MenuItem, MenuSpec } from './menu'
import { CHECK, checkedOf, checkHtml, esc, ICON, KIND, richHtml } from './view'
import type { Place } from './zoom'

/** The reviewed steps of each flow, once they are known. */
type Done = ReadonlyMap<string, ReadonlySet<string>>

const number = (n: number) => n.toLocaleString('en-US')
/** The class that hands an element its flow's color as `--flow`. */
export const flowClass = (v: View | undefined): string => (v?.color ? `flow-${v.color}` : 'flow-0')
/** The number of a flow, on its color. */
const numHtml = (views: readonly View[], v: View): string =>
  `<span class="flow-num ${flowClass(v)}">${v.leftOut ? ICON.warn : views.indexOf(v) + 1}</span>`

/** What the change is, in words. */
export function changeText(review: Pick<Review, 'branch' | 'base' | 'head'>): string {
  const on = review.branch ?? `detached at ${review.head?.slice(0, 7) ?? 'no commit'}`
  return review.base.ref === 'HEAD'
    ? `${on}, uncommitted changes`
    : `${on}, changes since ${review.base.ref}`
}

/** A time as the reader's clock shows it, with the day when it is not today. */
export function timeText(iso: string, now = new Date(), locale?: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return at.toDateString() === now.toDateString()
    ? time
    : `${at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${time}`
}

export type TabView = 'code' | 'comments'
export const TAB_VIEWS: readonly TabView[] = ['code', 'comments']
export type ViewTabs = { on: TabView; comments: number }

export type SideTab = 'overview' | 'flows' | 'tests'
export const SIDE_TABS: readonly SideTab[] = ['overview', 'flows', 'tests']
/** The sidebar's tab once a step is picked or a review comes in: the flows, except for a reader on
 * the tests, who reads the code beside them. */
export const tabAfterPick = (on: SideTab): SideTab => (on === 'tests' ? on : 'flows')
/** The count on the Tests tab: the tests done of all. */
export const testCount = ([done, total]: [number, number]): string =>
  total ? `${done}/${total}` : '0'

/** The tabs that switch the whole review tab. */
function viewTabsHtml({ on, comments }: ViewTabs): string {
  const tab = (view: TabView, name: string, n: string) =>
    `<button class="tab" type="button" role="tab" id="view-${view}" data-view="${view}" aria-controls="${view === 'code' ? 'review' : `${view}-view`}" aria-selected="${view === on}" tabindex="${view === on ? 0 : -1}"><span>${name}</span>${n ? `<span class="n">${n}</span>` : ''}</button>`
  return `<div class="tabs views" role="tablist" aria-label="View">${tab('code', 'Code', '')}${tab('comments', 'Comments', String(comments))}</div>`
}

/** Whether the selected step is reviewed, and the button that changes it. `ranges`: how many of its
 * ranges are. */
export function markHtml(mark: Marking, ranges: readonly StepRange[] = []): string {
  const on = mark === 'yes'
  const done = doneOf(ranges)
  const part =
    !on && done && done < ranges.length
      ? `<span class="mark-part">${done}/${ranges.length}</span>`
      : ''
  const said = part ? `, ${countText([done, ranges.length])} done` : ''
  const name = on ? 'Reviewed' : 'Mark reviewed'
  return `<button class="btn outline mark" type="button" data-action="mark" aria-pressed="${part ? 'mixed' : on}" aria-keyshortcuts="r" aria-label="${name}${said}" title="${name}${said} (r)">${on ? ICON.checkCircle : part ? ICON.partial : ICON.circle}<span class="mark-name">${name}</span>${part}</button>${mark === 'earlier' ? `<span class="earlier" title="Reviewed on an earlier version">${ICON.later}<span>Reviewed on an earlier version</span></span>` : ''}`
}

/** Marks what has lost its code. */
export const outdatedTag = (title: string): string =>
  `<span class="tag is-outdated" title="${esc(title)}">Outdated</span>`
const STEP_OUTDATED = 'Code of this step changed since the review'

/** The header: the title, or the picker when the workspace has several reviews, then the views. */
export function headHtml(
  review: Review,
  updated: string,
  tabs?: ViewTabs,
  /** The way to an agent: its state and the button. */
  agent = '',
  /** The review's repository, when that is not the workspace's own. */
  repo?: string,
): string {
  const title = `<h1 class="head-title" title="${esc(review.title)}"><span class="picker-label">${esc(review.title)}</span></h1>`
  const change = repo ? `${repo} · ${changeText(review)}` : changeText(review)
  return `${title}${tabs ? viewTabsHtml(tabs) : ''}<span class="head-change" title="${esc(change)}">${ICON.branch}<span>${esc(change)}</span></span><span class="head-time">Updated ${esc(updated)}</span>${agent ? `<span class="head-agent">${agent}</span>` : ''}`
}

/** The line over the code: the selected flow, which is a menu of them all, and its step, with the way
 * to the ones beside it. `panel`: the button that shows the review panel. */
export function walkHtml(
  views: readonly View[],
  v: View | undefined,
  step: Step | undefined,
  panel: boolean,
  mark?: Marking,
  ranges?: readonly StepRange[],
): string {
  if (!v) return ''
  const i = step ? v.steps.indexOf(step) : -1
  const named = step
    ? `<span class="walk-step" title="${esc(step.label)}">${v.leftOut ? '' : `${i + 1}. `}${esc(step.label)}</span>`
    : '<span class="walk-step muted">This flow has no steps</span>'
  const outdated = step && isOutdated(step) ? outdatedTag(STEP_OUTDATED) : ''
  return `<button class="picker" type="button" data-menu="flows" aria-haspopup="listbox" aria-expanded="false" title="${esc(v.name)}">${numHtml(views, v)}<span class="picker-label">${esc(v.name)}</span>${ICON.chevron}</button>${moveHtml('prev', v)}${moveHtml('next', v)}${named}${outdated}${step ? `<span class="walk-at">${v.leftOut ? 'File' : 'Step'} ${i + 1} of ${v.steps.length}</span>` : ''}${step && mark && !v.leftOut ? `<span class="walk-mark">${markHtml(mark, ranges)}</span>` : ''}${panel ? `<button class="btn outline walk-panel" type="button" data-action="panel" title="Show the overview and the flows in the sidebar">${ICON.panel}<span>Show flows</span></button>` : ''}`
}
const MOVES = {
  prev: ['Previous step', ICON.chevronLeft, 'left arrow or k'],
  next: ['Next step', ICON.chevronRight, 'right arrow or j'],
} as const
function moveHtml(to: keyof typeof MOVES, v: View): string {
  const [name, icon, keys] = MOVES[to]
  return `<button class="icon-btn sm" type="button" data-move="${to}" aria-label="${name}" title="${name} (${keys})"${v.steps.length < 2 ? ' disabled' : ''}>${icon}</button>`
}

export const overviewTotals = (review: Review) => {
  const changed = review.files.filter((f) => f.status !== 'unchanged')
  const sum = (of: 'added' | 'removed') => changed.reduce((n, f) => n + f[of], 0)
  const { changed: all, inFlows } = review.coverage
  return {
    files: changed.length,
    added: sum('added'),
    removed: sum('removed'),
    // Rounded down, so 100% means every line.
    covered: all ? Math.floor((inFlows / all) * 100) : 100,
    leftOut: all - inFlows,
  }
}

export const STATUS: Record<RequirementStatus, { name: string; icon: string }> = {
  covered: { name: 'Covered', icon: ICON.checkCircle },
  partial: { name: 'Partial', icon: ICON.partial },
  missing: { name: 'Missing', icon: ICON.missing },
  later: { name: 'Not in this change', icon: ICON.later },
}

const exampleHtml = (text?: string) =>
  text ? `<p class="example"><span class="example-label">Example</span>${richHtml(text)}</p>` : ''

/** The line of something that folds open. `names`: its data attribute. `lead` goes before the title and
 * `tail` after it. What it opens comes next, in a `fold-body`. */
export const foldHtml = (
  names: string,
  open: boolean,
  lead: string,
  title: string,
  tail: string,
): string =>
  `<h3 class="fold-line"><button class="fold" type="button" ${names} aria-expanded="${open}">${ICON.chevronRight}${lead}<span class="fold-title" title="${esc(title)}">${richHtml(title)}</span>${tail}</button></h3>`

/** A status. Where there is no room only its icon shows, and its name is for screen readers. */
export const statusTag = (is: RequirementStatus, icon: string, name: string): string =>
  `<span class="status is-${is}">${icon}<span class="status-name">${name}</span></span>`

function requirementHtml(r: Requirement, views: readonly View[], open: boolean): string {
  const links = r.flows
    .map((id) => views.find((v) => v.id === id))
    .filter((v): v is View => !!v)
    .map(
      (v) =>
        `<button class="flow-link ${flowClass(v)}" type="button" data-flow="${esc(v.id)}"><span class="flow-dot"></span><span>${esc(v.name)}</span></button>`,
    )
    .join('')
  const { name, icon } = STATUS[r.status]
  const id = `<span class="req-id">${esc(r.id)}</span>`
  const status = statusTag(r.status, icon, name)
  const body = `${r.text ? `<p>${richHtml(r.text)}</p>` : ''}${r.note ? `<p class="req-note">${ICON.warn}<span>${richHtml(r.note)}</span></p>` : ''}${exampleHtml(r.example)}${links ? `<div class="flow-links">${links}</div>` : ''}`
  // With nothing to open it is a line and no button.
  if (!body)
    return `<li class="req"><h3 class="fold-line"><span class="fold is-plain">${id}<span class="fold-title">${richHtml(r.title)}</span>${status}</span></h3></li>`
  return `<li class="req">${foldHtml(`data-req="${esc(r.id)}"`, open, id, r.title, status)}<div class="fold-body"${open ? '' : ' hidden'}>${body}</div></li>`
}

/** `isOpen`: the requirements that are not folded. */
export function overviewHtml(
  review: Review,
  views: readonly View[],
  isOpen: (r: Requirement) => boolean,
  repo?: string,
): string {
  const from = repo
    ? `<p class="from-repo" title="${esc(review.root)}">${ICON.folder}<span>Repository <b>${esc(repo)}</b></span></p>`
    : ''
  const t = overviewTotals(review)
  const { built, requirements, source } = review.overview
  const stat = (value: string, label: string, cls = '') =>
    `<div class="stat"><dd class="${cls}">${value}</dd><dt>${label}</dt></div>`
  const flows = views.filter((v) => !v.leftOut).length
  const left = t.leftOut
    ? `<button class="left-out" type="button" data-flow="${esc(views.find((v) => v.leftOut)?.id)}">${ICON.warn}<span>${count(t.leftOut, 'changed line')} ${t.leftOut === 1 ? 'is' : 'are'} not in any flow</span>${ICON.chevronRight}</button>`
    : ''
  const counts = (Object.keys(STATUS) as RequirementStatus[])
    .map((s) => [s, requirements.filter((r) => r.status === s).length] as const)
    .filter(([, n]) => n)
    .map(
      ([s, n]) =>
        `<span class="status is-${s}">${STATUS[s].icon}<span>${n} ${STATUS[s].name.toLowerCase()}</span></span>`,
    )
    .join('')
  return `${from}<dl class="stats">${stat(number(t.files), t.files === 1 ? 'file' : 'files')}${stat(`+${number(t.added)}`, 'added', 'is-add')}${stat(`-${number(t.removed)}`, 'removed', 'is-del')}${stat(number(flows), flows === 1 ? 'flow' : 'flows')}${stat(`${t.covered}%`, 'in a flow')}</dl>${left}<section><h2>What was built</h2>${
    review.summary || !built.length
      ? `<p class="built-sum">${review.summary ? richHtml(review.summary) : 'The review gives no summary.'}</p>`
      : ''
  }${
    built.length
      ? `<ul class="built">${built.map((b) => `<li>${richHtml(b)}</li>`).join('')}</ul>`
      : ''
  }</section><section><h2>Requirements${source ? `<span class="source">from ${richHtml(source)}</span>` : ''}</h2>${
    requirements.length
      ? `<div class="req-counts">${counts}</div><ul class="folds reqs">${inOrder(requirements)
          .map((r) => requirementHtml(r, views, isOpen(r)))
          .join('')}</ul>`
      : '<p>The review lists no requirements for this change.</p>'
  }</section>`
}

/** How much of the whole review is reviewed, its steps and their ranges, in words and as it shows; null
 * while that is not known. */
export function progress(
  views: readonly View[],
  done?: Done,
  ranges?: readonly [done: number, all: number],
): { said: string; html: string } | null {
  const all = views.reduce((n, v) => n + (v.leftOut ? 0 : v.steps.length), 0)
  if (!done || !all) return null
  const read = [...done.values()].reduce((n, steps) => n + steps.size, 0)
  const counts = [{ of: `${read} of ${all}`, what: all === 1 ? 'step' : 'steps' }]
  if (ranges?.[1])
    counts.push({ of: `${ranges[0]} of ${ranges[1]}`, what: ranges[1] === 1 ? 'range' : 'ranges' })
  const shown = counts.map((c) => `<b>${c.of}</b> ${c.what}`).join(',</span> <span>')
  const bar = `<span class="bar-done" aria-hidden="true"><i style="width:${(read / all) * 100}%"></i></span>`
  return {
    said: `${counts.map((c) => `${c.of} ${c.what}`).join(', ')} reviewed`,
    html: `<div class="progress">${bar}<div><span>${shown} reviewed</span></div></div>`,
  }
}

/** The corner of the chart: how to open a step's code, or that it is opening. */
export const chartHintHtml = (opening = false): string =>
  opening
    ? '<span class="spinner"></span><span>Opening the code</span>'
    : '<span class="by-pointer">Double-click to see code</span><span class="by-key">Enter to see code</span>'

/** How much of a flow is reviewed, or how long it is while that is not known: in words, and as it shows. */
function doneIn(v: View, done?: Done): { said: string; html: string } {
  const all = v.steps.length
  const read = done?.get(v.id)?.size
  if (v.leftOut || read === undefined) {
    const n = count(all, v.leftOut ? 'file' : 'step')
    return { said: n, html: `<span>${n}</span>` }
  }
  const check = read && read === all ? ICON.checkCircle : ''
  return {
    said: `${read} of ${count(all, 'step')} reviewed`,
    html: `${check}<span>${read}/${all}</span>`,
  }
}

/** The selected flow, on the button that opens the menu of them all. */
export function flowPickHtml(views: readonly View[], v: View | undefined, done?: Done): string {
  if (!v) return ''
  const { said, html } = doneIn(v, done)
  const n = views.indexOf(v) + 1
  const keys = views.flatMap((x, i) => (x.leftOut || i > 8 ? [] : [i + 1])).join(' ')
  return `<button class="flow-picker" type="button" data-menu="flows" aria-haspopup="listbox" aria-expanded="false"${keys ? ` aria-keyshortcuts="${keys}"` : ''} aria-label="${esc(`${v.leftOut ? '' : `Flow ${n}: `}${v.name}, ${said}`)}" title="${esc(v.name)}">${numHtml(views, v)}<span class="flow-name">${esc(v.name)}</span><span class="flow-done">${html}</span>${ICON.chevron}</button>`
}

/** The menu of the flows: how much of the whole review is reviewed, then what each flow does and how much
 * of it is. */
export function flowMenu(
  views: readonly View[],
  current: string | null,
  pick: (id: string) => void,
  done?: Done,
  ranges?: readonly [done: number, all: number],
): MenuSpec {
  const item = (v: View): MenuItem => {
    const { said, html } = doneIn(v, done)
    return {
      value: v.id,
      label: v.name,
      icon: numHtml(views, v),
      ...(v.why ? { text: richHtml(v.why) } : {}),
      tail: `<span class="flow-done">${html}</span>`,
      describe: said,
    }
  }
  const top = progress(views, done, ranges)
  return {
    label: 'Flows of this review',
    ...(top ? { top: top.html, describe: top.said } : {}),
    current,
    pick,
    wide: true,
    groups: [false, true].map((leftOut) => ({
      items: views.filter((v) => v.leftOut === leftOut).map(item),
    })),
  }
}

/** The line over the picture of a flow: which one it is and, with the classes, whether the tests show
 * among them. `tests` is null where the flow has none, or while that is not known. */
export function pictureHtml(on: Picture, tests: boolean | null): string {
  const pick = (picture: Picture, name: string) =>
    `<button class="menu-seg-opt" type="button" data-picture="${picture}" aria-pressed="${picture === on}">${name}</button>`
  const none = tests === null
  const toggle = `<label class="toggle"${none ? ' title="No tests in this flow"' : ''}><input type="checkbox" data-tests${tests ? ' checked' : ''}${none ? ' disabled' : ''} /><span class="toggle-track" aria-hidden="true"></span><span class="toggle-name">Tests</span></label>`
  return `<span class="menu-seg" role="group" aria-label="Show this flow as">${pick('steps', 'Steps')}${pick('classes', 'Classes')}</span>${on === 'classes' ? toggle : ''}`
}

const CHANGE = { new: 'New', changed: 'Changed', same: 'Not changed' } as const

/** The kinds whose outline another kind has too: their steps carry an icon. */
const MARKED: ReadonlySet<Step['kind']> = new Set(['entry', 'output', 'config', 'test'])

/** The outline of a step, by its kind. */
function shape(step: Step, w: number): string {
  const h = NODE.height
  const box = (r: number) =>
    `<rect class="shape" x="1" y="1" width="${w - 2}" height="${h - 2}" rx="${r}"/>`
  switch (step.kind) {
    case 'decision':
      return `<path class="shape" d="M15 1H${w - 15}L${w - 1} ${h / 2}L${w - 15} ${h - 1}H15L1 ${h / 2}Z"/>`
    case 'entry':
    case 'output':
      return box(h / 2 - 1)
    case 'data':
      return `<path class="shape" d="M1 7a${w / 2 - 1} 6 0 0 1 ${w - 2} 0V${h - 7}a${w / 2 - 1} 6 0 0 1-${w - 2} 0Z"/><path class="shape-line" d="M1 7a${w / 2 - 1} 6 0 0 0 ${w - 2} 0"/>`
    default:
      return box(8)
  }
}

/** The flow as a chart: the edges in one drawing, and a button for each step over it. One step takes
 * Tab, and the arrow keys go through the rest. The steps are as wide as `room` allows. `at`: where the
 * chart sits in its box, for a page with no script to put it there. */
export function chartHtml(
  v: View,
  selected: string | null,
  room?: number,
  done?: ReadonlySet<string>,
  at?: Place,
): string {
  const c = room === undefined ? layout(v) : layoutIn(v, room)
  const width = c.node
  const lines = c.lines
    .map(
      (l) =>
        `<path class="edge${l.from === selected || l.to === selected ? ' is-hot' : ''}" data-from="${esc(l.from)}" data-to="${esc(l.to)}" d="${l.path}" marker-end="url(#arrow)"/>`,
    )
    .join('')
  const labels = c.lines
    .filter((l) => l.label)
    .map(
      (l) =>
        `<span class="edge-label${l.side ? ' is-side' : ''}" title="${esc(l.label)}" style="left:${l.at.x}px;top:${l.at.y}px${l.side ? `;width:${l.side.width}px` : l.max ? `;max-width:${l.max}px` : ''}">${esc(l.label)}</span>`,
    )
    .join('')
  const name = new Map(v.steps.map((s) => [s.id, s.label]))
  const nodes = v.steps
    .map((s, i) => {
      const p = c.at.get(s.id)!
      const next = v.edges
        .filter((e) => e[0] === s.id && name.has(e[1]))
        .map((e) => (e[2] ? `${e[2]}: ${name.get(e[1])}` : name.get(e[1])))
      const said = [
        `Step ${i + 1} of ${v.steps.length}: ${s.label}`,
        KIND[s.kind].name,
        CHANGE[s.change],
        ...(isOutdated(s) ? ['Outdated'] : []),
        ...(next.length ? [`leads to ${next.join(', ')}`] : []),
      ].join('. ')
      const on = s.id === selected
      const read = !!done?.has(s.id)
      return `<button class="node is-${s.change} kind-${s.kind}${read ? ' is-done' : ''}" type="button" data-step="${esc(s.id)}" data-said="${esc(said)}" aria-pressed="${on}" tabindex="${on || (!selected && !i) ? 0 : -1}" aria-label="${esc(read ? `${said}. Reviewed` : said)}" title="${esc(s.label)}" style="left:${p.x}px;top:${p.y}px;width:${width}px"><svg class="node-shape" viewBox="0 0 ${width} ${NODE.height}" aria-hidden="true">${shape(s, width)}</svg><span class="node-num">${v.leftOut ? ICON.warn : i + 1}</span><span class="node-label">${esc(s.label)}</span><span class="node-kind">${MARKED.has(s.kind) ? KIND[s.kind].icon : ''}</span>${isOutdated(s) ? '<span class="node-new is-outdated">Outdated</span>' : s.change === 'new' ? '<span class="node-new">New</span>' : ''}<span class="node-done">${ICON.check}</span></button>`
    })
    .join('')
  return `<div class="chart-in ${flowClass(v)}" role="group" aria-label="${esc(`Steps of ${v.name}`)}" style="width:${c.width}px;height:${c.height}px${at ? `;transform:translate(${at.x}px, ${at.y}px) scale(${at.scale})` : ''}"><svg class="edges" width="${c.width}" height="${c.height}" aria-hidden="true"><defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 8 4 0 8Z" fill="context-stroke"/></marker></defs>${lines}</svg>${labels}${nodes}</div>`
}

/** The code a step points at: its ranges with their checks, once they are known, and the references that
 * have none. Those in `current`, the file in the tab, are marked. */
export function codeHtml(
  step: Step,
  files: readonly FileEntry[],
  current: string | null = null,
  ranges: readonly StepRange[] = [],
): string {
  const lineHtml = (
    at: { file: string; side: Step['refs'][number]['side']; lines: readonly [number, number] },
    lines: string,
    names: [go: string, open: string],
    check = '',
  ) => {
    const gone = files.find((f) => f.path === at.file)?.status === 'deleted'
    const before = at.side === 'old' ? ' before' : ''
    const open = gone
      ? '<span class="ref-note">Deleted, no file to open</span>'
      : `<button class="icon-btn sm" type="button" ${names[1]} aria-label="${esc(`Open ${at.file} at line ${at.lines[0]}${before} in Orca`)}" title="Open in Orca">${ICON.openFile}</button>`
    return `<li class="ref">${check}<button class="ref-code" type="button" ${names[0]} data-path="${esc(at.file)}" aria-current="${at.file === current}" title="${esc(at.file)}"><span class="ref-file">${esc(baseName(at.file))}</span><span class="ref-lines">${lines}</span></button>${open}</li>`
  }
  const checked = ranges
    .map((r, n) =>
      lineHtml(
        r,
        rangeLines(r),
        [`data-range="${n}"`, `data-open-range="${n}"`],
        checkHtml(r.reviewed ? 'yes' : 'no', rangeName(r), `data-check="${n}"`, { stop: true }),
      ),
    )
    .join('')
  const refs = step.refs
    .map((r, n) => {
      if (!r.diff && ranges.some((x) => x.file === r.file)) return ''
      const lines = rangeLines(r)
      if (r.diff)
        return `<li class="ref"><span class="ref-code is-outdated" title="${esc(r.file)}"><span class="ref-file">${esc(baseName(r.file))}</span><span class="ref-lines">was ${lines}</span></span>${outdatedTag('These lines changed since the review')}</li>`
      return lineHtml(r, lines, [`data-ref="${n}"`, `data-open-ref="${n}"`])
    })
    .join('')
  const head = `<h4 class="ranges-head">Ranges <span>${doneOf(ranges)}/${ranges.length} reviewed</span></h4>`
  return `${checked ? `${head}<ul class="ranges" aria-label="Ranges of this step">${checked}</ul>` : ''}${refs ? `<ul class="refs" aria-label="Code of this step">${refs}</ul>` : ''}`
}

/** The selected step: what it does, what to check, and the code it points at. */
export function stepHtml(
  v: View,
  step: Step,
  files: readonly FileEntry[],
  current: string | null = null,
  mark?: Marking,
  ranges?: readonly StepRange[],
): string {
  const i = v.steps.indexOf(step)
  const code = codeHtml(step, files, current, ranges)
  const at = `${v.leftOut ? 'File' : 'Step'} ${i + 1} of ${v.steps.length}`
  const kind = v.leftOut
    ? `<span class="step-kind">${ICON.warn}<span>Not in any flow</span></span>`
    : `<span class="step-kind">${KIND[step.kind].icon}<span>${KIND[step.kind].name}</span></span><span class="tag is-${step.change}">${CHANGE[step.change]}</span>${isOutdated(step) ? outdatedTag(STEP_OUTDATED) : ''}`
  return `<div class="step-body"><div class="step-text"><h3 class="step-title">${esc(step.label)}</h3>${step.note ? `<p>${richHtml(step.note)}</p>` : ''}</div>${exampleHtml(step.example)}${step.check ? `<p class="check"><span class="check-label">Check</span>${richHtml(step.check)}</p>` : ''}<div class="step-foot">${kind}${code ? '' : '<span class="muted">This step points at no code.</span>'}</div><div class="step-code" id="step-code">${code}</div></div><div class="step-bar"><span>${at}</span>${moveHtml('prev', v)}${moveHtml('next', v)}${v.leftOut ? '' : `<div class="step-mark" id="step-mark">${mark ? markHtml(mark, ranges) : ''}</div>`}</div>`
}

const LETTER: Record<FileEntry['status'], [letter: string, name: string]> = {
  added: ['A', 'Added'],
  deleted: ['D', 'Deleted'],
  modified: ['M', 'Modified'],
  renamed: ['R', 'Renamed'],
  unchanged: ['', 'Not changed'],
}

export type TreeMarks = {
  view: View | undefined
  /** How many steps of the flow each file is in. */
  steps: ReadonlyMap<string, number>
  /** The files of the selected step. */
  chosen: ReadonlySet<string>
  current: string | null
  /** The row that takes Tab: a file's or a folder's path. */
  tab: string | null
  /** What is reviewed of each file. */
  marks: ReadonlyMap<string, FileMark>
}

/** The check of a file, and what it says; both empty for a file with no range. */
export const fileCheck = (path: string, m?: FileMark): { said: string; html: string } =>
  m
    ? {
        said: fileMarkText(m),
        html: checkHtml(
          checkedOf(m.done, m.ranges.length),
          `${baseName(path)}: ${fileMarkText(m)}`,
          `data-check="${esc(path)}"`,
        ),
      }
    : { said: '', html: '' }

export function treeHtml(rows: readonly TreeRow[], m: TreeMarks): string {
  if (!rows.length) return '<p class="muted tree-none">No files in this flow.</p>'
  return rows
    .map((r) => {
      const path = r.kind === 'folder' ? r.folder.path : r.file.path
      const pad = `style="--depth:${r.depth}"`
      const tab = `tabindex="${path === m.tab ? 0 : -1}"`
      if (r.kind === 'folder')
        return `<div class="tr is-folder${m.view && !r.holds ? ' is-off' : ''}" role="treeitem" aria-level="${r.depth + 1}" aria-expanded="${r.open}" data-folder="${esc(path)}" ${tab} ${pad} title="${esc(path)}">${r.open ? ICON.chevron : ICON.chevronRight}<span class="tr-name">${esc(r.folder.name)}</span></div>`
      const f = r.file
      const n = m.steps.get(path)
      const [letter, name] = LETTER[f.status]
      const counts = [
        f.added ? `+${number(f.added)}` : '',
        f.removed ? `-${number(f.removed)}` : '',
      ]
        .filter(Boolean)
        .join(' ')
      const said = [baseName(path), name, counts, n ? `in ${count(n, 'step')} of this flow` : '']
        .filter(Boolean)
        .join(', ')
      const check = fileCheck(path, m.marks.get(path))
      return `<div class="tr${m.view && !n ? ' is-off' : ''}${m.chosen.has(path) ? ' is-chosen' : ''}" role="treeitem" aria-level="${r.depth + 1}" aria-selected="${path === m.current}" aria-label="${esc([said, check.said].filter(Boolean).join(', '))}" data-said="${esc(said)}" data-file="${esc(path)}" ${tab} ${pad} title="${esc(`${path}  ${counts}`.trim())}"><span class="tr-name">${esc(baseName(path))}</span>${n ? `<span class="tr-steps">${n}</span>` : `<span class="tr-count">${counts}</span>`}<span class="tr-status is-${f.status}">${letter}</span><span class="tr-check">${check.html}</span></div>`
    })
    .join('')
}

/** The header over the diff. `outdated`: how many comments of the file have no place in it. `mark`: what
 * is reviewed of it. */
export function fileHeadHtml(file: FileEntry, outdated = 0, mark?: FileMark): string {
  const cut = file.path.lastIndexOf('/') + 1
  const notes = fileNotes(file)
  return `<h2 class="file-name" title="${esc(file.path)}">${cut ? `<span class="file-folder">${esc(file.path.slice(0, cut))}</span>` : ''}<span class="file-base">${esc(file.path.slice(cut))}</span></h2><span class="file-counts"><span class="is-add">+${number(file.added)}</span> <span class="is-del">-${number(file.removed)}</span></span>${notes.length ? `<span class="file-notes" title="${esc(notes.join(', '))}">${esc(notes.join(', '))}</span>` : ''}${outdated ? `<button class="btn outline file-outdated" type="button" data-action="outdated" aria-haspopup="dialog" title="Comments whose code changed since they were made">${ICON.chat}<span>${count(outdated, 'outdated', 'outdated')}</span></button>` : ''}${mark ? fileMarkHtml(mark) : ''}`
}
function fileMarkHtml(m: FileMark): string {
  const all = m.ranges.length
  const is = checkedOf(m.done, all)
  const [icon, aria] = CHECK[is]
  const title = `${fileMarkText(m)}. ${is === 'yes' ? 'Take the marks back' : 'Mark them all'}`
  return `<button class="btn outline mark file-mark" type="button" role="checkbox" aria-checked="${aria}" data-action="mark-file" aria-label="${esc(fileMarkText(m))}" title="${esc(title)}">${icon}<span>${m.done}/${all}<span class="mark-name"> ${all === 1 ? 'range' : 'ranges'}</span></span></button>`
}

const bars = (widths: number[]) =>
  widths.map((w) => `<span class="sk sk-line" style="width:${w}%"></span>`).join('')

/** Lines standing in for a file while it loads. */
export const codeSkeletonHtml = (): string =>
  `<div class="code-wait" aria-busy="true" aria-label="Loading the file">${bars([62, 38, 74, 51, 80, 44, 58, 30, 69, 47])}</div>`

/** The tab while the first review loads. */
export const tabSkeletonHtml = (): string =>
  `<div class="tab-wait" aria-busy="true" aria-label="Loading the review"><div class="wait-files">${bars([70, 52, 60, 44, 66])}</div>${codeSkeletonHtml()}</div>`

/** The sidebar while the first review loads. */
export const panelSkeletonHtml = (): string =>
  `<div class="wait-panel" aria-busy="true" aria-label="Loading the review"><span class="sk wait-block"></span>${bars([80, 64, 72])}<span class="sk wait-block"></span><span class="sk wait-block"></span></div>`
