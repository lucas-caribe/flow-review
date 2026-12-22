// The review panel in Orca's right sidebar: the overview and the flows of the focused workspace's
// review. The code is in the review tab (ui/review.ts), which ui/follow.ts keeps on the same step.
import type { HereResult, OpenFileInput, RevealInput } from '../src/protocol'
import { createFollower, type Cause, type Follower, type Where } from './follow'
import { baseName, openLines, refRanges } from './model'
import { $, ask, attr, fillIcons, follow, keepingFocus, say, sayStep, walkKey } from './page'
import * as panes from './panes'
import { messageOf, STALE, type State } from './session'
import { errorHtml, esc, noReviewsHtml } from './view'

fillIcons()

let here: Follower | null = null

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Shows `text` as an error over the panel; empty removes it. `again` reads the reviews again. */
function fail(text: string, again = false): void {
  $('error-slot').innerHTML = text ? errorHtml(text, again ? 'retry' : 'dismiss') : ''
}

/* The panel. */

function drawFlows(): void {
  const v = here?.view
  const { flow = null, step = null } = here?.where ?? {}
  $('panel').className = `panel ${panes.flowClass(v)}`
  $('flow-list').innerHTML = panes.flowListHtml(here?.views ?? [], flow)
  $('flow-list').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  $('flow-head').innerHTML = v ? panes.flowHeadHtml(v) : ''
  $('chart').innerHTML = v ? panes.chartHtml(v, step, room()) : ''
  drawStep()
}
function drawStep(): void {
  const v = here?.view
  const s = here?.step
  $('step').innerHTML = v && s ? panes.stepHtml(v, s, here!.review!.files, here!.where.file) : ''
  $('step').scrollTop = 0
}

/** The width a chart can take without a scrollbar. */
function room(): number {
  const box = $('chart')
  const { paddingLeft, paddingRight } = getComputedStyle(box)
  return box.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
}
/** Moves the chart's marks to the selected step, without drawing it again. */
function markChart(): void {
  const step = here?.where.step
  for (const el of $('chart').querySelectorAll<HTMLElement>('.node')) {
    const on = el.dataset.step === step
    el.setAttribute('aria-pressed', String(on))
    el.tabIndex = on ? 0 : -1
  }
  for (const el of $('chart').querySelectorAll<SVGElement>('.edge'))
    el.classList.toggle('is-hot', el.dataset.from === step || el.dataset.to === step)
}
/** Scrolls the chart, and only it, to the selected step. */
function revealStep(): void {
  const box = $('chart')
  const node = box.querySelector<HTMLElement>('.node[aria-pressed="true"]')
  if (!node || !box.clientHeight) return
  const b = box.getBoundingClientRect()
  const n = node.getBoundingClientRect()
  box.scrollTo({
    top: box.scrollTop + n.top - b.top - (box.clientHeight - n.height) / 2,
    left: box.scrollLeft + n.left - b.left - (box.clientWidth - n.width) / 2,
    behavior: calm() ? 'instant' : 'smooth',
  })
}

const tabs = ['overview', 'flows'] as const
function showTab(tab: (typeof tabs)[number]): void {
  const was = $('flows').hidden
  for (const name of tabs) {
    const on = name === tab
    $(`tab-${name}`).setAttribute('aria-selected', String(on))
    $(`tab-${name}`).tabIndex = on ? 0 : -1
    $(name).hidden = !on
  }
  if (tab !== 'flows') return
  // A chart drawn while its tab was hidden had no width to fit.
  if (was) keepingFocus(drawFlows)
  revealStep()
}

/* The review as it comes in, and the place in it. */

function draw(state: State, fresh: boolean): void {
  const { review } = state
  $('panel').hidden = !review
  $('app').classList.toggle('has-review', !!review)
  const open = $('open-tab')
  open.className = review ? 'btn outline' : 'btn primary'
  open.lastElementChild!.textContent = review ? 'Open tab' : 'Open review tab'
  open.setAttribute('aria-label', 'Open review tab')
  const title = review?.title ?? 'Flow Review'
  $('head').innerHTML =
    `<h1 class="head-title" title="${esc(title)}"><span class="picker-label">${esc(title)}</span></h1>`
  if (state.error) fail(state.error, true)
  else if ($('error-slot').querySelector('[data-action="retry"]')) fail('')
  if (!review) {
    $('reviews').innerHTML =
      state.phase === 'loading'
        ? panes.panelSkeletonHtml()
        : state.phase === 'empty'
          ? noReviewsHtml()
          : ''
    return
  }
  $('reviews').innerHTML = ''
  if (!fresh) return
  $('flow-total').textContent = String(review.flows.length)
  keepingFocus(() => {
    $('overview').innerHTML = panes.overviewHtml(review, here!.views)
    drawFlows()
  })
  if (here!.picked) showTab('flows')
}

function move(was: Where, cause: Cause): void {
  const { flow, step, file } = here!.where
  if (flow !== was.flow) keepingFocus(drawFlows)
  else if (step !== was.step) {
    keepingFocus(drawStep)
    markChart()
  } else if (file !== was.file)
    for (const el of $('step').querySelectorAll<HTMLElement>('[data-path]'))
      el.setAttribute('aria-current', String(el.dataset.path === file))
  if (cause === 'here' && (flow !== was.flow || step !== was.step)) sayStep(here!)
  if (here!.picked && ($('flows').hidden || flow !== was.flow || step !== was.step))
    showTab('flows')
}

/* What the reader does. */

let revealing = false
/** Opens the tab on what was picked, unless it is in view. */
async function reveal(): Promise<void> {
  if (revealing || !here) return
  revealing = true
  const input: RevealInput = { root: here.root }
  try {
    await ask('review.reveal', input)
  } catch (e) {
    fail(messageOf(e))
  }
  revealing = false
}
function selectStep(id: string): void {
  here?.selectStep(id)
  void reveal()
}
function moveStep(by: 1 | -1): void {
  here?.moveStep(by)
  void reveal()
}

let asking = false
async function openRef(n: number): Promise<void> {
  const review = here?.review
  const ref = here?.step?.refs[n]
  const file = review?.files.find((f) => f.path === ref?.file)
  if (!review || !ref || !file || asking) return
  asking = true
  fail('')
  try {
    let line = ref.lines[0]
    if (ref.side === 'old') {
      const rows = await here!.rows(file)
      line = openLines(rows)[refRanges(rows, ref)[0]?.[0] ?? 0]
    }
    say(`Opening ${baseName(ref.file)} at line ${line} in Orca`)
    const input: OpenFileInput = { id: review.id, path: ref.file, line }
    await ask('review.openFile', input)
  } catch (e) {
    if (messageOf(e) !== STALE) fail(messageOf(e))
  }
  asking = false
}

const button = $<HTMLButtonElement>('open-tab')
button.addEventListener('click', async () => {
  fail('')
  button.disabled = true
  try {
    await ask('review.openTab', here ? { root: here.root } : undefined)
  } catch (e) {
    fail(messageOf(e))
  }
  button.disabled = false
})
$('error-slot').addEventListener('click', (e) => {
  const action = attr(e, 'action')
  if (action) fail('')
  if (action !== 'retry') return
  void find()
  void here?.load()
})
$('chart').addEventListener('click', (e) => {
  const id = attr(e, 'step')
  if (id) selectStep(id)
})
$('chart').addEventListener('keydown', (e) => {
  const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
  if (!by || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  moveStep(by as 1 | -1)
  $('chart')
    .querySelector<HTMLElement>('.node[aria-pressed="true"]')
    ?.focus({ preventScroll: true })
})
for (const id of ['flow-list', 'overview'])
  $(id).addEventListener('click', (e) => {
    const flow = attr(e, 'flow')
    if (flow) here?.selectFlow(flow)
  })
$('step').addEventListener('click', (e) => {
  const way = attr(e, 'move')
  if (way) return moveStep(way === 'next' ? 1 : -1)
  const open = attr(e, 'open-ref')
  if (open) return void openRef(Number(open))
  const ref = attr(e, 'ref')
  if (!ref) return
  here?.goToRef(Number(ref))
  void reveal()
})

for (const name of tabs) $(`tab-${name}`).addEventListener('click', () => showTab(name))
$('tab-overview').parentElement!.addEventListener('keydown', (e) => {
  const at = tabs.findIndex((t) => $(`tab-${t}`).getAttribute('aria-selected') === 'true')
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  const name = tabs[(to + tabs.length) % tabs.length]
  showTab(name)
  $(`tab-${name}`).focus()
})
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !here?.review) return
  if (!walkKey(e, here)) return
  e.preventDefault()
  if (!/^[1-9]$/.test(e.key)) void reveal()
})

let width = 0
new ResizeObserver(() => {
  const v = here?.view
  if (!v || !room() || room() === width) return
  width = room()
  keepingFocus(() => ($('chart').innerHTML = panes.chartHtml(v, here!.where.step, width)))
}).observe($('chart'))

/* The focused workspace. */

let turn = 0
/** Follows the workspace that has the focus now. */
async function find(): Promise<void> {
  const mine = ++turn
  let got: HereResult
  try {
    got = (await ask('review.here')) as HereResult
  } catch (e) {
    if (mine === turn) fail(messageOf(e), true)
    return
  }
  const { root, refused = '' } = got
  if (mine !== turn || (root && root === here?.root)) return
  here = null
  fail(refused)
  showTab('overview')
  if (!root) {
    draw({ phase: 'error', list: [], review: null, error: null }, true)
    return
  }
  const next = createFollower(ask, 'sidebar', root, {
    draw: (state, fresh) => here === next && draw(state, fresh),
    move: (was, cause) => here === next && move(was, cause),
  })
  here = next
  draw(next.state, true)
  void next.poll()
}
follow('sidebar', () => here)
orca.on('workspace.changed', () => void find())
void find()
