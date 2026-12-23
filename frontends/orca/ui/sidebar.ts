// The review panel in Orca's right sidebar: the overview, the flows and the manual tests of the
// focused workspace's review. The code is in the review tab (frontends/orca/ui/review.ts), which frontends/orca/ui/follow.ts keeps
// on the same step.
import type {
  AgentsState,
  ArchiveInput,
  HereResult,
  OpenFileInput,
  RevealInput,
  SidebarView,
  ViewInput,
} from '../src/protocol'
import * as agents from './agents'
import {
  archivedHtml,
  createRemover,
  deletingHtml,
  neighbor,
  reviewMenu,
  undoHtml,
  type Act,
} from './archive'
import { archiveHtml, backTo, createBoard, headOf, listHtml, noneHtml, viewOf } from './board'
import { reconcile, setHtml, setValue, type Card } from './cards'
import { doneSteps, marking, testsDone } from './comments'
import { feedbackByRoot } from './feedback'
import { createFollower, type Cause, type Follower, type Where } from './follow'
import { createMenus, type MenuSpec } from './menu'
import { backdropCloses, modalKey, trapTab } from './modal'
import { baseName, openLines, refRanges } from './model'
import {
  $,
  ask,
  attr,
  fillIcons,
  follow,
  hidden,
  inField,
  keepingFocus,
  say,
  sayStep,
  toggleMark,
  walkKey,
} from './page'
import * as panes from './panes'
import { canRequest, createRequester, requestParts } from './newreview'
import { messageOf, rowOf, STALE, type State } from './session'
import { goneTestHtml, noTestsHtml, statusHtml, testHtml } from './sheets'
import { footHtml, needsReading, pickerMenu, receiptFootHtml, receiptHtml } from './target'
import { errorHtml, esc } from './view'

fillIcons()

let here: Follower | null = null
/** Whether the workspace shows its list, its archive or a review. */
let view: SidebarView = 'list'
/** By workspace root, for as long as the page lives. */
const kept = new Map<string, { follower: Follower; view: SidebarView }>()
/** The review is what the panel shows. */
const reading = () => view === 'review' && !!here?.review

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Shows `text` as an error over the panel; empty removes it. `again` reads the reviews again. */
function fail(text: string, again = false): void {
  $('error-slot').innerHTML = text ? errorHtml(text, again ? 'retry' : 'dismiss') : ''
}

/* The panel. */

const done = () =>
  here?.review && here.feedback.data
    ? doneSteps(here.feedback.data, here.review, here.views)
    : undefined
const markOf = () => {
  const { view, step, review } = here ?? {}
  const data = here?.feedback.data
  return data && review && view && step ? marking(data, review, view.id, step.id) : undefined
}

function drawFlows(): void {
  const v = here?.view
  const { flow = null, step = null } = here?.where ?? {}
  $('panel').className = `panel ${panes.flowClass(v)}`
  $('flow-list').innerHTML = panes.flowListHtml(here?.views ?? [], flow, done())
  $('flow-list').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  $('flow-head').innerHTML = v ? panes.flowHeadHtml(v) : ''
  $('chart').innerHTML = v ? panes.chartHtml(v, step, room(), done()?.get(v.id)) : ''
  drawStep()
}
function drawStep(): void {
  const v = here?.view
  const s = here?.step
  $('step').innerHTML =
    v && s ? panes.stepHtml(v, s, here!.review!.files, here!.where.file, markOf()) : ''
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

/* The manual tests. */

const testBox = $('test-list')
const cardOf = (el: Element) => el.closest<HTMLElement>('[data-card]')?.dataset.card ?? ''

function drawTests(): void {
  const review = here?.review
  const feedback = here?.feedback
  const data = feedback?.data
  $('test-total').textContent = review ? panes.testCount(testsDone(data ?? null, review)) : ''
  if (!review || !feedback || !data) return void reconcile(testBox, [])
  const noteOf = (id: string, el: HTMLElement) => {
    const entry = data.tests[id]
    const field = feedback.field({ kind: 'note', test: id })
    const box = el.querySelector<HTMLElement>('.test-note')!
    const input = box.querySelector('textarea')!
    // A text being written stays in view, whatever the result became.
    box.hidden =
      entry?.result !== 'fail' &&
      !(entry && !review.tests.some((t) => t.id === id) && entry.note) &&
      document.activeElement !== input &&
      (field.status === '' || field.status === 'saved')
    setValue(input, field.value)
    setHtml(box.querySelector('.save-state')!, statusHtml(field))
  }
  const cards: Card[] = review.tests.map((t, i) => ({
    key: `t:${t.id}`,
    html: testHtml(t, i + 1, review.overview.requirements, here!.views),
    patch: (el) => {
      const entry = data.tests[t.id]
      for (const result of ['pass', 'fail'])
        el.querySelector(`[data-act="${result}"]`)!.setAttribute(
          'aria-pressed',
          String(entry?.result === result),
        )
      el.querySelector<HTMLElement>('.earlier')!.hidden = !(
        entry?.result && entry.diff !== review.diff
      )
      noteOf(t.id, el)
    },
  }))
  for (const [id, entry] of Object.entries(data.tests))
    if (!review.tests.some((t) => t.id === id))
      cards.push({ key: `g:${id}`, html: goneTestHtml(id, entry), patch: (el) => noteOf(id, el) })
  // An update can make the box of the note being written anew: the caret goes back where it was.
  const was = document.activeElement
  const typing = was instanceof HTMLTextAreaElement && testBox.contains(was) ? was : null
  const caret = typing ? [typing.selectionStart, typing.selectionEnd] : []
  reconcile(testBox, cards.length ? cards : [{ key: 'none', html: noTestsHtml() }])
  if (!typing || typing.isConnected) return
  const next = testBox.querySelector<HTMLTextAreaElement>(
    `[data-note="${CSS.escape(typing.dataset.note!)}"]`,
  )
  next?.focus({ preventScroll: true })
  next?.setSelectionRange(caret[0], caret[1])
}

/* The tabs. */

let tab: panes.SideTab = 'overview'
/** How far the tests are scrolled, while another tab is in front. */
let testsTop = 0
function showTab(next: panes.SideTab): void {
  const flowsWere = $('flows').hidden
  const was = tab
  if (was === 'tests' && next !== 'tests') {
    testsTop = $('tests').scrollTop
    void here?.feedback.flush()
  }
  tab = next
  for (const name of panes.SIDE_TABS) {
    const on = name === tab
    $(`tab-${name}`).setAttribute('aria-selected', String(on))
    $(`tab-${name}`).tabIndex = on ? 0 : -1
    $(name).hidden = !on
  }
  if (tab === 'tests' && was !== 'tests') $('tests').scrollTop = testsTop
  if (tab !== 'flows') return
  // A chart drawn while its tab was hidden had no width to fit.
  if (flowsWere) keepingFocus(drawFlows)
  revealStep()
}

/** Shows what the reviewer added as it is now, without drawing the panel again. */
function noted(): void {
  if (!here?.review) return
  const { failure, error } = here.feedback
  setHtml(
    $('failure'),
    failure ? errorHtml(failure, 'dismiss') : error ? errorHtml(error, 'retry') : '',
  )
  drawTests()
  const read = done()
  keepingFocus(() => {
    const list = $('flow-list')
    const top = list.scrollTop
    list.innerHTML = panes.flowListHtml(here!.views, here!.where.flow, read)
    list.scrollTop = top
    const slot = document.getElementById('step-mark')
    const mark = markOf()
    if (slot) setHtml(slot, mark ? panes.markHtml(mark) : '')
  })
  const marked = read?.get(here.where.flow ?? '')
  for (const el of $('chart').querySelectorAll<HTMLElement>('.node')) {
    const on = !!marked?.has(el.dataset.step!)
    el.classList.toggle('is-done', on)
    el.setAttribute('aria-label', `${el.dataset.said}${on ? '. Reviewed' : ''}`)
  }
}

/* The review as it comes in, and the place in it. */

const board = createBoard(
  ask,
  () => (here && view === 'list' ? { root: here.root, state: here.state } : null),
  drawList,
)

function drawList(): void {
  if (!here || reading()) return
  const { state } = here
  const some = state.list.length || state.requests.length
  const none = some || state.phase === 'error' ? '' : noneHtml(state.archived.length)
  keepingFocus(() =>
    setHtml(
      $('reviews'),
      state.phase === 'loading'
        ? panes.panelSkeletonHtml()
        : view === 'archive'
          ? archiveHtml(state)
          : `${none}${listHtml(state, board.board, board.changed)}`,
    ),
  )
}

/** The review archived last, for as long as the list shows its notice. */
let undo: { id: string; title: string } | null = null
function drawUndo(): void {
  if (undo && !here?.state.archived.some((r) => r.id === undo!.id)) undo = null
  setHtml($('undo'), undo && view === 'list' ? undoHtml(undo.title) : '')
}

/** The header: the way back with a title, or the plugin's name with what starts a review. */
function drawHead(state: State): void {
  const head = headOf(state, view)
  $('app').classList.toggle('has-review', head.review)
  $('back').hidden = !head.back
  $('back-dot').hidden = !head.dot
  $('back').setAttribute('aria-label', head.backName)
  $('back').title = head.backName
  $('head-title').title = head.title
  setHtml($('head-title'), `<span class="picker-label">${esc(head.title)}</span>`)
  $('open-tab').className = head.review ? 'btn outline' : 'icon-btn'
  $('open-name').hidden = !head.review
  $('review-more').hidden = !head.review
  $('new-review').hidden = !head.newButton
  const kept = head.review && state.archived.some((r) => r.id === state.review!.id)
  setHtml($('archived'), kept ? archivedHtml() : '')
}

let drawnId = ''
/** The review whose panel is drawn. */
let drawn: State['review'] = null
function draw(state: State, fresh: boolean): void {
  view = viewOf(view, state)
  const review = reading() ? state.review : null
  $('panel').hidden = !review
  drawHead(state)
  drawUndo()
  menus.sync()
  const asked = remover.state
  const read = state.phase !== 'loading' && state.phase !== 'error'
  if (asked && read && here?.root === asked.root && !rowOf(state, asked.id)) closeDelete()
  if (state.error) fail(state.error, true)
  else if ($('error-slot').querySelector('[data-action="retry"]')) fail('')
  if (!review) {
    drawList()
    void board.look()
    return
  }
  fresh ||= review !== drawn
  drawn = review
  setHtml($('reviews'), '')
  drawTests()
  if (!fresh) return
  if (review.id !== drawnId) {
    drawnId = review.id
    testsTop = $('tests').scrollTop = 0
  }
  $('flow-total').textContent = String(review.flows.length)
  keepingFocus(() => {
    const repo = rowOf(state, review.id)?.repo
    $('overview').innerHTML = panes.overviewHtml(review, here!.views, repo)
    drawFlows()
  })
  if (here!.picked) showTab(panes.tabAfterPick(tab))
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
    showTab(panes.tabAfterPick(tab))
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
  if (!review || !ref || ref.diff || !file || asking) return
  asking = true
  fail('')
  try {
    let line = ref.lines[0]
    if (ref.side === 'old') {
      const rows = await here!.rows(file)
      line = openLines(rows)[refRanges(rows, ref)[0]?.[0] ?? 0]
    }
    say(`Opening ${baseName(ref.file)} at line ${line} in Orca`)
    const input: OpenFileInput = { root: here!.root, id: review.id, path: ref.file, line }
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
$('failure').addEventListener('click', (e) => {
  const action = attr(e, 'action')
  if (action === 'dismiss') here?.feedback.dismiss()
  else if (action === 'retry') void here?.feedback.reload()
})

$('tests').addEventListener('input', (e) => {
  const input = e.target as HTMLTextAreaElement
  const test = input.dataset.note
  if (test && here?.review)
    here.feedback.type({ kind: 'note', test }, input.value, here.review.diff)
})
$('tests').addEventListener('focusout', (e) => {
  const test = (e.target as HTMLElement).dataset.note
  if (test) void here?.feedback.flush({ kind: 'note', test })
})
testBox.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-act]')
  const review = here?.review
  if (!button || !here || !review) return
  const act = button.dataset.act!
  const id = cardOf(button).slice(2)
  const { feedback } = here
  if (act === 'flow') {
    here.selectFlow(button.dataset.flow!)
    showTab('flows')
    $('tab-flows').focus()
  } else if (act === 'retry-save') void feedback.flush({ kind: 'note', test: id })
  else if (act === 'remove') void feedback.removeTest(id)
  else if (act === 'pass' || act === 'fail') {
    void feedback.flush({ kind: 'note', test: id })
    const next = feedback.data?.tests[id]?.result === act ? null : act
    void feedback.result(id, review.diff, next)
  }
})
for (const event of ['visibilitychange', 'pagehide', 'resize'])
  (event === 'visibilitychange' ? document : window).addEventListener(event, () => {
    if (document.hidden || !innerWidth || event === 'pagehide') void here?.feedback.flush()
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
  if (attr(e, 'action') === 'mark' && here) return toggleMark(here)
  const way = attr(e, 'move')
  if (way) return moveStep(way === 'next' ? 1 : -1)
  const open = attr(e, 'open-ref')
  if (open) return void openRef(Number(open))
  const ref = attr(e, 'ref')
  if (!ref) return
  here?.goToRef(Number(ref))
  void reveal()
})

for (const name of panes.SIDE_TABS) $(`tab-${name}`).addEventListener('click', () => showTab(name))
$('tab-overview').parentElement!.addEventListener('keydown', (e) => {
  const at = panes.SIDE_TABS.indexOf(tab)
  const n = panes.SIDE_TABS.length
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: n - 1 }[e.key]
  if (to === undefined) return
  e.preventDefault()
  const name = panes.SIDE_TABS[(to + n) % n]
  showTab(name)
  $(`tab-${name}`).focus()
})
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !here || !reading()) return
  if (inField(e.target)) return
  if (e.key === 'r' && tab === 'flows') return toggleMark(here)
  // From the tests the selected step is out of sight: only the digits, which pick a flow, act.
  if (tab === 'tests' && !/^[1-9]$/.test(e.key)) return
  if (!walkKey(e, here)) return
  e.preventDefault()
  if (!/^[1-9]$/.test(e.key)) void reveal()
})

let width = 0
new ResizeObserver(() => {
  const v = here?.view
  if (!v || !room() || room() === width) return
  width = room()
  keepingFocus(
    () => ($('chart').innerHTML = panes.chartHtml(v, here!.where.step, width, done()?.get(v.id))),
  )
}).observe($('chart'))

/* The skill that lets agents write reviews. */

/** Under a dialog nothing of the panel can be reached. */
function coverApp(): void {
  $('app').inert = skill.now.asking || !!requester.state || !!remover.state
}
/** Keeps Tab within a dialog's box. */
function keepTab(e: KeyboardEvent, box: HTMLElement, stops: string): void {
  const all = [...box.querySelectorAll<HTMLElement>(stops)]
  const to = trapTab(all.length, all.indexOf(document.activeElement as HTMLElement), e.shiftKey)
  if (to === null) return
  e.preventDefault()
  ;(all[to] ?? box).focus()
}

const skill = agents.createSwitch(ask, drawSkill)
/** Where the focus goes when the control that had it is redrawn or gone: the footer's switch, or the
 * dialog's Cancel. A disabled control cannot take it, so it waits for the next drawing. */
let focusSkill = false
function drawSkill(): void {
  const { now } = skill
  const parts = ['setup', 'foot', 'dialog-box']
  const active = document.activeElement
  if (parts.some((id) => $(id).contains(active))) focusSkill = true
  else if (active && active !== document.body) focusSkill = false
  setHtml($('setup'), agents.cardHtml(now))
  setHtml($('foot'), agents.footHtml(now))
  setHtml($('dialog-box'), agents.askHtml(now))
  $('dialog').hidden = !now.asking
  coverApp()
  const at = now.asking ? ['dialog-box'] : parts
  if (!focusSkill || at.some((id) => $(id).contains(document.activeElement))) return
  const next =
    $('dialog-box').querySelector<HTMLButtonElement>('[data-agents="keep"]') ??
    $('setup').querySelector<HTMLButtonElement>('button') ??
    $('foot').querySelector<HTMLButtonElement>('button')
  if (!next || next.disabled) return
  next.focus({ preventScroll: true })
  focusSkill = false
}
for (const id of ['setup', 'foot', 'dialog'])
  $(id).addEventListener('click', (e) => {
    const act = attr(e, 'agents')
    if (act === 'on') void skill.set(true)
    else if (act === 'off' || act === 'later') void skill.set(false)
    else if (act === 'discard') void skill.set(false, true)
    else if (act === 'keep' || backdropCloses(e.target === $('dialog-backdrop'), skill.now.busy))
      skill.keep()
  })
// Before the page's own keys: under the dialog none of them act.
document.addEventListener(
  'keydown',
  (e) => {
    if (!skill.now.asking) return
    const box = $('dialog-box')
    const does = modalKey(
      e.key,
      e.ctrlKey || e.metaKey || e.altKey,
      box.contains(document.activeElement),
    )
    if (e.key === 'Escape') skill.keep()
    else if (does === 'tab') keepTab(e, box, 'button:not(:disabled)')
    e.stopPropagation()
  },
  true,
)
orca.plugin.on('review.agents.changed', (post) => skill.changed(post as unknown as AgentsState))
void skill.load()

/* The list of reviews, and the way into one and back. */

function show(next: SidebarView): void {
  view = next
  if (next !== 'list') undo = null
  if (!here) return
  // The next stamp tells the worker again, should this fail.
  void ask('review.view', { root: here.root, view } satisfies ViewInput).catch(() => {})
  draw(here.state, false)
  here.see()
}

const rowNamed = (id: string) => `[data-review="${CSS.escape(id)}"]`

async function pick(id: string): Promise<void> {
  const at = here
  if (!at) return
  await at.pick(id)
  if (here !== at || at.review?.id !== id) return
  show('review')
  $('back').focus({ preventScroll: true })
  void reveal()
}

$('back').addEventListener('click', () => {
  const id = reading() ? here!.review!.id : null
  void here?.feedback.flush()
  show(id ? backTo(here!.state, id) : 'list')
  $('reviews')
    .querySelector<HTMLElement>(id ? rowNamed(id) : '[data-action="archive"]')
    ?.focus({ preventScroll: true })
})
$('reviews').addEventListener('click', (e) => {
  const id = attr(e, 'review')
  if (id) return void pick(id)
  const action = attr(e, 'action')
  if (action === 'new') return void openNew()
  if (action === 'archive') {
    show('archive')
    scrollTo(0, 0)
    return $('back').focus({ preventScroll: true })
  }
  const request = attr(e, 'dismiss')
  if (request && here)
    void ask('review.dismiss', { root: here.root, request }).then(
      () => here?.poll(),
      (err) => fail(messageOf(err)),
    )
})
$('new-review').addEventListener('click', () => void openNew())
setInterval(() => {
  if (!hidden()) void board.look()
}, 1000)

/* The New review dialog. */

const menus = createMenus()
const requester = createRequester(ask, () => here?.root ?? null, drawNew)
const MOD = /mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl'
/** A receipt with no more to say than that it went closes by itself after this long. */
const RECEIPT_MS = 4000

const newControl = (selector: string) => $('new').querySelector<HTMLElement>(selector)

function drawNew(): void {
  const s = requester.state
  if (!s) return
  if (s.sent) {
    reconcile($('new-body'), [{ key: 'receipt', html: receiptHtml(s.sent) }])
    setHtml($('new-foot'), receiptFootHtml())
    return
  }
  reconcile(
    $('new-body'),
    requestParts(s).map(({ key, html }) => ({
      key,
      html,
      patch:
        key === 'extra'
          ? (el) => {
              const field = el.querySelector('textarea')!
              setValue(field, s.extra)
              field.readOnly = s.busy
            }
          : undefined,
    })),
  )
  setHtml($('new-foot'), footHtml(MOD, canRequest(s), s.busy))
  menus.sync()
}

async function openNew(): Promise<void> {
  if (requester.state || !here) return
  fail('')
  const loaded = requester.open()
  $('new').hidden = false
  coverApp()
  $('new-body').scrollTop = 0
  drawNew()
  $('new-box').focus({ preventScroll: true })
  await loaded
  if (document.activeElement === $('new-box'))
    newControl('[data-act="against-uncommitted"]')?.focus()
}
function closeNew(): void {
  if (!requester.close()) return
  $('new').hidden = true
  coverApp()
  reconcile($('new-body'), [])
  const button = $('new-review').hidden
    ? $('reviews').querySelector<HTMLElement>('[data-action="new"]')
    : $('new-review')
  button?.focus({ preventScroll: true })
  void here?.poll()
}
async function sendRequest(): Promise<void> {
  const s = requester.state
  if (!s || !canRequest(s)) return
  // The buttons are off while it sends, and one that is off cannot hold the focus.
  $('new-box').focus({ preventScroll: true })
  const went = await requester.send()
  if (requester.state !== s) return
  if (document.activeElement === $('new-box') || document.activeElement === document.body)
    newControl(went ? '[data-act="cancel"]' : '[data-act="target"]')?.focus()
  void here?.poll()
  if (!went || !s.sent || needsReading(s.sent)) return
  const close = () => {
    if (requester.state !== s) return
    if ($('new-box').matches(':hover')) setTimeout(close, RECEIPT_MS)
    else closeNew()
  }
  setTimeout(close, RECEIPT_MS)
}

$('new').addEventListener('click', (e) => {
  const on = attr(e, 'act')
  const action = attr(e, 'action')
  if (on === 'cancel' || backdropCloses(e.target === $('new-backdrop'), false)) closeNew()
  else if (on === 'send') void sendRequest()
  else if (on === 'against-uncommitted') void requester.against('uncommitted')
  else if (on === 'against-branch') void requester.against('branch')
  else if (action === 'dismiss') requester.dismiss()
  else if (action === 'retry') void requester.retry()
})
$('new').addEventListener('input', (e) => {
  const field = e.target as HTMLTextAreaElement
  if (field.id === 'extra') requester.type(field.value)
})
// Before the page's own keys: under the dialog none of them act.
document.addEventListener('keydown', (e) => {
  if (!requester.state || e.defaultPrevented) return
  const box = $('new-box')
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !requester.state.sent) {
    e.preventDefault()
    void sendRequest()
  } else if (e.key === 'Escape') closeNew()
  else if (e.key === 'Tab') keepTab(e, box, 'button:not(:disabled), textarea, [tabindex="0"]')
})
menus.define('target', () => {
  const s = requester.state
  if (!s?.picker || s.loading || s.busy) return null
  return pickerMenu(s.picker, {
    pick: (key) => requester.pick(key),
    surface: (to) => requester.surface(to),
  })
})
menus.define('repo', () => {
  const s = requester.state
  if (!s?.draft || s.busy) return null
  return {
    label: 'Repository',
    current: s.repo,
    pick: (path) => void requester.repository(path),
    groups: [
      {
        items: s.draft.repos.map((r) => ({ value: r.path, label: r.name, detail: r.path })),
      },
    ],
  }
})
menus.define('branch', () => {
  const s = requester.state
  if (!s?.branches?.branches.length || s.busy) return null
  return {
    label: 'Base branch',
    current: s.branch,
    pick: (name) => void requester.branch(name),
    groups: [
      {
        items: s.branches.branches.map((name) => ({
          value: name,
          label: name,
          ...(name === s.branches!.default ? { detail: 'Default branch' } : {}),
        })),
      },
    ],
  }
})

/* Archiving, restoring and deleting. */

const remover = createRemover(ask, drawDelete)
/** An archive or a restore is under way. */
let filing = false

function menuFor(id: string): MenuSpec | null {
  const row = here && rowOf(here.state, id)
  if (!row || filing) return null
  const archived = here!.state.archived.includes(row)
  return reviewMenu(row.title, archived, (act: Act) =>
    act === 'delete' ? askDelete(id) : void file(id, act === 'archive'),
  )
}
menus.define('row', menuFor)
menus.define('open', () => (reading() ? menuFor(here!.review!.id) : null))
$('reviews').addEventListener('contextmenu', (e) => {
  const id = (e.target as Element)
    .closest('.is-review')
    ?.querySelector<HTMLElement>('[data-review]')?.dataset.review
  if (!id) return
  e.preventDefault()
  // From the keyboard the menu opens at the row's own button.
  const at = e.button === 2 || e.ctrlKey ? { x: e.clientX, y: e.clientY } : undefined
  menus.openFor(`row:${id}`, `[data-menu="row:${CSS.escape(id)}"]`, at)
})

/** Gives the focus to the first of `to` in view, when the control that had it is gone. */
function land(...to: (string | null)[]): void {
  const at = document.activeElement as HTMLElement | null
  if (at && at !== document.body && at.offsetParent) return
  for (const selector of [...to, '#reviews button', '#new-review', '#back']) {
    const el = selector && $('app').querySelector<HTMLElement>(selector)
    if (el && el.offsetParent) return el.focus()
  }
}
const nextRow = (at: Follower, id: string): string | null => {
  const next = neighbor(view === 'archive' ? at.state.archived : at.state.list, id)
  return next && rowNamed(next)
}

/** Puts a review in the archive, or takes it out. The open one gives way to the list. */
async function file(id: string, archived: boolean): Promise<void> {
  const at = here
  const row = at && rowOf(at.state, id)
  if (!at || !row || filing) return
  filing = true
  fail('')
  const next = nextRow(at, id)
  void at.feedback.flush()
  try {
    await ask('review.archive', { root: at.root, id, archived } satisfies ArchiveInput)
    // The next drawing shows it in the archive: by then the list is what shows.
    if (here === at && archived && view === 'review') view = 'list'
    await at.reread()
  } catch (e) {
    if (here === at) fail(messageOf(e))
    return
  } finally {
    filing = false
  }
  if (here !== at) return
  if (archived) undo = { id, title: row.title }
  show(view)
  say(`${archived ? 'Archived' : 'Restored'}: ${row.title}`)
  if (archived) land('[data-action="undo"]')
  else land(view === 'archive' ? next : null, rowNamed(id))
}
$('undo').addEventListener('click', (e) => {
  const action = attr(e, 'action')
  if (!undo || !action) return
  if (action === 'undo') return void file(undo.id, false)
  undo = null
  drawUndo()
  land()
})

function drawDelete(): void {
  const s = remover.state
  $('delete').hidden = !s
  coverApp()
  setHtml($('delete-body'), s ? deletingHtml(s) : '')
  $<HTMLButtonElement>('delete-cancel').disabled = !!s?.busy
  $<HTMLButtonElement>('delete-confirm').disabled = !s?.what || s.busy
  setHtml($('delete-confirm'), s?.busy ? '<span class="spinner"></span>Deleting' : 'Delete')
}
function askDelete(id: string): void {
  const row = here && rowOf(here.state, id)
  if (!row || remover.state) return
  fail('')
  void remover.open({ root: here!.root, id, title: row.title, from: view })
  $('delete-cancel').focus()
}
function closeDelete(): void {
  const s = remover.state
  if (!remover.close()) return
  land(s!.from === 'review' ? '#review-more' : `[data-menu="row:${CSS.escape(s!.id)}"]`)
}
async function deleteNow(): Promise<void> {
  const s = remover.state
  const at = here
  if (!s?.what || s.busy || !at) return
  const next = nextRow(at, s.id)
  // The buttons are off while it deletes, and one that is off cannot hold the focus.
  $('delete-box').focus({ preventScroll: true })
  const gone = await remover.confirm()
  if (!gone) {
    if (remover.state === s) $('delete-cancel').focus()
    return void at.reread()
  }
  at.feedback.forget(s.id)
  if (here === at && reading() && at.review?.id === s.id) view = backTo(at.state, s.id)
  await at.reread()
  if (here !== at) return
  show(view)
  say(`Deleted: ${s.title}`)
  land(next)
}
$('delete-cancel').addEventListener('click', closeDelete)
$('delete-confirm').addEventListener('click', () => void deleteNow())
$('delete-backdrop').addEventListener('click', closeDelete)
// Before the page's own keys: under the dialog none of them act.
document.addEventListener(
  'keydown',
  (e) => {
    if (!remover.state) return
    if (e.key === 'Escape') closeDelete()
    else if (e.key === 'Tab') keepTab(e, $('delete-box'), 'button:not(:disabled)')
    e.stopPropagation()
  },
  true,
)

/* The focused workspace. */

const stores = feedbackByRoot(ask, (root) => here?.root === root && noted())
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
  // Saves what is being typed before the panel leaves its workspace.
  const feedback = stores.go(root ?? null)
  if (here) kept.set(here.root, { follower: here, view })
  here = null
  view = 'list'
  drawn = null
  undo = null
  if (requester.state && requester.state.root !== root) closeNew()
  if (remover.state && remover.state.root !== root) closeDelete()
  reconcile(testBox, [])
  testsTop = $('tests').scrollTop = 0
  fail(refused)
  setHtml($('failure'), '')
  setHtml($('reviews'), '')
  if (tab !== 'tests') showTab('overview')
  if (!root) {
    draw({ phase: 'error', list: [], archived: [], requests: [], review: null, error: null }, true)
    return
  }
  const was = kept.get(root)
  const next: Follower =
    was?.follower ??
    createFollower(
      ask,
      'sidebar',
      root,
      {
        draw: (state, fresh) => here === next && draw(state, fresh),
        move: (was, cause) => here === next && move(was, cause),
        showing: () => here === next && !hidden() && reading(),
        view: () => view,
        opened: () => here === next && show('review'),
      },
      feedback!,
    )
  here = next
  view = was?.view ?? got.view ?? 'list'
  draw(next.state, true)
  noted()
  void next.poll(hidden())
}
follow('sidebar', () => here)
orca.on('workspace.changed', () => void find())
void find()
