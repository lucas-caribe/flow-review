// The review panel in Orca's right sidebar: the overview, the flows and the manual tests of the focused
// workspace's review. The code is in the review tab (frontends/orca/ui/review.ts), which frontends/orca/ui/follow.ts keeps
// on the same step.
import type {
  AgentsState,
  ArchiveInput,
  ClassGraph,
  HereResult,
  OpenFileInput,
  FileEntry,
  OpenTabResult,
  Picture,
  RevealResult,
  Ref,
  Row,
  SidebarView,
  ViewInput,
} from '../src/protocol'
import * as agents from './agents'
import { createAskDialog } from './asking'
import {
  archivedHtml,
  createRemover,
  deletingHtml,
  neighbor,
  reviewMenu,
  undoHtml,
  type Act,
} from './archive'
import {
  archiveHtml,
  backTo,
  createBoard,
  headOf,
  idHtml,
  listHtml,
  noneHtml,
  viewOf,
} from './board'
import { createChartBox } from './chart'
import {
  classesHtml,
  createClasses,
  legendHtml,
  lineAt,
  noClassesHtml,
  placeAt,
  touchedBy,
  unlitText,
  type Drawing,
} from './classes'
import { reconcile, setHtml, setValue, type Card } from './cards'
import { testsDone } from './comments'
import { feedbackByRoot } from './feedback'
import { createFolds } from './folds'
import { createFollower, type Cause, type Follower, type Where } from './follow'
import { createMenus, type MenuSpec } from './menu'
import { backdropCloses, modalKey } from './modal'
import { baseName, openLines, refRanges } from './model'
import {
  $,
  ask,
  attr,
  copy,
  fillIcons,
  follow,
  hidden,
  inField,
  keepingFocus,
  keepTab,
  rangesOf,
  say,
  sayStep,
  toggleMark,
  toggleRange,
  toggleRanges,
  walkKey,
} from './page'
import * as panes from './panes'
import { atRange, doneSteps, fileMarkName, fileMarks, marking, rangesDone } from './ranges'
import { messageOf, rowOf, STALE, type State } from './session'
import { goneTestHtml, noteLostHtml, noTestsHtml, resultHtml, statusHtml, testHtml } from './sheets'
import { repliesHtml } from './replies'
import { createWatch } from './stale'
import { staleHtml, updateOf } from './update'
import { errorHtml, esc, ICON } from './view'
import { EDGE } from './zoom'

fillIcons()

const chart = createChartBox($('chart-frame'), $('chart'), $('zoom'))

let here: Follower | null = null
/** Whether the workspace shows its list, its archive or a review. */
let view: SidebarView = 'list'
/** What shows a flow in the Flows tab. */
let picture: Picture = 'steps'
/** By workspace root, for as long as the page lives. */
const kept = new Map<string, { follower: Follower; view: SidebarView; picture: Picture }>()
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

/** The progress of the review, and the list of its flows. */
function drawPicker(flow: string | null, read: ReturnType<typeof done>): void {
  const ranges = read && rangesDone(here!.feedback.data, here!.review!)
  setHtml($('progress'), panes.progressHtml(here?.views ?? [], read, ranges))
  $('flow-list').innerHTML = panes.flowListHtml(here?.views ?? [], flow, read)
  tellMore()
}
/** The first flow of the list that is past its end or under the button there, or -1. */
function firstHidden(): number {
  const box = $('flow-pick')
  const rows = [...$('flow-list').children]
  if (!rows.length || box.scrollTop + box.clientHeight >= box.scrollHeight - 1) return -1
  const { scrollMarginBottom } = getComputedStyle(rows[0])
  const end = box.getBoundingClientRect().bottom - parseFloat(scrollMarginBottom)
  return rows.findIndex((el) => el.getBoundingClientRect().bottom > end + 1)
}
/** Says how many flows lie past the end of the list. */
function tellMore(): void {
  const rows = $('flow-list').children
  const more = $('flow-more')
  const first = firstHidden()
  const focused = document.activeElement === more
  more.hidden = first < 0
  if (first >= 0) setHtml(more, panes.moreHtml(rows.length - first))
  else if (focused) (rows[rows.length - 1] as HTMLElement).focus({ preventScroll: true })
}

function drawFlows(): void {
  const v = here?.view
  const { flow = null } = here?.where ?? {}
  $('panel').className = `panel ${panes.flowClass(v)}`
  drawPicker(flow, done())
  $('flow-list').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  $('flow-head').innerHTML = v ? panes.flowHeadHtml(v) : ''
  drawPicture()
  drawStep()
}
/** Draws the picture of the flow that is in front: its chart, or its classes. */
function drawPicture(): void {
  $('chart-frame').hidden = picture !== 'steps'
  $('classes').hidden = picture !== 'classes'
  if (picture === 'classes') return redrawClasses()
  drawPictureBar(null)
  drawChart()
  revealStep(false)
}
function drawPictureBar(withTests: boolean | null): void {
  setHtml($('picture-bar'), here?.view ? panes.pictureHtml(picture, withTests) : '')
}
function drawChart(): void {
  const v = here?.view
  chart.draw(
    `${here?.review?.id} ${v?.id}`,
    v ? panes.chartHtml(v, here!.where.step, chart.room(), done()?.get(v.id)) : '',
  )
}
function drawStep(): void {
  const v = here?.view
  const s = here?.step
  $('step').innerHTML =
    v && s
      ? panes.stepHtml(v, s, here!.review!.files, here!.where.file, markOf(), rangesOf(here))
      : ''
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
/** The step that was last brought into view. */
let revealed = ''
/** Moves the chart, and only it, to a step that was just selected. Drawn again, the chart stays where
 * the reader left it. */
function revealStep(glide = true): void {
  const { flow, step } = here?.where ?? {}
  const at = `${here?.review?.id} ${flow} ${step}`
  if (picture === 'steps' && at !== revealed && chart.reveal(glide)) revealed = at
}

/* The classes and files of the selected flow. */

const classChart = createChartBox($('class-frame'), $('class-chart'), $('class-zoom'))
const classes = createClasses(ask, () => {
  classStop = null
  redrawClasses()
})
/** Whether the tests show among them. */
let tests = false
/** The box or function that had the keyboard last. */
let classStop: string | null = null
/** The diagram on screen, the step whose boxes it last showed, and its markup. */
let classRevealed = { diagram: '', step: '' }
let classDrawn = ''

/** The rows of the files whose removed lines a step points at. An empty list where they are not there. */
const oldRows = new Map<string, readonly Row[]>()
function rowsFor(file: FileEntry): readonly Row[] | undefined {
  const at = here!
  const key = `${at.root} ${at.review!.id} ${at.review!.diff} ${file.path}`
  const has = oldRows.get(key)
  if (has) return has
  oldRows.set(key, [])
  void at.rows(file).then(
    (rows) => {
      oldRows.set(key, rows)
      if (here === at) redrawClasses()
    },
    // Read again with the next drawing: until then the step takes none of them.
    () => oldRows.delete(key),
  )
  return undefined
}

function classDrawing(graph: ClassGraph): Drawing {
  const { view, step, where, review, feedback } = here!
  const { files } = review!
  const refs = view?.steps.flatMap((s) => s.refs) ?? []
  return {
    view,
    step,
    flow: touchedBy(graph, refs, files, rowsFor),
    touched: touchedBy(graph, step?.refs ?? [], files, rowsFor),
    tests,
    files,
    file: where.file,
    at: where.at,
    marks: fileMarks(feedback.data, review!, where.flow, where.step),
    // The frame of the diagram has no width while something else is in its place.
    room: $('classes').clientWidth - 2 * EDGE.x,
    stop: classStop,
  }
}
/** Draws the classes while they are in front. The graph is read the first time. */
function drawClasses(): void {
  const review = reading() ? here!.review : null
  if (!review || tab !== 'flows' || picture !== 'classes') return
  const { view, step } = here!
  const at = `${review.id} ${view?.id} ${step?.id}`
  classes.show(review)
  const { now } = classes
  const graph = now.is === 'ready' ? now.graph : null
  const d = graph && classDrawing(graph)
  const html = d ? classesHtml(graph!, d) : ''
  const some = !!d && [...d.flow.keys()].some((i) => graph!.nodes[i].test)
  drawPictureBar(some ? tests : null)
  setHtml(
    $('class-none'),
    now.is === 'loading'
      ? '<p class="class-wait"><span class="spinner"></span>Reading the classes</p>'
      : now.is === 'error'
        ? errorHtml(now.error, 'retry')
        : html
          ? ''
          : noClassesHtml(graph!, d!),
  )
  setHtml($('class-keys'), html ? legendHtml(graph!, d!) : '')
  setHtml($('class-unlit'), html ? unlitText(graph!, d!) : '')
  const diagram = `${review.id} ${view?.id} ${tests}`
  const same = diagram === classRevealed.diagram
  if (!same || html !== classDrawn) classChart.draw(diagram, html)
  else classChart.settle()
  classDrawn = html
  markNear()
  if (!html || (same && at === classRevealed.step)) return
  const found = classChart.reveal(same, '.class-node.is-touched', '.class-member.is-touched')
  classRevealed = { diagram, step: found ? at : '' }
}
/** Draws it again with the focus where it was, or on the box that takes Tab when what had it is gone. */
function redrawClasses(): void {
  const box = $('class-chart')
  const had = box.contains(document.activeElement)
  keepingFocus(drawClasses)
  if (had && !box.contains(document.activeElement))
    box.querySelector<HTMLElement>('[data-at][tabindex="0"]')?.focus({ preventScroll: true })
}

/** The lines of the box under the pointer stand out, or else those of the one with the keyboard's focus. */
function markNear(): void {
  const box = $('class-chart')
  const near =
    box.querySelector<HTMLElement>('.class-node:hover') ??
    box.querySelector<HTMLElement>('.class-node:has(:focus-visible)')
  for (const line of box.querySelectorAll<SVGElement>('[data-ends]'))
    line.classList.toggle(
      'is-near',
      !!near && line.dataset.ends!.split(' ').includes(near.dataset.node!),
    )
}
for (const event of ['pointerover', 'pointerleave', 'focusin', 'focusout'])
  $('class-chart').addEventListener(event, () => requestAnimationFrame(markNear))

/** Shows the code of a box or of a function in the review tab. */
function openClass(name: string): void {
  const graph = classes.now.is === 'ready' ? classes.now.graph : null
  const found = graph && lineAt(graph, name)
  if (!here || !found) return
  const [n, m] = found
  classStop = name
  const went = here.goToLine(n.file, placeAt(graph, n, m))
  redrawClasses()
  if (!went) return
  say(`Showing ${m ? m[0] : n.name} in the review tab`)
  void reveal()
}

$('class-chart').addEventListener('click', (e) => {
  const graph = classes.now.is === 'ready' ? classes.now.graph : null
  if (!graph || !here?.review) return
  const path = attr(e, 'check')
  if (path) {
    const { flow, step } = here.where
    const mark = fileMarks(here.feedback.data, here.review, flow, step).get(path)
    return mark && toggleRanges(here, mark.ranges, fileMarkName(path, mark))
  }
  const name = attr(e, 'at')
  if (name) openClass(name)
})
$('class-chart').addEventListener('focusin', (e) => {
  const name = (e.target as HTMLElement).dataset.at
  if (!name) return
  classStop = name
  for (const el of $('class-chart').querySelectorAll<HTMLElement>('[data-at]'))
    el.tabIndex = el.dataset.at === name ? 0 : -1
})
$('class-chart').addEventListener('keyup', (e) => {
  if (e.key === 'Tab') classChart.reveal(true, ':focus')
})
$('class-chart').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const all = [...$('class-chart').querySelectorAll<HTMLElement>('[data-at], [data-check]')]
  const at = all.indexOf(document.activeElement as HTMLElement)
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key]
  if (to === undefined || at < 0) return
  e.preventDefault()
  all[to]?.focus({ preventScroll: true })
  classChart.reveal(true, ':focus')
})
$('class-none').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'retry' && here?.review) return classes.retry(here.review)
  if (attr(e, 'tests') === undefined) return
  tests = true
  drawClasses()
  $('picture-bar').querySelector<HTMLElement>('[data-tests]')?.focus()
})
$('picture-bar').addEventListener('change', (e) => {
  tests = (e.target as HTMLInputElement).checked
  keepingFocus(drawClasses)
})
$('picture-bar').addEventListener('click', (e) => {
  const next = attr(e, 'picture') as Picture | undefined
  if (!next || next === picture) return
  picture = next
  keepingFocus(drawPicture)
  tellView()
})

/* What is folded, in the Overview and the Tests tab. */

const folds = createFolds()

/* The manual tests. */

const testBox = $('test-list')
const cardOf = (el: Element) => el.closest<HTMLElement>('[data-card]')?.dataset.card ?? ''

/** The boxes are being put in place: one that goes away takes the focus from the note in it. */
let redrawing = false
function drawTests(): void {
  const review = here?.review
  const feedback = here?.feedback
  const data = feedback?.review === review?.id ? feedback?.data : null
  $('test-total').textContent = review ? panes.testCount(testsDone(data ?? null, review)) : ''
  if (!review || !feedback || !data) return void reconcile(testBox, [])
  folds.show(review.id)
  const open = folds.openTest(review.tests, data.tests)
  const patchTest = (id: string, el: HTMLElement, gone = false) => {
    const entry = data.tests[id]
    const failed = entry?.result === 'fail'
    const replies = failed ? repliesHtml(data, 'test', id, entry.updated) : ''
    setHtml(el.querySelector('.test-replies')!, replies)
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
    const on = open === id
    el.querySelector('.fold')!.setAttribute('aria-expanded', String(on))
    el.querySelector<HTMLElement>('.fold-body')!.hidden = !on
    // An open test shows the state of its note under it.
    const status = on ? '' : field.status
    setHtml(el.querySelector('.fold-state')!, resultHtml(entry, review.diff, status, gone))
    setHtml(el.querySelector('.fold-problem')!, noteLostHtml(status))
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
      patchTest(t.id, el)
    },
  }))
  for (const [id, entry] of Object.entries(data.tests))
    if (!review.tests.some((t) => t.id === id))
      cards.push({
        key: `g:${id}`,
        html: goneTestHtml(id, entry),
        patch: (el) => patchTest(id, el, true),
      })
  // An update can make the box of the note being written anew: the caret goes back where it was.
  const was = document.activeElement
  const typing = was instanceof HTMLTextAreaElement && testBox.contains(was) ? was : null
  const caret = typing ? [typing.selectionStart, typing.selectionEnd] : []
  redrawing = true
  reconcile(testBox, cards.length ? cards : [{ key: 'none', html: noTestsHtml() }])
  redrawing = false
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
    drawPicker(here!.where.flow, read)
    const slot = document.getElementById('step-mark')
    const mark = markOf()
    const { step, review, where } = here!
    if (slot) setHtml(slot, mark ? panes.markHtml(mark, rangesOf(here)) : '')
    const code = document.getElementById('step-code')
    if (code && step) setHtml(code, panes.codeHtml(step, review!.files, where.file, rangesOf(here)))
  })
  const marked = read?.get(here.where.flow ?? '')
  for (const el of $('chart').querySelectorAll<HTMLElement>('.node')) {
    const on = !!marked?.has(el.dataset.step!)
    el.classList.toggle('is-done', on)
    el.setAttribute('aria-label', `${el.dataset.said}${on ? '. Reviewed' : ''}`)
  }
  redrawClasses()
}

/* The review as it comes in, and the place in it. */

const board = createBoard(
  ask,
  () => {
    if (here && view === 'list') return { root: here.root, state: here.state }
    // An open review needs only the agent that updates it.
    const request = reading() ? updateOf(here!.state, here!.review!.id) : undefined
    return request ? { root: here!.root, state: { list: [], requests: [request] } } : null
  },
  () => {
    drawList()
    drawStrip()
  },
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

const COPIED_MS = 2000
/** The id copied last, for as long as the header says so. */
let copied = ''
let copiedTimer = 0
function drawId(id: string): void {
  const button = $('copy-id')
  button.hidden = !id
  button.setAttribute('aria-label', `Copy the id ${id}`)
  setHtml(button, id ? idHtml(id, id === copied) : '')
}
$('copy-id').addEventListener('click', () => {
  const id = here?.review?.id
  if (!id) return
  if (!copy(id)) return fail(`${id} could not be copied`)
  // Emptied first: the same words are told again only when the text changes.
  say('')
  setTimeout(() => say(`Copied ${id}`), 50)
  copied = id
  drawId(id)
  clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copied = ''
    if (reading()) drawId(here!.review!.id)
  }, COPIED_MS)
})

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
  drawId(head.id)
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
  watch.follow()
  drawStrip()
  menus.sync()
  const asked = remover.state
  const read = state.phase !== 'loading' && state.phase !== 'error'
  if (asked && read && here?.root === asked.root && !rowOf(state, asked.id)) closeDelete()
  if (state.error) fail(state.error, true)
  else if ($('error-slot').querySelector('[data-action="retry"]')) fail('')
  void board.look()
  if (!review) return drawList()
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
    folds.show(review.id)
    $('overview').innerHTML = panes.overviewHtml(review, here!.views, folds.isOpen, repo)
    drawFlows()
  })
  if (here!.picked) showTab(panes.tabAfterPick(tab))
}

function move(was: Where, cause: Cause): void {
  const { flow, step, file } = here!.where
  if (flow !== was.flow) keepingFocus(drawFlows)
  else {
    if (step !== was.step) {
      keepingFocus(drawStep)
      markChart()
    } else if (file !== was.file)
      for (const el of $('step').querySelectorAll<HTMLElement>('[data-path]'))
        el.setAttribute('aria-current', String(el.dataset.path === file))
    redrawClasses()
  }
  if (cause === 'here' && (flow !== was.flow || step !== was.step)) sayStep(here!)
  if (here!.picked && ($('flows').hidden || flow !== was.flow || step !== was.step))
    showTab(panes.tabAfterPick(tab))
}

/* What the reader does. */

/** The tab is on its way: a page that loads takes a moment. */
let opening = false
/** How long an opening goes on before the page says so: a tab in view answers sooner. */
const WAIT_MS = 120
/** Asks for the tab, and shows that it is opening until it has loaded. */
async function openTab(name: 'review.reveal' | 'review.openTab'): Promise<void> {
  if (opening) return
  opening = true
  const root = here?.root
  const show = (on: boolean) => {
    $('chart-frame').classList.toggle('is-opening', on)
    setHtml($('chart-hint'), panes.chartHintHtml(on))
    $('open-tab').setAttribute('aria-busy', String(on))
    setHtml($('open-icon'), on ? '<span class="spinner"></span>' : ICON.openTab)
    if (on) say('Opening the review tab')
  }
  const wait = setTimeout(() => show(true), WAIT_MS)
  try {
    const got = (await ask(name, root === undefined ? undefined : { root })) as
      OpenTabResult | RevealResult
    if (root !== undefined && got.opened) await ask('review.landed', { root })
  } catch (e) {
    fail(messageOf(e))
  }
  clearTimeout(wait)
  show(false)
  opening = false
}
setHtml($('chart-hint'), panes.chartHintHtml())
/** Opens the tab on what was picked, unless it is in view. Only for a clear wish to see code: moving
 * from step to step never opens it. */
async function reveal(): Promise<void> {
  if (here) await openTab('review.reveal')
}

let asking = false
/** Opens in Orca the first line of code of the step: of `ref`, whose first row `rowIn` finds when only the
 * side before the change has its line. */
async function openCode(
  ref: Pick<Ref, 'file' | 'side' | 'lines'> | undefined,
  rowIn: (rows: readonly Row[]) => number | undefined,
): Promise<void> {
  const review = here?.review
  const file = review?.files.find((f) => f.path === ref?.file)
  if (!review || !ref || !file || asking) return
  asking = true
  fail('')
  try {
    let line = ref.lines[0]
    if (ref.side === 'old') {
      const rows = await here!.rows(file)
      line = openLines(rows)[rowIn(rows) ?? 0]
    }
    say(`Opening ${baseName(ref.file)} at line ${line} in Orca`)
    const input: OpenFileInput = { root: here!.root, id: review.id, path: ref.file, line }
    await ask('review.openFile', input)
  } catch (e) {
    if (messageOf(e) !== STALE) fail(messageOf(e))
  }
  asking = false
}

$('open-tab').addEventListener('click', () => {
  fail('')
  void openTab('review.openTab')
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
  // A save draws the tests again, which cannot start inside a drawing: the note saves by its timer.
  if (test && !redrawing) void here?.feedback.flush({ kind: 'note', test })
})
/** Runs `draw`, which can fold what is above `el`, and leaves `el` where it is on screen. */
function keepingPlace(el: HTMLElement, draw: () => void): void {
  const was = el.getBoundingClientRect().top
  draw()
  $('tests').scrollTop += el.getBoundingClientRect().top - was
}
/** Gives the focus to the line of a test that opened, and shows as much of the test as fits. */
function landOnTest(id: string): void {
  const card = testBox.querySelector<HTMLElement>(`[data-card="${CSS.escape(`t:${id}`)}"]`)
  card?.scrollIntoView({ block: 'nearest' })
  card?.querySelector<HTMLElement>('.fold')?.focus()
}
/** Copies the code beside `button`, which says so for a while. */
function copyCommand(button: HTMLElement): void {
  const code = button.parentElement!.querySelector('pre')!.textContent
  if (!copy(code)) return fail('The code could not be copied')
  say('')
  setTimeout(() => say('Copied'), 50)
  const at = String(Date.now())
  button.dataset.copied = at
  button.innerHTML = ICON.check
  button.title = 'Copied'
  setTimeout(() => {
    // Copied again since.
    if (button.dataset.copied !== at) return
    delete button.dataset.copied
    button.innerHTML = ICON.copy
    button.title = 'Copy'
  }, COPIED_MS)
}
testBox.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-act]')
  const review = here?.review
  if (!button || !here || !review) return
  const act = button.dataset.act!
  const id = cardOf(button).slice(2)
  const { feedback } = here
  if (act === 'fold') {
    folds.toggleTest(id)
    keepingPlace(button, drawTests)
  } else if (act === 'flow') {
    here.selectFlow(button.dataset.flow!)
    showTab('flows')
    $('tab-flows').focus()
  } else if (act === 'retry-save') void feedback.flush({ kind: 'note', test: id })
  else if (act === 'remove') void feedback.removeTest(id)
  else if (act === 'copy') copyCommand(button)
  else if (act === 'pass' || act === 'fail') {
    void feedback.flush({ kind: 'note', test: id })
    const results = feedback.data?.tests ?? {}
    const result = results[id]?.result === act ? null : act
    const next = result === 'pass' ? folds.passed(review.tests, results, id) : null
    void feedback.result(id, review.diff, result)
    if (next !== null) landOnTest(next)
  }
})
for (const event of ['visibilitychange', 'pagehide', 'resize'])
  (event === 'visibilitychange' ? document : window).addEventListener(event, () => {
    if (document.hidden || !innerWidth || event === 'pagehide') void here?.feedback.flush()
  })
/** Opens the selected step's code. A reader who did it once needs no hint any more. */
function openStep(): void {
  $('chart-frame').classList.add('is-known')
  void reveal()
}
$('chart').addEventListener('click', (e) => {
  const id = attr(e, 'step')
  if (!id || !here) return
  // Enter on the selected step is the keyboard's double-click. A click from the keyboard has no count.
  if (!e.detail && id === here.step?.id) return openStep()
  here.selectStep(id)
})
$('chart').addEventListener('dblclick', (e) => {
  if (attr(e, 'step')) openStep()
})
$('chart').addEventListener('keyup', (e) => {
  if (e.key === 'Tab') chart.reveal()
})
$('flow-pick').addEventListener('scroll', tellMore)
$('flow-more').addEventListener('click', () => {
  const row = $('flow-list').children[firstHidden()]
  row?.scrollIntoView({ block: 'start', behavior: calm() ? 'instant' : 'smooth' })
})
$('chart').addEventListener('keydown', (e) => {
  const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
  if (!by || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  here?.moveStep(by as 1 | -1)
  $('chart')
    .querySelector<HTMLElement>('.node[aria-pressed="true"]')
    ?.focus({ preventScroll: true })
})
for (const id of ['flow-list', 'overview'])
  $(id).addEventListener('click', (e) => {
    const flow = attr(e, 'flow')
    if (flow) here?.selectFlow(flow)
  })
$('overview').addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-req]')
  const r = here?.review?.overview.requirements.find((x) => x.id === button?.dataset.req)
  if (!button || !r) return
  const on = folds.toggle(r)
  button.setAttribute('aria-expanded', String(on))
  button.closest('.req')!.querySelector<HTMLElement>('.fold-body')!.hidden = !on
})
$('step').addEventListener('click', (e) => {
  if (attr(e, 'action') === 'mark' && here) return toggleMark(here)
  const way = attr(e, 'move')
  if (way) return here?.moveStep(way === 'next' ? 1 : -1)
  const { step, review } = here ?? {}
  if (!here || !step || !review) return
  const ranges = rangesOf(here)
  const check = attr(e, 'check')
  if (check) return toggleRange(here, ranges[Number(check)])
  const openRange = ranges[Number(attr(e, 'open-range') ?? -1)]
  if (openRange) return void openCode(openRange, () => openRange.rows[0])
  const openRef = step.refs[Number(attr(e, 'open-ref') ?? -1)]
  if (openRef) return void openCode(openRef, (rows) => refRanges(rows, openRef)[0]?.[0])
  const range = ranges[Number(attr(e, 'range') ?? -1)]
  const ref = attr(e, 'ref')
  if (range) here.goToLine(range.file, atRange(range, review.diff))
  else if (ref) here.goToRef(Number(ref))
  else return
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
  if (walkKey(e, here)) e.preventDefault()
})

let width = 0
new ResizeObserver(() => {
  const v = here?.view
  const { clientWidth } = $('chart')
  if (!v || !clientWidth) return
  if (clientWidth === width) return chart.settle()
  width = clientWidth
  keepingFocus(drawChart)
}).observe($('chart'))
new ResizeObserver(tellMore).observe($('flow-pick'))
let classWidth = 0
new ResizeObserver(() => {
  const { clientWidth } = $('class-chart')
  if (!clientWidth) return
  if (clientWidth === classWidth) return classChart.settle()
  classWidth = clientWidth
  redrawClasses()
}).observe($('class-chart'))

/* The skill that lets agents write reviews. */

/** Under a dialog nothing of the panel can be reached. */
function coverApp(): void {
  $('app').inert = skill.now.asking || !!asker.state || !!remover.state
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

/** Has the worker keep what shows of the workspace. The next stamp tells it again, should this fail. */
function tellView(): void {
  if (!here) return
  void ask('review.view', { root: here.root, view, picture } satisfies ViewInput).catch(() => {})
}
function show(next: SidebarView): void {
  view = next
  if (next !== 'list') undo = null
  if (!here) return
  tellView()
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
  if (action === 'new') return openNew()
  if (action === 'archive') {
    show('archive')
    scrollTo(0, 0)
    return $('back').focus({ preventScroll: true })
  }
  const request = attr(e, 'dismiss')
  if (request) dismiss(request)
})
function dismiss(request: string): void {
  if (!here) return
  void ask('review.dismiss', { root: here.root, request }).then(
    async () => {
      await here?.poll()
      land()
    },
    (err) => fail(messageOf(err)),
  )
}
$('new-review').addEventListener('click', openNew)
setInterval(() => {
  if (!hidden()) void board.look()
}, 1000)

/* Asking an agent for a new review, or for an update of the open one. */

const menus = createMenus()
const asker = createAskDialog(menus, /mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl', {
  root: () => here?.root ?? null,
  covered: coverApp,
  poll: () => void here?.poll(),
  leave: () => {
    const update = $('stale').querySelector<HTMLElement>('[data-action="update"]')
    if (reading()) return (update ?? $('back')).focus({ preventScroll: true })
    const button = $('new-review').hidden
      ? $('reviews').querySelector<HTMLElement>('[data-action="new"]')
      : $('new-review')
    button?.focus({ preventScroll: true })
  },
})
function openNew(): void {
  fail('')
  void asker.open()
}

const watch = createWatch(
  ask,
  () => (reading() ? { root: here!.root, review: here!.review, load: () => here!.load() } : null),
  drawStrip,
)
/** What the open review says of its code and of the agent that updates it. */
function drawStrip(): void {
  const review = reading() ? here!.review : null
  const request = here && review ? updateOf(here.state, review.id) : undefined
  const agent = request && board.board.requests[request.id]
  const strip = { review, request, agent, refresh: false }
  keepingFocus(() => setHtml($('stale'), review ? staleHtml(watch.state, strip) : ''))
}
$('stale').addEventListener('click', (e) => {
  const request = attr(e, 'dismiss')
  if (request) dismiss(request)
  else if (attr(e, 'action') === 'update' && here?.review) {
    fail('')
    void asker.open({ id: here.review.id, title: here.review.title })
  }
})
setInterval(() => {
  if (!hidden()) void watch.look()
}, 1000)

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
  if (here) kept.set(here.root, { follower: here, view, picture })
  here = null
  view = 'list'
  drawn = null
  undo = null
  if (asker.state && asker.state.root !== root) asker.close()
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
        picture: () => picture,
        opened: () => here === next && show('review'),
      },
      feedback!,
    )
  here = next
  view = was?.view ?? got.view ?? 'list'
  picture = was?.picture ?? got.picture ?? 'steps'
  draw(next.state, true)
  noted()
  void next.poll(hidden())
}
follow('sidebar', () => here)
orca.on('workspace.changed', () => void find())
void find()
