// The states of the review tab and of the sidebar's review panel, built from the real markup and a
// stored review: `demo.json` is what
// `flow-review show --json` answers for example/, with the rows of its files.
import { readFileSync } from 'node:fs'
import type {
  AgentResult,
  AgentsState,
  At,
  BoardResult,
  ClassGraph,
  ClassNode,
  Comment,
  Edge,
  Feedback,
  FileEntry,
  ListedRequest,
  ListedReview,
  Review,
  Step,
  StepRange,
  Reply,
  Row,
  Send,
  SendDocument,
  Sent,
  StepKind,
  Target,
  TargetsResult,
  TestEntry,
} from '../../src/protocol'
import {
  byFile,
  isCurrent,
  linesLabel,
  outdatedOf,
  placeComments,
  testsDone,
} from '../../ui/comments'
import {
  doneSteps,
  fileMarks,
  linesText,
  marking,
  rangeName,
  rangesDone,
  stepMarks,
  withMark,
  type Marking,
} from '../../ui/ranges'
import * as agents from '../../ui/agents'
import * as archive from '../../ui/archive'
import { archiveHtml, headOf, idHtml, listHtml, noneHtml } from '../../ui/board'
import {
  bareEnds,
  columns,
  itemOfRow,
  itemsHtml,
  itemsOf,
  noRows,
  rulerHtml,
  type Drawn,
} from '../../ui/diff'
import { layoutIn } from '../../ui/layout'
import { menuFooterHtml, menuListHtml, menuNoteHtml } from '../../ui/menu'
import * as newreview from '../../ui/newreview'
import {
  baseName,
  filesOf,
  joined,
  LEFT_OUT,
  openLines,
  PALETTE,
  rangesIn,
  stepRanges,
  viewsOf,
  type Range,
} from '../../ui/model'
import { createFolds } from '../../ui/folds'
import * as panes from '../../ui/panes'
import { repliesHtml } from '../../ui/replies'
import * as send from '../../ui/send'
import * as sheets from '../../ui/sheets'
import type { Stale } from '../../ui/stale'
import * as target from '../../ui/target'
import {
  classesHtml,
  classStepHtml,
  legendHtml,
  linesOf,
  noClassesHtml,
  scopeHtml,
  touchedBy,
  type Drawing,
  type Reading,
} from '../../ui/classes'
import { treeOf, treeRows } from '../../ui/tree'
import { staleHtml } from '../../ui/update'
import { errorHtml, esc, goneHtml, ICON, noReviewsHtml } from '../../ui/view'
import { EDGE, fit, home, scrollBy, zoomTo, type Frame, type Place } from '../../ui/zoom'
import { askDialog, updateRows, updateStates, type Updating } from './updating'

type Stored = { review: Review; rows: Record<string, Row[]> }
const demo = (): Stored =>
  JSON.parse(readFileSync(new URL('./demo.json', import.meta.url), 'utf8')) as Stored

/** What `flow-review classes` answers for the demo. */
const demoClasses = (): ClassGraph =>
  JSON.parse(readFileSync(new URL('./classes.json', import.meta.url), 'utf8')) as ClassGraph

/** Puts `inner` in the element with `id`, which the shell leaves empty. */
export function fill(html: string, id: string, inner: string): string {
  const re = new RegExp(`(<[a-z][a-z0-9]*\\b[^>]*\\bid="${id}"[^>]*>)\\s*(?=</)`)
  if (!re.test(html)) throw new Error(`the page has no empty #${id}`)
  return html.replace(re, (_, open: string) => open + inner)
}
/** Replaces one piece of a page, failing when the page no longer has it. */
export function swap(html: string, from: string | RegExp, to: string): string {
  if (typeof from === 'string' ? !html.includes(from) : !from.test(html))
    throw new Error(`the page has no ${from}`)
  return html.replace(from, () => to)
}

/** The skill's switch in one state: on, unless told otherwise. */
type Skill = {
  [K in keyof agents.Shown]?: K extends 'agents' ? Partial<AgentsState> : agents.Shown[K]
}
/** The sidebar's header as frontends/orca/ui/sidebar.ts sets it. */
function withHead(html: string, head: ReturnType<typeof headOf>, copied = false): string {
  html = swap(
    html,
    '<h1 class="head-title" id="head-title">Flow Review</h1>',
    `<h1 class="head-title" id="head-title" title="${esc(head.title)}"><span class="picker-label">${esc(head.title)}</span></h1>`,
  )
  const show = (id: string) => {
    html = html.replace(new RegExp(`(id="${id}"[^>]*?)\\s+hidden(="")?`), '$1')
  }
  if (head.back) {
    show('back')
    if (head.dot) show('back-dot')
  }
  if (head.review) {
    show('review-more')
    show('copy-id')
    html = fill(html, 'copy-id', idHtml(head.id, copied))
    html = swap(html, /id="open-tab"\s+class="icon-btn"/, 'id="open-tab" class="btn outline"')
    show('open-name')
  }
  if (head.newButton) show('new-review')
  return html
}

/** Puts the skill's card, footer and question in a sidebar page. */
function withSkill(html: string, s: Skill = {}): string {
  const now: agents.Shown = {
    busy: false,
    asking: false,
    error: '',
    ...s,
    agents: { on: true, problem: null, asked: true, ...s.agents },
  }
  html = fill(html, 'setup', agents.cardHtml(now))
  html = fill(html, 'foot', agents.footHtml(now))
  if (!now.asking) return html
  html = fill(html, 'dialog-box', agents.askHtml(now))
  html = swap(html, /id="dialog" hidden(="")?/, 'id="dialog"')
  return swap(html, 'id="app"', 'id="app" inert')
}

type Shown = {
  /** The tab is opening. */
  opening?: boolean
  /** The review's id was just copied. */
  copied?: boolean
  skill?: Skill
  flow?: string
  step?: string
  file?: string
  tab?: panes.SideTab
  /** The button that shows the review panel. */
  panel?: boolean
  /** Another review was never shown: the back arrow has a dot. */
  newElsewhere?: boolean
  /** The review is in the archive. */
  archived?: boolean
  /** The review's repository, when that is not the workspace's own. */
  repo?: string
  /** Classes of the panes' box. */
  cls?: string
  notice?: string
  error?: string
  /** What takes the place of the code. */
  instead?: string
  /** The selector of the element that has the focus. */
  focus?: string
  view?: panes.TabView
  feedback?: Feedback
  /** The comment being written: its rows in the file, and what keeps it from being saved. */
  draft?: { first: number; last: number; text: string; problem?: string }
  /** A draft whose lines an update changed. */
  detached?: boolean
  editing?: { id: string; text: string; problem?: string }
  confirming?: string
  picked?: Range
  /** The row a class of the sidebar led to. */
  led?: number
  /** The button offered for selected text. */
  offer?: boolean
  /** The overall note's state, when it is not saved. */
  overall?: { value: string; status: 'saving' | 'failed'; error?: string }
  /** The test whose note could not be saved. */
  unsaved?: { test: string; error: string }
  /** The open test, when it is not the one the page starts with. */
  open?: string | null
  /** Where the chart is, when it is not where a flow starts. */
  place?: (chart: Frame) => Place
  /** The classes, when they are not the demo's. */
  classes?: Reading
  /** What the reader chose in the Classes tab. */
  chosen?: Partial<Pick<Drawing, 'scope' | 'open' | 'at' | 'file'>>
  /** How many flows the list says lie past its end. */
  more?: number
  /** The requirements the reader opened. */
  opened?: boolean
  mark?: Marking
  /** The ranges that are reviewed besides those of the marked steps, by their number in each step. */
  read?: Record<string, number[]>
  /** Why the last change was not saved. */
  failed?: string
  /** The strip that tells the code has changed. */
  stale?: Stale
  /** The update an agent was asked for, in that strip. */
  strip?: Updating['strip']
  /** The dialog of the file's outdated comments is open. */
  outdated?: boolean
  /** The state of the agent the last send went to. */
  agent?: AgentResult
  /** The dialog that sends to an agent. */
  sending?: send.Sending
  /** Its target menu is open. */
  targets?: boolean
}

/** `fb` with the ranges of the steps, a stand-in for what the command says of them: each run of rows of a step
 * is one. The marks are those of the steps in `fb`, and `extra` holds the ranges marked besides, by their
 * number in each step. */
function ranged(stored: Stored, fb: Feedback, extra: Record<string, number[]> = {}): Feedback {
  const { review, rows } = stored
  const flows = review.flows.map((f) => ({
    id: f.id,
    steps: f.steps.map((s) => {
      const ranges = [...new Set(filesOf(s))].sort().flatMap((file) =>
        stepRanges(rows[file] ?? [], s, file).map(([a, b]): StepRange => {
          const code = rows[file].slice(a, b + 1)
          const changed = code.flatMap((r, i) => (r[0] === ' ' ? [] : [a + i]))
          const now = code.flatMap((r) => r[2] ?? [])
          const lines = now.length ? now : code.map((r) => r[1]!)
          return {
            file,
            rows: [a, b],
            side: now.length ? 'new' : 'old',
            lines: [lines[0], lines.at(-1)!],
            core: changed.length ? [changed[0], changed.at(-1)!] : [a, b],
            reviewed: false,
          }
        }),
      )
      const alone = !ranges.length || s.refs.some((r) => r.diff)
      return { id: s.id, reviewed: false, alone, ranges }
    }),
  }))
  const { diff } = review
  let out: Feedback = { ...fb, steps: { diff, flows } }
  for (const f of flows)
    for (const s of f.steps) {
      if (fb.reviewed[f.id]?.[s.id]?.diff === diff)
        out = withMark(out, { do: 'mark', flow: f.id, step: s.id, diff })
      const more = (extra[s.id] ?? []).map((n) => s.ranges[n])
      const ranges = more.map((r) => ({ file: r.file, rows: r.core }))
      if (ranges.length) out = withMark(out, { do: 'range-mark', diff, ranges })
    }
  return out
}

const none = (): Feedback => ({
  overall: '',
  overallUpdated: '',
  comments: [],
  tests: {},
  reviewed: {},
  sends: [],
})

/** What agents answered to a comment. */
const repliesTo = (fb: Feedback, c: Comment) =>
  repliesHtml(fb, 'comment', c.id, c.updated, new Date(NOW))
const fillSlot = (html: string, name: string, inner: string) =>
  swap(html, `<div class="${name}"></div>`, `<div class="${name}">${inner}</div>`)

/** A comment's box to write in, with its text and state, which the page sets on the real one. */
function editor(
  draft: string,
  save: string,
  where: string,
  text: string,
  problem = '',
  blocked = false,
  replies = '',
): string {
  let html = sheets.editorHtml(draft, save, where)
  html = fillSlot(html, 'note-replies', replies)
  html = swap(html, '></textarea>', `>${esc(text)}</textarea>`)
  if (!text || blocked) html = swap(html, 'data-act="save">', 'data-act="save" disabled>')
  if (problem)
    html = swap(
      html,
      '<p class="note-problem" role="alert" hidden></p>',
      `<p class="note-problem" role="alert">${esc(problem)}</p>`,
    )
  return html
}
const whereOf = (c: Comment) => `${c.file} ${linesLabel(c.code)}`
const boxed = (card: string, html: string) =>
  `<div class="code-note" role="row" data-card="${card}"><div class="note-in" role="gridcell">${html}</div></div>`

/** Puts each comment's box on its gap, as frontends/orca/ui/review.ts does once it has measured it. */
const PLACE_NOTES = `<script>addEventListener('load',()=>document.fonts.ready.then(()=>{const code=document.getElementById('code');code.style.setProperty('--view-width',code.clientWidth+'px');const gaps=[...document.querySelectorAll('.note-gap')];const space=document.getElementById('code-space');let more=0;document.querySelectorAll('.code-note').forEach((box,i)=>{const tall=box.offsetHeight;more+=tall-gaps[i].offsetHeight;gaps[i].style.height=tall+'px';box.style.top=gaps[i].offsetTop+'px'});space.style.height=parseFloat(space.style.height)+more+'px'}))</script>`

/** The tab showing `stored`, the way frontends/orca/ui/review.ts puts it together. */
export function tabPage(shell: string, stored: Stored, s: Shown): string {
  const { review } = stored
  const views = viewsOf(review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  const path = s.file ?? filesOf(step)[0]
  const file = review.files.find((f) => f.path === path)!
  const rows = stored.rows[path] ?? []
  const fb = ranged(stored, s.feedback ?? none(), s.read)
  const files = fileMarks(fb, review, view.id, step.id)
  const own = stepMarks(fb, review, view.id, step.id)?.ranges ?? []
  const marksIn = (v: typeof view) =>
    v.steps.flatMap((x, i) => {
      const ranges = rangesIn(v, x, rows, path)
      const all = stepMarks(fb, review, v.id, x.id)?.ranges ?? []
      const starts = all.filter((r) => r.file === path).map((r) => r.rows[0])
      return ranges.length ? [{ step: x, number: i + 1, ranges, starts }] : []
    })
  const marks = marksIn(view)
  const keep: Range[] = joined(views.flatMap(marksIn).flatMap((m) => m.ranges))
  const current = fb.comments.filter((c) => isCurrent(c, review))
  const lost = outdatedOf(fb.comments, review, file)
  const places = placeComments(
    rows,
    current.filter((c) => c.file === path),
  )
  const notes = current.flatMap((c) => {
    const at = places.get(c.id)
    return at ? [{ key: `c:${c.id}`, from: at[0], to: at[1], height: 96 }] : []
  })
  if (s.draft) notes.push({ key: 'draft', from: s.draft.first, to: s.draft.last, height: 96 })
  notes.sort((a, b) => a.to - b.to)
  const drawn: Drawn = {
    file,
    rows,
    lines: openLines(rows),
    ends: bareEnds(file, rows),
    items: itemsOf(rows, keep, marks, { row: 20, bar: 24 }, notes),
    view,
    marks,
    selected: step.id,
    active: 0,
    picked: s.picked ?? (s.draft ? [s.draft.first, s.draft.last] : null),
    checks: new Map(
      own.flatMap((r, n) =>
        r.file === path
          ? [[r.rows[0], { n, lines: linesText(r), name: rangeName(r), on: r.reviewed }]]
          : [],
      ),
    ),
  }
  if (s.led !== undefined) drawn.active = itemOfRow(drawn.items, s.led)
  const count = drawn.items.at.length
  const steps = new Map<string, number>()
  for (const x of view.steps) for (const p of filesOf(x)) steps.set(p, (steps.get(p) ?? 0) + 1)

  const last = send.followed(fb)
  let html = swap(
    shell,
    /<h1 class="head-title">Flow Review<\/h1>/,
    panes.headHtml(
      review,
      '09:30',
      { on: s.view ?? 'code', comments: fb.comments.length },
      `${last ? send.agentHtml(last, s.agent ?? null) : ''}${send.sendButtonHtml(fb)}`,
      s.repo,
    ),
  )
  html = swap(
    html,
    '<main id="review" class="review" hidden>',
    `<main id="review" class="review ${panes.flowClass(view)} ${s.cls ?? ''}">`,
  )
  html = swap(html, '<main id="reviews"', '<main id="reviews" hidden')
  if (s.led !== undefined)
    html = swap(html, 'class="code is-focused"', 'class="code is-focused is-led"')
  if (s.failed) html = fill(html, 'failure', errorHtml(s.failed, 'dismiss'))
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
      marks: files,
    }),
  )
  html = fill(html, 'file-head', panes.fileHeadHtml(file, lost.length, files.get(path)))
  html = fill(html, 'stale', staleHtml(s.stale ?? { is: 'same' }, { review, ...s.strip }))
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
  const mark = s.mark ?? marking(fb, review, view.id, step.id)
  html = fill(html, 'walk', panes.walkHtml(views, view, step, !!s.panel, mark, own))
  const box = (key: string) => {
    if (key === 'draft') {
      const d = s.draft!
      const where = `Comment on ${linesLabel(rows.slice(d.first, d.last + 1))}`
      return boxed(key, editor('new', 'Comment', where, d.text, d.problem))
    }
    const c = fb.comments.find((x) => `c:${x.id}` === key)!
    return boxed(
      key,
      s.editing?.id === c.id
        ? editor(
            c.id,
            'Save',
            `Edit comment on ${linesLabel(c.code)}`,
            s.editing.text,
            s.editing.problem,
            false,
            repliesTo(fb, c),
          )
        : sheets.commentHtml(
            c,
            {
              open: true,
              confirming: s.confirming === c.id,
              sent: send.wasSent(fb, 'comments', c.id, c),
            },
            repliesTo(fb, c),
          ),
    )
  }
  if (notes.length && !instead) {
    html = fill(html, 'code-notes', notes.map((n) => box(n.key)).join(''))
    html = swap(html, '</body>', `${PLACE_NOTES}</body>`)
  }
  if (s.detached)
    html = fill(
      html,
      'drafts',
      `<div data-card="draft"><div class="note-in">${editor('new', 'Comment', 'Comment on app/payments/charge.py L23-24', 'Why a second attempt only?', 'These lines changed. Select lines again to move this comment to them.', true)}</div></div>`,
    )
  if (s.offer)
    html = swap(html, 'id="pick-button" hidden', 'id="pick-button" style="left:380px;top:190px"')
  if (s.view && s.view !== 'code') {
    html = swap(
      html,
      /<main id="review" class="review [^"]*">/,
      `<main id="review" class="review" hidden>`,
    )
    const id = `${s.view}-view`
    html = swap(html, new RegExp(`(id="${id}"[^>]*?)\\s+hidden`), `id="${id}"`)
    html = commentsSheet(html, stored, s)
  }
  if (s.outdated) {
    html = swap(html, 'class="dialog" id="outdated" hidden', 'class="dialog" id="outdated"')
    const n = `${lost.length} outdated comment${lost.length === 1 ? '' : 's'}`
    html = fill(html, 'outdated-title', `${n} on ${esc(baseName(path))}`)
    const cards = lost.map((c) => entry(c, stored, s, sheets.OUTDATED_ROWS))
    html = fill(html, 'outdated-list', cards.join(''))
  }
  if (s.sending) html = sendDialog(html, s.sending, fb, !!s.targets)
  if (s.focus)
    html = swap(
      html,
      '<body class="surface-tab"',
      `<body class="surface-tab" data-focus='${s.focus}'`,
    )
  return html
}

/** A comment with its code, in the Comments view and in the dialog of the outdated ones. */
function entry(c: Comment, { review }: Stored, s: Shown, rows?: number): string {
  const current = isCurrent(c, review)
  const there = review.files.some((f) => f.path === c.file && f.status !== 'deleted')
  const replies = repliesTo(s.feedback ?? none(), c)
  const marks = {
    open: current && there,
    confirming: s.confirming === c.id,
    sent: send.wasSent(s.feedback ?? none(), 'comments', c.id, c),
    current,
    rows,
  }
  const box =
    s.editing?.id === c.id
      ? editor(c.id, 'Save', whereOf(c), s.editing.text, s.editing.problem, false, replies)
      : ''
  return `<div data-card="c:${c.id}">${sheets.entryHtml(c, marks, box, replies)}</div>`
}

/** The Comments view, the way frontends/orca/ui/review.ts puts it together. */
function commentsSheet(shell: string, { review, rows }: Stored, s: Shown): string {
  const fb = s.feedback ?? none()
  const field = s.overall ?? {
    value: fb.overall,
    status: fb.overall ? ('saved' as const) : ('' as const),
    error: null,
  }
  let html = swap(
    shell,
    /(id="overall"[^>]*)><\/textarea>/,
    `id="overall" class="input" rows="3" placeholder="What you think of the change as a whole">${esc(field.value)}</textarea>`,
  )
  html = fill(
    html,
    'overall-state',
    sheets.statusHtml({ status: field.status, error: field.error ?? null }),
  )
  if (send.noteSent(fb)) html = fill(html, 'overall-sent', sheets.sentTag())
  const cards = byFile(fb.comments).flatMap(([file, comments]) => [
    `<div data-card="file">${sheets.fileGroupHtml(file)}</div>`,
    ...comments.map((c) => entry(c, { review, rows }, s)),
  ])
  return fill(html, 'comment-list', cards.join('') || `<div>${sheets.noCommentsHtml()}</div>`)
}

/** The sidebar's Tests tab, the way frontends/orca/ui/sidebar.ts puts it together. */
function testList(shell: string, { review }: Stored, s: Shown): string {
  const fb = s.feedback ?? none()
  const views = viewsOf(review)
  const open = s.open !== undefined ? s.open : createFolds().openTest(review.tests, fb.tests)
  const line = (html: string, id: string) => {
    const entry = fb.tests[id]
    const gone = !review.tests.some((t) => t.id === id)
    const status = open === id ? '' : s.unsaved?.test === id ? 'failed' : ''
    const slot = (name: string, inner: string) => {
      html = swap(html, `<span class="${name}"></span>`, `<span class="${name}">${inner}</span>`)
    }
    slot('fold-state', sheets.resultHtml(entry, review.diff, status, gone))
    slot('fold-problem', sheets.noteLostHtml(status))
    if (open !== id) return html
    html = swap(html, 'aria-expanded="false"', 'aria-expanded="true"')
    return swap(html, '<div class="fold-body" hidden>', '<div class="fold-body">')
  }
  const note = (html: string, id: string, entry: TestEntry) => {
    const failed = s.unsaved?.test === id ? s.unsaved.error : null
    if (entry.result !== 'fail' && !(entry.note && !review.tests.some((t) => t.id === id)))
      return html
    let out = swap(html, '<div class="test-note" hidden>', '<div class="test-note">')
    if (entry.result === 'fail')
      out = fillSlot(out, 'test-replies', repliesHtml(fb, 'test', id, entry.updated, new Date(NOW)))
    out = swap(out, '></textarea>', `>${esc(entry.note)}</textarea>`)
    return swap(
      out,
      '<p class="save-state" role="status"></p>',
      `<p class="save-state" role="status">${sheets.statusHtml({ status: failed ? 'failed' : 'saved', error: failed })}</p>`,
    )
  }
  const cards = review.tests.map((t, i) => {
    let html = line(sheets.testHtml(t, i + 1, review.overview.requirements, views), t.id)
    const entry = fb.tests[t.id]
    if (!entry) return html
    if (entry.result)
      html = swap(
        html,
        `data-act="${entry.result}" aria-pressed="false"`,
        `data-act="${entry.result}" aria-pressed="true"`,
      )
    if (entry.result && entry.diff !== review.diff)
      html = swap(html, '<span class="earlier" hidden>', '<span class="earlier">')
    return note(html, t.id, entry)
  })
  for (const [id, entry] of Object.entries(fb.tests))
    if (!review.tests.some((t) => t.id === id))
      cards.push(note(line(sheets.goneTestHtml(id, entry), id), id, entry))
  return fill(
    shell,
    'test-list',
    cards.map((c) => `<div>${c}</div>`).join('') || `<div>${sheets.noTestsHtml()}</div>`,
  )
}

/** About what the panel leaves the chart in a shot: the page has no script to measure it. */
const CHART_HEIGHT = 300

/** The sidebar's Classes tab, the way frontends/orca/ui/sidebar.ts puts it together. */
function classTab(shell: string, stored: Stored, s: Shown, width: number): string {
  const views = viewsOf(stored.review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  const now = s.classes ?? { is: 'ready', graph: demoClasses() }
  const instead = (html: string) => fill(shell, 'class-none', html)
  if (now.is === 'loading')
    return instead('<p class="class-wait"><span class="spinner"></span>Reading the classes</p>')
  if (now.is === 'error') return instead(errorHtml(now.error, 'retry'))
  const { graph } = now
  const lines = linesOf(step, stored.review.files, (f) => stored.rows[f.path])
  const room = width - 2 * EDGE.x
  const d: Drawing = {
    view,
    step,
    touched: touchedBy(graph, lines),
    scope: { all: false, tests: true },
    open: new Set(),
    file: null,
    at: null,
    room,
    ...s.chosen,
  }
  let html = shell
  if (graph.nodes.length) {
    html = fill(html, 'class-bar', scopeHtml(graph, d.scope))
    html = fill(html, 'class-step', classStepHtml(graph, d))
  }
  const chart = classesHtml(graph, d)
  if (!chart) return fill(html, 'class-none', noClassesHtml(graph, d))
  const [, w, h] = /style="width:([\d.]+)px;height:([\d.]+)px"/.exec(chart)!
  const frame: Frame = {
    box: { width, height: 600 },
    chart: { width: Number(w), height: Number(h) },
    corner: { width: 106, height: 40 },
  }
  const at = (s.place ?? home)(frame)
  const placed = `;transform:translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) scale(${at.scale})"`
  html = fill(html, 'class-chart', chart.replace(/(?<=height:[\d.]+px)"/, placed))
  return fill(html, 'class-keys', legendHtml(graph, d))
}

/** The sidebar showing `stored`, the way frontends/orca/ui/sidebar.ts puts it together. `width`: the window's. */
function sidebarPage(shell: string, stored: Stored, s: Shown, width: number): string {
  const { review } = stored
  const views = viewsOf(review)
  const view = views.find((v) => v.id === s.flow) ?? views[0]
  const step = view.steps.find((x) => x.id === s.step) ?? view.steps[0]
  const list = [listed(1, { id: review.id }), ...(s.newElsewhere ? [listed(2, { new: true })] : [])]
  const archived = s.archived ? list.splice(0, 1) : []
  let html = withHead(shell, headOf({ list, archived, requests: [], review }, 'review'), s.copied)
  if (s.archived) html = fill(html, 'archived', archive.archivedHtml())
  html = fill(
    html,
    'stale',
    staleHtml(s.stale ?? { is: 'same' }, { review, ...s.strip, refresh: false }),
  )
  html = swap(html, '<main class="app"', '<main class="app has-review"')
  html = swap(
    html,
    /<section class="panel"[^>]*? hidden(="")?>/,
    `<section class="panel ${panes.flowClass(view)}" id="panel" aria-label="Review">`,
  )
  if (s.error) html = fill(html, 'error-slot', errorHtml(s.error, 'dismiss'))
  if (s.failed) html = fill(html, 'failure', errorHtml(s.failed, 'dismiss'))
  html = fill(html, 'flow-total', String(review.flows.length))
  html = fill(
    html,
    'overview',
    panes.overviewHtml(review, views, (r) => !!s.opened || createFolds().isOpen(r), s.repo),
  )
  const fb = ranged(stored, s.feedback ?? none(), s.read)
  const own = stepMarks(fb, review, view.id, step.id)?.ranges
  const done = doneSteps(fb, review, views)
  html = fill(html, 'flow-list', panes.flowListHtml(views, view.id, done))
  html = fill(html, 'flow-head', panes.flowHeadHtml(view))
  html = fill(html, 'progress', panes.progressHtml(views, done, rangesDone(fb, review)))
  if (s.more)
    html = swap(
      html,
      '<button class="flow-more" id="flow-more" type="button" hidden>',
      `<button class="flow-more" id="flow-more" type="button">${panes.moreHtml(s.more)}`,
    )
  const room = width - 2 * EDGE.x
  const frame: Frame = {
    box: { width, height: CHART_HEIGHT },
    chart: layoutIn(view, room),
    corner: { width: 106, height: 40 },
  }
  const place = (s.place ?? home)(frame)
  html = fill(html, 'chart', panes.chartHtml(view, step.id, room, done.get(view.id), place))
  if (place.scale === 2) html = swap(html, 'data-zoom="in"', 'data-zoom="in" aria-disabled="true"')
  const mark = s.mark ?? marking(fb, review, view.id, step.id)
  html = fill(html, 'step', panes.stepHtml(view, step, review.files, filesOf(step)[0], mark, own))
  html = fill(html, 'chart-hint', panes.chartHintHtml(s.opening))
  if (s.opening) {
    html = swap(html, 'class="chart-frame"', 'class="chart-frame is-opening"')
    html = swap(
      html,
      /(?<=<span id="open-icon"[^>]*>)<svg.*?<\/svg>/,
      '<span class="spinner"></span>',
    )
  }
  html = fill(html, 'test-total', panes.testCount(testsDone(fb, review)))
  html = testList(html, stored, s)
  if (s.tab === 'classes') html = classTab(html, stored, s, width)
  if (s.tab && s.tab !== 'overview') {
    html = swap(
      html,
      /id="tab-overview"\s+aria-controls="overview"\s+aria-selected="true"/,
      'id="tab-overview" aria-controls="overview" aria-selected="false"',
    )
    html = swap(
      html,
      new RegExp(`id="tab-${s.tab}"\\s+aria-controls="${s.tab}"\\s+aria-selected="false"`),
      `id="tab-${s.tab}" aria-controls="${s.tab}" aria-selected="true"`,
    )
    html = swap(html, 'class="overview" id="overview"', 'class="overview" id="overview" hidden')
    html = swap(
      html,
      new RegExp(`(aria-labelledby="tab-${s.tab}") hidden`),
      `aria-labelledby="tab-${s.tab}"`,
    )
  }
  html = withSkill(html, s.skill)
  if (s.focus)
    html = swap(
      html,
      '<body class="surface-sidebar"',
      `<body class="surface-sidebar" data-focus='${s.focus}'`,
    )
  return html
}

/** The demo with a requirement that has a title and nothing else, and with no bullets. */
function withPlain(): Stored {
  const d = demo()
  const { overview } = d.review
  overview.built = []
  overview.requirements.push({
    id: 'AC9',
    title: 'Log each retry with the order it is for and the card it charges',
    status: 'later',
    flows: [],
  })
  return d
}

/** The demo with seven flows, some of them read in part. */
function manyFlows(): Stored {
  const d = demo()
  const { flows } = d.review
  const names = [
    'Settle the retried charge',
    'Tell the customer',
    'Refund a charge',
    LONG,
    'Export',
  ]
  const [first] = flows
  names.forEach((name, i) =>
    flows.push({ ...first, id: `more-${i}`, name, steps: first.steps.slice(0, 3 + (i % 3)) }),
  )
  return d
}

/** Marks on the first flow's steps, all of them, and on some of the next ones'. */
function someRead({ review }: Stored): Feedback {
  const feedback = none()
  review.flows.slice(0, 3).forEach((f, i) => {
    const read = f.steps.slice(0, i ? 2 : f.steps.length)
    feedback.reviewed[f.id] = Object.fromEntries(
      read.map((s) => [s.id, { diff: review.diff, at: MADE }]),
    )
  })
  return feedback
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

const chartStep = (id: string, kind: Step['kind'], label: string): Step => ({
  id,
  kind,
  label,
  change: 'changed',
  refs: [],
})

/** A flow with a long label on a diagonal line, which passes three rows beside their steps. */
function diagonal(): Stored {
  const d = demo()
  d.review.flows[0] = {
    ...d.review.flows[0],
    steps: [
      chartStep('a', 'decision', 'Is the kept review still current?'),
      chartStep('b', 'entry', 'Refresh'),
      chartStep('c', 'step', 'Read the changed code'),
      chartStep('d', 'step', 'Place the comments again'),
      chartStep('e', 'data', 'Keep the review and its rows'),
      chartStep('f', 'output', "Show the file's rows"),
      chartStep('g', 'output', 'Say what is outdated'),
      chartStep('h', 'output', 'Take the New mark'),
    ],
    edges: [
      ['a', 'c', 'no'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'e'],
      ['e', 'f'],
      ['e', 'g'],
      ['e', 'h'],
      ['a', 'f', 'yes, nothing was saved since'],
    ],
  }
  return d
}

/** A flow with long labels on two branches of a step and on the lines that lead on from them, which
 * join in one step, or lead to two each when they are `crossed`. */
function branches(crossed: boolean): Stored {
  const d = demo()
  d.review.flows[0] = {
    ...d.review.flows[0],
    steps: [
      chartStep('a', 'decision', 'Is there a review to show?'),
      chartStep('b', 'step', 'Read the review and its code'),
      chartStep('c', 'step', 'Offer to ask for a review'),
      chartStep('d', 'output', 'Show the page'),
      ...(crossed ? [chartStep('e', 'output', 'Show the error')] : []),
    ],
    edges: [
      ['a', 'b', 'the store has the review'],
      ['a', 'c', 'no review is stored yet'],
      ['b', 'd', 'its rows were read'],
      ['c', 'd', 'an agent can take the request'],
      ...(crossed
        ? ([
            ['b', 'e', 'the database is locked'],
            ['c', 'e', 'no agent is installed'],
          ] as Edge[])
        : []),
    ],
  }
  return d
}

/** A flow with long labels on a skip and on a loop, which run over the same rows or `apart`. */
function labelled(skip: string, loop: string, apart = false): Stored {
  const d = demo()
  d.review.flows[0] = {
    ...d.review.flows[0],
    steps: [
      chartStep('a', 'decision', 'Is the kept review still current?'),
      chartStep('b', 'step', 'Read the review and its code'),
      chartStep('c', 'data', 'Keep the review and its rows'),
      chartStep('d', 'output', "Show the file's rows"),
      chartStep('e', 'step', 'Pick another file'),
    ],
    edges: [
      ['a', 'b', 'no'],
      ['b', 'c'],
      ['c', 'd'],
      apart ? ['a', 'c', skip] : ['a', 'd', skip],
      ['d', 'e'],
      ['e', apart ? 'd' : 'b', loop],
    ],
  }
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
  const path = `app/${'a_longOnesfolder_name/'.repeat(4)}${LONG.replace(/\W+/g, '_')}.py`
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
    const of = (selected: string, picked: Range | null = null) =>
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
          picked,
        },
        0,
        4,
      )
    return `<div class="code is-focused flow-${color}" style="position:relative;overflow:hidden">${of('a')}${of('a', [0, 2])}${color ? '' : of('b')}</div>`
  }).join('')
}

const CHARGE = 'app/payments/charge.py'
/** When everything of the demo's reviewer was made. */
const MADE = '2026-01-31T09:30:00.000Z'
/** Comments, results and marks on the demo review. */
function answers(stored: Stored, long = false): Feedback {
  const { review, rows } = stored
  const note = (id: string, file: string, from: number, to: number, text: string): Comment => {
    const code = rows[file].slice(from, to + 1)
    const now = code.map((r) => r[2]).filter((n): n is number => n !== null)
    const lines = now.length ? now : code.map((r) => r[1]!)
    return {
      id,
      diff: review.diff,
      file,
      side: now.length ? 'new' : 'old',
      lines: [lines[0], lines[lines.length - 1]],
      code,
      context: 'Declined card at checkout › charge(): paid or declined?',
      text,
      created: MADE,
      updated: MADE,
    }
  }
  const earlier = {
    ...note('earlier', CHARGE, 11, 12, 'The old call had no key: was a double charge possible?'),
    diff: '0'.repeat(16),
  }
  const at = (diff = review.diff) => ({ diff, at: MADE })
  return {
    overall: long ? `${LONG}\n\n${LONG} ${LONG}` : 'The retry reads well. One question below.',
    overallUpdated: MADE,
    sends: [],
    comments: [
      note(
        'a',
        CHARGE,
        24,
        25,
        long
          ? `${LONG}\n\n${'A long sentence that wraps over several lines. '.repeat(8)}`
          : 'Why is the key fixed?\nA retry would reuse it.',
      ),
      note('b', CHARGE, 28, 30, 'What happens when the worker is down?'),
      earlier,
      note('c', 'app/api/checkout.py', 0, 1, 'Fine as it is.'),
    ],
    tests: {},
    reviewed: {
      checkout: Object.fromEntries(
        review.flows[0].steps.slice(0, 3).map((x) => [x.id, at()] as const),
      ),
    },
  }
}
function results(stored: Stored): Record<string, TestEntry> {
  const { diff } = stored.review
  const of = (result: TestEntry['result'], note = '', made = diff, title?: string) => ({
    result,
    note,
    title,
    diff: made,
    updated: MADE,
  })
  return {
    soft: of('fail', 'The order stayed unpaid and no retry was queued.\nThe log shows nothing.'),
    'retry-ok': of('pass', '', '0'.repeat(16)),
    hard: of('pass'),
    gone: of('fail', 'It charged twice.', diff, 'A refund goes back to the card'),
  }
}

/** Opens the dialog that sends to an agent, the way frontends/orca/ui/review.ts draws it. */
function sendDialog(shell: string, s: send.Sending, fb: Feedback, open: boolean): string {
  let html = swap(shell, 'class="dialog" id="send" hidden', 'class="dialog" id="send"')
  if (s.sent) {
    html = fill(html, 'send-body', `<div>${target.receiptHtml(s.sent)}</div>`)
    return fill(html, 'send-foot', target.receiptFootHtml())
  }
  const parts = send
    .sendParts(s, send.doubtful(fb), 0)
    .map(({ key, html: part }) =>
      key === 'extra' ? swap(part, '></textarea>', `>${esc(s.extra)}</textarea>`) : part,
    )
  html = fill(html, 'send-body', parts.map((p) => `<div>${p}</div>`).join(''))
  html = fill(html, 'send-foot', target.footHtml('Ctrl', send.canSend(s), s.busy))
  if (!open || !s.picker) return html
  const menu = target.pickerMenu(s.picker, { pick: () => {}, surface: () => {} })
  const pop = `<div class="menu-pop" style="left:50%;top:210px;width:440px;translate:-50%">${menuListHtml('target', menu, 1)}${menu.footer ? menuFooterHtml(menu.footer) : ''}${menuNoteHtml(menu.note)}</div>`
  return swap(html, '<div class="menu-sr" id="said"', `${pop}<div class="menu-sr" id="said"`)
}

/** The tab's states of sending: the button, the dialog, the agent and what was sent. */
function sendStates(shell: string): TabState[] {
  const one = { flow: 'checkout', step: 'charge', file: CHARGE }
  const stored = demo()
  const fresh: Feedback = { ...answers(stored), tests: results(stored) }
  const to = {
    kind: 'chat' as const,
    chat: 'one',
    label: 'Retry soft declines at checkout',
  }
  const sentAs = (outcome: Send['outcome']): Send => ({
    id: 's-1',
    at: MADE,
    outcome,
    to,
    comments: { a: MADE, b: MADE, earlier: MADE },
    tests: { soft: MADE },
    overall: MADE,
  })
  const after = { ...fresh, sends: [sentAs('delivered')] }
  const done = {
    ...fresh,
    sends: [
      sentAs('delivered'),
      { ...sentAs('delivered'), comments: { c: MADE }, tests: { gone: MADE } },
    ],
  }
  const at = { workspaceId: 'w', workspace: 'demo' }
  const chat = (key: string, label: string, more: object = {}): Target => ({
    kind: 'chat',
    key,
    sessionId: key,
    agent: 'claude',
    state: 'idle',
    label,
    ...at,
    ...more,
  })
  const agent = (id: string, name: string): Target => ({
    kind: 'new',
    key: `new:${id}`,
    agent: id,
    agentName: name,
    label: `New ${name} agent`,
    ...at,
  })
  const got: TargetsResult = {
    targets: [
      chat('one', 'Retry soft declines at checkout', { wrote: true }),
      chat('two', 'Look into the flaky payment tests', { state: 'working' }),
      agent('claude', 'Claude'),
      agent('gemini', 'Gemini'),
    ],
    chatError: null,
    surface: 'chat',
    agent: 'claude',
    canChat: true,
    terminals: true,
  }
  const picker = target.pickerOf(got)
  const text = (n: number) =>
    `Please work through my code review of the uncommitted changes in \`/home/me/demo\` (branch \`feature/retry\`). Each comment is pinned to a file and a line range (new-side line numbers; "old" means removed lines), with the code I selected.\n\nFor each comment, either:\n- address it: make the change, then say in one line what you changed; or\n- reply to it: explain why the code should stay as it is, or ask what you need to know.\n\nAnswer per comment, by its number. Change only what the comments ask for.\n\nBelow: ${n} comment${n === 1 ? '' : 's'} and 1 failed check.\n\n---\n\n### 1. \`${CHARGE}\` L23-24\n_Flow: Declined card at checkout › charge(): paid or declined?_\n\n\`\`\`python\n   23 +     if result.soft:\n   24 +         schedule_retry(order)\n\`\`\`\n\n**Comment:** Why is the key fixed?\n`
  const view = (n: number, note = true) => ({
    key: `k${n}`,
    text: text(n),
    comments: n,
    tests: 1,
    note,
  })
  const doc: SendDocument = {
    send: 's-1f0c9a2b7d3e4f50',
    prompt:
      'Flow review fr-12: run ~/.local/share/flow-review/bin/flow-review feedback fr-12 --send s-1f0c9a2b7d3e4f50 and work through what it prints, as "Work through the comments" in ~/.local/share/flow-review/bin/flow-review guide says.',
    new: view(4),
    all: view(4),
  }
  const second = { ...doc, new: { ...view(1, false), key: 'n' } }
  const nothing = { ...doc, new: { key: '', text: '', comments: 0, tests: 0, note: false } }
  const base: send.Sending = {
    root: '/demo',
    id: stored.review.id,
    loading: false,
    busy: false,
    doc,
    scope: 'new',
    picker,
    extra: '',
    error: '',
    changed: false,
    sent: null,
  }
  const started = { ...picker, choice: 'new:claude' }
  const wide = { width: 1130, height: 880 }
  const narrow = { width: 680, height: 760 }
  const small = { width: 400, height: 700 }
  const tab = (name: string, key: string, s: Shown, size = wide, of = stored): TabState => ({
    name: `review-${name}`,
    ...size,
    key,
    html: tabPage(shell, of, { feedback: fresh, ...one, ...s }),
  })
  const dialog = (name: string, key: string, s: Partial<send.Sending>, size = wide, more = {}) =>
    tab(`send-${name}`, key, { sending: { ...base, ...s }, ...more }, size)
  const receipt = (name: string, key: string, sent: Partial<Sent>) =>
    dialog(`receipt-${name}`, key, {
      sent: { target: got.targets[0], delivery: 'delivered', ...sent },
    })
  const claude = got.targets[2]
  const states: [string, AgentResult][] = [
    ['working', { state: 'working', show: false }],
    ['needs-you', { state: 'needs-you', show: true }],
    ['finished', { state: 'finished', show: false }],
    ['starting', { state: 'starting', show: true }],
    ['closed', { state: 'closed', show: false }],
    ['unknown', { state: 'unknown', show: false }],
  ]
  return [
    tab('send-none', 'data-action="send"', { feedback: none() }),
    tab('send-some', '<span class="n">7</span>', {}),
    tab('send-focus', 'data-focus', { focus: '[data-action="send"]' }),
    tab(
      'send-button-narrow',
      'class="head-agent"',
      { feedback: after, agent: states[1][1] },
      narrow,
    ),
    tab('send-button-small', 'class="head-agent"', { feedback: after, agent: states[1][1] }, small),
    tab(
      'send-button-long',
      'class="head-agent"',
      {
        feedback: { ...longComments(), sends: [sentAs('delivered')] },
        agent: states[1][1],
        file: undefined,
        step: 'step',
        flow: undefined,
      },
      small,
      long(),
    ),
    ...states.map(([name, agent]) =>
      tab(`agent-${name}`, `data-state="${name}"`, { feedback: after, agent }),
    ),
    ...[wide, narrow, small].map((size) =>
      tab(
        `agent-page-${size.width}`,
        'is-page',
        {
          feedback: {
            ...after,
            sends: [
              {
                ...sentAs('delivered'),
                to: { kind: 'page', label: 'the agent of the pasted prompt' },
              },
            ],
          },
          panel: size !== wide,
        },
        size,
      ),
    ),
    tab('agent-focus', 'data-focus', {
      feedback: done,
      agent: states[1][1],
      focus: '[data-action="agent"]',
    }),
    tab('sent-code', 'is-sent', { feedback: after, agent: states[0][1] }),
    tab('sent-comments', 'is-sent', {
      feedback: after,
      agent: states[2][1],
      view: 'comments',
    }),
    tab('sent-small', 'is-sent', { feedback: after, view: 'comments', agent: states[0][1] }, small),
    dialog('loading', 'aria-busy="true"', { loading: true, doc: null, picker: null }),
    dialog('chat', 'wrote this review', {}),
    dialog('menu', 'class="menu-pop"', {}, wide, { targets: true }),
    dialog('new-agent', 'New Claude agent', {
      picker: started,
      extra: 'Start with the failed test.',
    }),
    dialog('terminal', 'Opens in a terminal', {
      picker: { ...started, surface: 'terminal', canChat: false },
    }),
    dialog('no-target', 'No agent to send to', {
      picker: { ...picker, targets: [], choice: '', chatError: null },
    }),
    dialog('new', 'aria-pressed="true"', { doc: second }, wide, { feedback: after }),
    dialog('all', 'sent before', { doc: second, scope: 'all' }, wide, { feedback: after }),
    dialog('nothing-new', 'Nothing is new', { doc: nothing }, wide, { feedback: after }),
    dialog('long', LONG.slice(0, 20), {
      doc: {
        ...doc,
        new: { ...doc.new, text: `${doc.new.text}\n${`${LONG.replace(/ /g, '_')}\n`.repeat(40)}` },
      },
      picker: { ...picker, targets: [chat('one', LONG, { wrote: true })] },
      extra: `${LONG}\n`.repeat(12),
    }),
    dialog('busy', 'class="spinner"', { busy: true, picker: started }),
    dialog('error', 'role="alert"', {
      error: 'That chat is closed or waits on you now. Nothing was sent: pick again.',
    }),
    dialog('failed', 'data-action="retry"', {
      doc: null,
      picker: null,
      error: 'another command held the store for 30s; nothing was changed, try again',
    }),
    dialog('changed', 'Nothing was sent: the comments changed', { changed: true }),
    dialog('doubtful', 'may have arrived', {}, wide, {
      feedback: { ...fresh, sends: [sentAs('unknown')] },
      agent: states[5][1],
    }),
    dialog('small', 'wrote this review', { doc: second }, small, { feedback: after }),
    dialog('low', 'wrote this review', {}, { width: 680, height: 420 }),
    receipt('chat', 'Sent to', {}),
    receipt('terminal', 'Started', { target: claude, delivery: 'pending', surface: 'terminal' }),
    receipt('unknown', 'may have reached', {
      delivery: 'unknown',
      note: 'Orca did not answer in time.',
    }),
    receipt('undelivered', 'without the prompt', {
      target: claude,
      delivery: 'not-delivered',
      surface: 'terminal',
      why: 'Chat is not available for Claude here',
    }),
  ]
}

const CHAT = { kind: 'chat' as const, chat: 'one', label: 'Retry soft declines at checkout' }
/** A send of the demo's comments, and what the agents answered: each kind of reply, one to an earlier
 * version, one with no send, and one that an agent of a pasted prompt gave. */
function replied(fb: Feedback, long = false): Feedback {
  const sent = (id: string, to: Send['to']): Send => ({
    id,
    at: MADE,
    outcome: 'delivered',
    to,
    comments: {},
    tests: {},
  })
  const reply = (
    to: { comment: string } | { test: string },
    status: Reply['status'],
    text: string,
    more: Partial<Pick<Reply, 'of' | 'send' | 'at'>> = {},
  ): Reply => ({
    ...to,
    status,
    text,
    of: MADE,
    at: '2026-01-31T10:12:00.000Z',
    send: 's-1',
    ...more,
  })
  const first = { of: '2026-01-30T16:00:00.000Z', at: '2026-01-30T16:20:00.000Z' }
  return {
    ...fb,
    sends: [
      sent('s-2', { kind: 'page', label: 'the agent of the pasted prompt' }),
      sent('s-1', long ? { ...CHAT, label: LONG } : CHAT),
    ],
    replies: [
      reply(
        { comment: 'a' },
        'question',
        'Should a second click on Pay count as a new attempt?',
        first,
      ),
      reply(
        { comment: 'a' },
        'fixed',
        long
          ? `${LONG} ${'The key is made per attempt now, so that a retry never reuses it. '.repeat(8)}`
          : 'The key now holds the attempt: `order.id` and `attempt.number`.',
      ),
      reply(
        { comment: 'b' },
        'replied',
        'The job stays in the queue, and the worker takes it later.',
        {
          send: 's-2',
        },
      ),
      reply({ comment: 'earlier' }, 'replied', 'No: the gateway refused a second charge.', {
        send: undefined,
      }),
      reply(
        { test: 'soft' },
        'question',
        'Which card did you use? `4000 0341` queues a retry here.',
        first,
      ),
      reply(
        { test: 'soft' },
        'fixed',
        long
          ? `${LONG} ${'The worker read another queue. '.repeat(12)}`
          : 'The worker read another queue. It takes `payments` now.',
      ),
      reply({ test: 'gone' }, 'replied', 'The test it belonged to is gone.'),
    ],
  }
}

/** The tab's states of what the reviewer adds. */
function reviewerStates(shell: string): TabState[] {
  const wide = { width: 1130, height: 880 }
  const one = { flow: 'checkout', step: 'charge', file: CHARGE }
  const fb = answers(demo())
  const tab = (
    name: string,
    key: string,
    s: Shown,
    size: { width: number; height: number } = wide,
    stored = demo(),
  ): TabState => ({
    name: `review-${name}`,
    ...size,
    key,
    html: tabPage(shell, stored, s),
  })
  const comments = { view: 'comments' as const }
  const draft = { first: 24, last: 25, text: 'Why is the key fixed?' }
  const small = { width: 440, height: 760 }
  const narrow = { width: 680, height: 760 }
  const soft = { flow: 'checkout', step: 'soft', file: CHARGE }
  return [
    tab('comment', 'class="note-body"', { ...one, feedback: fb }),
    tab('comment-focus', 'data-focus', {
      ...one,
      feedback: fb,
      focus: '.code-note [data-act="edit"]',
    }),
    tab('replies', 'tag is-question', { ...one, feedback: replied(fb) }),
    tab(
      'replies-small',
      'To an earlier version',
      { ...one, feedback: replied(fb), panel: true },
      { width: 440, height: 1180 },
    ),
    tab(
      'replies-long',
      'tag is-fixed',
      { ...one, feedback: replied(fb, true) },
      { width: 680, height: 1180 },
    ),
    tab('replies-editing', 'data-draft="a"', {
      ...one,
      feedback: replied(fb),
      editing: { id: 'a', text: 'Why is the key fixed?' },
    }),
    tab('replies-comments', 'tag is-replied', { ...comments, feedback: replied(fb) }),
    tab(
      'replies-comments-small',
      'tag is-replied',
      { ...comments, feedback: replied(fb, true) },
      small,
    ),
    tab('replies-outdated', 'An agent', { ...one, feedback: replied(fb), outdated: true }),
    tab('composer', 'data-draft="new"', { ...one, draft, focus: '[data-draft="new"]' }),
    tab('composer-empty', 'data-act="save" disabled', {
      ...one,
      draft: { ...draft, text: '' },
    }),
    tab('led', 'is-led', { ...one, file: 'app/orders/models.py', led: 0 }),
    tab('selected', 'row add held chosen picked', { ...one, picked: [23, 27] }),
    tab('selected-text', 'id="pick-button" style', { ...one, offer: true }),
    tab('editing', 'data-draft="a"', {
      ...one,
      feedback: fb,
      editing: { id: 'a', text: 'Why is the key fixed?' },
    }),
    tab('delete', 'Delete this comment?', { ...one, feedback: fb, confirming: 'a' }),
    tab('save-failed', 'Not saved', {
      ...one,
      draft: {
        ...draft,
        problem:
          'Not saved: another command held the store for 30s; nothing was changed, try again',
      },
    }),
    tab('draft-detached', 'These lines changed', { ...one, detached: true }),
    tab('comment-narrow', 'class="note-body"', { ...one, feedback: fb, panel: true }, narrow),
    tab('comment-small', 'class="note-body"', { ...one, feedback: fb, panel: true }, small),
    tab('composer-small', 'data-draft="new"', { ...one, draft, panel: true }, small),
    tab(
      'comment-long',
      'class="note-body"',
      { step: 'step', feedback: longComments(), panel: true },
      small,
      long(),
    ),
    tab('mark', 'aria-pressed="true"', { ...one, feedback: fb }),
    tab('mark-earlier', 'Reviewed on an earlier version', {
      ...one,
      mark: 'earlier',
      panel: true,
    }),
    tab('mark-narrow', 'aria-pressed="true"', { ...one, feedback: fb, panel: true }, narrow),
    tab('mark-small', 'on an earlier', { ...one, mark: 'earlier', panel: true }, small),
    tab('ranges-none', 'aria-checked="false"', { ...soft, panel: true }),
    tab('ranges-part', 'aria-pressed="mixed"', { ...soft, read: { soft: [0] }, panel: true }),
    tab('ranges-done', 'aria-checked="true"', { ...soft, read: { soft: [0, 1] } }),
    tab('ranges-failed', 'held the store', { ...soft, failed: HELD_STORE }),
    tab('ranges-focus', 'data-focus', { ...soft, focus: '.bar .tick' }),
    tab('ranges-many', 'data-check="4"', { ...one, read: { charge: [0, 2] } }, wide, manyRanges()),
    ...[narrow, small].map((size) =>
      tab(
        `ranges-${size.width}`,
        'aria-checked="mixed"',
        { ...one, read: { charge: [0, 2] }, panel: true },
        size,
        manyRanges(),
      ),
    ),
    tab(
      'ranges-files',
      'show-files',
      { ...one, read: { charge: [0, 2] }, cls: 'show-files' },
      narrow,
      manyRanges(),
    ),
    tab('comments', 'is-outdated', { ...comments, feedback: fb }),
    tab('comments-empty', 'No comments yet', comments),
    tab('comments-editing', 'data-draft="a"', {
      ...comments,
      feedback: fb,
      editing: { id: 'a', text: 'Why?', problem: 'Not saved: that comment was removed' },
    }),
    tab('comments-delete', 'Delete this comment?', { ...comments, feedback: fb, confirming: 'b' }),
    tab('comments-failed', 'save-failed', {
      ...comments,
      feedback: fb,
      overall: {
        value: 'Kept text',
        status: 'failed',
        error: 'another command held the store for 30s; nothing was changed, try again',
      },
    }),
    tab('comments-long', 'class="snips"', { ...comments, feedback: longComments() }, wide, long()),
    tab('comments-narrow', 'class="snips"', { ...comments, feedback: fb }, narrow),
    tab(
      'comments-small',
      'class="snips"',
      { ...comments, feedback: longComments() },
      small,
      long(),
    ),
  ]
}
/** The demo with a step of many ranges, in files with short and long paths. */
function manyRanges(): Stored {
  const d = long()
  const { path } = d.review.files[0]
  const { flows } = demo().review
  const old = d.review.files.find((f) => f.status === 'deleted')!
  d.rows[old.path] = [1, 2, 3].map((n): Row => ['-', n, null, `gone ${n}`])
  flows[0].steps[1].refs = [
    ...[1, 5, 9, 14, 18, 23].map((n) => ({
      file: CHARGE,
      lines: [n, n + 1] as [number, number],
      side: 'new' as const,
    })),
    { file: path, lines: [1, 5], side: 'new' },
    { file: old.path, lines: [1, 3], side: 'old' },
  ]
  d.review.flows = flows
  return d
}
const HELD_STORE = 'another command held the store for 30s; nothing was changed, try again'

/** The demo after its code changed: the second reference of a step and a comment lost their lines. */
function withOutdated(stored = demo()): Stored {
  const { flows } = stored.review
  const refs = flows[0].steps[1].refs
  flows[0].steps[1].refs = [
    ...refs,
    { file: CHARGE, lines: [5, 9], side: 'new', diff: '0'.repeat(16) },
    { file: 'app/payments/gateway.py', lines: [3, 3], side: 'old', diff: '0'.repeat(16) },
  ]
  return stored
}
/** The long review with every reference of its steps outdated but the first. */
function longOutdated(): Stored {
  const d = long()
  for (const s of d.review.flows[0].steps)
    s.refs = s.refs.map((r, i) =>
      i ? { ...r, file: d.review.files[0].path, diff: '0'.repeat(16) } : r,
    )
  return d
}

/** The tab's states once the code has changed, before a refresh and after it. */
function changedStates(shell: string): TabState[] {
  const wide = { width: 1130, height: 880 }
  const small = { width: 440, height: 760 }
  const narrow = { width: 680, height: 760 }
  const tab = (
    name: string,
    key: string,
    s: Shown,
    size: { width: number; height: number } = wide,
    stored = withOutdated(),
  ): TabState => ({ name: `review-${name}`, ...size, key, html: tabPage(shell, stored, s) })
  const step = demo().review.flows[0].steps[1].id
  const one = { flow: 'checkout', step, file: CHARGE }
  const comments = { view: 'comments' as const }
  const base = answers(demo())
  const extra = base.comments.find((c) => c.id === 'earlier')!
  const more: Comment = {
    ...extra,
    id: 'earlier-long',
    text: 'Should this be a setting?\nThe shops ask for other delays.',
    code: demo().rows[CHARGE].slice(0, 24),
    lines: [1, 20],
  }
  const fb = { ...base, comments: [...base.comments, more] }
  const longOnes = longComments()
  const lostLong = {
    ...longOnes,
    comments: longOnes.comments.map((c, i) => (i ? c : { ...c, diff: '0'.repeat(16) })),
  }
  const changed: Stale = { is: 'changed' }
  const busy: Stale = { is: 'refreshing' }
  const gone =
    'the commit review fr-12 compares with, 4f2a91c07d3e, is not in /home/me/work/shop any more'
  const failed: Stale = { is: 'failed', error: gone }
  const editing = { id: 'earlier', text: 'Was a double charge possible?' }
  const dialog = { ...one, feedback: fb, outdated: true }
  const update = updateStates(
    'review',
    demo().review,
    (review, s) =>
      tabPage(shell, { ...demo(), review: { ...demo().review, ...review } }, { ...one, ...s }),
    [wide, small],
  )
  return [
    ...update,
    tab('changed', 'has changed since', { ...one, feedback: fb, stale: changed }),
    tab('changed-comments', 'has changed since', { ...comments, feedback: fb, stale: changed }),
    tab('changed-focus', 'data-focus', {
      ...one,
      stale: changed,
      focus: '[data-action="refresh"]',
    }),
    tab('changed-small', 'has changed since', { ...one, feedback: fb, stale: changed }, small),
    tab('refreshing', 'class="spinner"', { ...one, feedback: fb, stale: busy }),
    tab('refreshing-comments', 'class="spinner"', { ...comments, feedback: fb, stale: busy }),
    tab('refresh-failed', 'Not refreshed', { ...one, feedback: fb, stale: failed }),
    tab('refresh-failed-comments', 'Not refreshed', { ...comments, stale: failed }),
    tab('refresh-failed-small', 'Not refreshed', { ...one, feedback: fb, stale: failed }, small),
    tab('outdated', '2 outdated', { ...one, feedback: fb, panel: true }),
    tab('outdated-focus', 'data-focus', {
      ...one,
      feedback: fb,
      focus: '[data-action="outdated"]',
    }),
    tab('outdated-narrow', '2 outdated', { ...one, feedback: fb, panel: true }, narrow),
    tab('outdated-small', '2 outdated', { ...one, feedback: fb, panel: true }, small),
    tab(
      'outdated-long',
      '1 outdated',
      { step: 'step', feedback: lostLong, panel: true },
      wide,
      longOutdated(),
    ),
    tab(
      'outdated-long-small',
      '1 outdated',
      { step: 'step', feedback: lostLong, panel: true },
      small,
      longOutdated(),
    ),
    tab('outdated-dialog', 'aria-modal', dialog),
    tab('outdated-dialog-edit', 'data-draft="earlier"', {
      ...dialog,
      editing,
      focus: '[data-draft="earlier"]',
    }),
    tab('outdated-dialog-delete', 'Delete this comment?', { ...dialog, confirming: 'earlier' }),
    tab('outdated-dialog-small', 'aria-modal', dialog, small),
    tab(
      'outdated-dialog-long',
      'aria-modal',
      { step: 'step', feedback: lostLong, outdated: true },
      small,
      longOutdated(),
    ),
    tab('outdated-comments', 'was L', { ...comments, feedback: fb }),
    tab('outdated-comments-small', 'was L', { ...comments, feedback: lostLong }, small, long()),
  ]
}

/** Long comments on the long review's file. */
function longComments(): Feedback {
  const d = long()
  const path = d.review.files[0].path
  d.rows['app/payments/charge.py'] = d.rows[path]
  const fb = answers({ ...d, rows: { ...d.rows, [CHARGE]: demo().rows[CHARGE] } }, true)
  const code = d.rows[path].slice(1, 3)
  return {
    ...fb,
    comments: fb.comments.map((c, i) =>
      i ? c : { ...c, file: path, code, lines: [2, 3], context: `${LONG} › ${LONG}` },
    ),
  }
}

/** Row `n` of a list of reviews. */
function listed(n: number, more: Partial<ListedReview> = {}): ListedReview {
  const titles = [
    'Refund webhooks: ignore repeats',
    'Checkout: retry soft declines once',
    'Cart totals round per line',
    'Invoices keep their number after a void',
    'Search: match accents either way',
    'Exports run in the background',
    'Sessions end on every device',
    'Coupons stack in one order',
  ]
  return {
    id: `fr-${15 - n}`,
    root: '/w',
    title: titles[(n - 1) % titles.length],
    branch: `shop-${40 + n}`,
    base: { ref: 'HEAD', commit: null },
    diff: '0123456789abcdef',
    updated: new Date(
      Date.parse(NOW) - [0, 2, 30, 100, 200, 400, 600, 900][n - 1] * 3600_000,
    ).toISOString(),
    comments: 0,
    new: false,
    ...more,
  }
}
const LONG_REPO = 'vendor/' + 'a-repository-with-a-very-long-name-'.repeat(2) + 'end'
const NOW = '2026-01-31T12:00:00.000Z'
const waiting = (n: number, base = 'HEAD', label = 'New Claude agent'): ListedRequest => ({
  id: `r-000000000000000${n}`,
  root: '/w',
  base,
  at: NOW,
  to: { kind: 'chat', label },
})

/** The list of reviews: several, each state of an agent, being written, and long texts. */
function listStates(shell: string): TabState[] {
  const sent = { id: 's-1', at: NOW, to: { kind: 'chat' as const } }
  const page = (
    name: string,
    key: string,
    list: ListedReview[],
    requests: ListedRequest[],
    board: Partial<BoardResult>,
    width: number,
    changed: string[] = [],
    height = 640,
  ): TabState => {
    let html = withHead(shell, headOf({ list, archived: [], requests, review: null }, 'list'))
    html = fill(
      html,
      'reviews',
      listHtml(
        { list, archived: [], requests },
        { reviews: {}, requests: {}, ...board },
        new Set(changed),
        new Date(NOW),
      ),
    )
    return { name: `sidebar-list-${name}`, width, height, key, html: withSkill(html) }
  }
  const several = [
    listed(1, { new: true }),
    listed(2, { comments: 3, send: sent }),
    listed(3, { comments: 1 }),
  ]
  const states = ['working', 'needs-you', 'finished', 'starting', 'closed', 'unknown'] as const
  const each = states.map((_, i) => listed(i + 2, { send: sent }))
  const long = 'A very long title of a review that says everything it changes, and then some more'
  const updating = (w: number) => {
    const { list, requests, board, key } = updateRows((n) => listed(n))
    return page(`updating-${w}`, key, list, requests, board, w, [list[2].id])
  }
  return [280, 440, 600].flatMap((w) => [
    page(
      `repos-${w}`,
      'red-backend',
      [
        listed(1, { repo: 'red-backend', new: true }),
        listed(2, { repo: LONG_REPO, comments: 3, send: sent }),
        listed(3),
      ],
      [{ ...waiting(1, 'origin/epic/mapping-v2'), repo: 'redstone' }],
      { requests: { [waiting(1).id]: 'working' } },
      w,
      [listed(2).id],
    ),
    page(
      `several-${w}`,
      'class="rv-new"',
      several,
      [],
      { reviews: { [several[1].id]: 'needs-you' } },
      w,
      [several[1].id],
    ),
    page(
      `agents-${w}`,
      'data-state="closed"',
      each,
      [],
      { reviews: Object.fromEntries(each.map((r, i) => [r.id, states[i]])) },
      w,
    ),
    page(
      `writing-${w}`,
      'Writing a review',
      [listed(3)],
      [waiting(1), waiting(2, 'main', 'Fix the retries'), waiting(3), waiting(4)],
      {
        requests: {
          [waiting(1).id]: 'working',
          [waiting(2).id]: 'needs-you',
          [waiting(3).id]: 'starting',
          [waiting(4).id]: 'unknown',
        },
      },
      w,
    ),
    updating(w),
    page(
      `page-and-range-${w}`,
      'is-page',
      [
        listed(1, { send: { ...sent, to: { kind: 'page' } } }),
        listed(2, { send: { ...sent, to: { kind: 'page' } }, title: long, comments: 3 }),
      ],
      [{ ...waiting(1, 'v2026.1'), head: 'release/2026-01-a-branch-with-a-very-long-name' }],
      { requests: { [waiting(1).id]: 'working' } },
      w,
    ),
    page(
      `ended-${w}`,
      'No review was saved',
      [],
      [waiting(1, 'release/2026-01-a-branch-with-a-very-long-name', long)],
      { requests: { [waiting(1).id]: 'ended' } },
      w,
    ),
    page(
      `long-${w}`,
      'class="rv-new"',
      [
        listed(1, { title: long, new: true, branch: 'feature/' + 'long-branch-name-'.repeat(5) }),
        listed(2, { title: long, comments: 120, send: sent, branch: 'feature/' + 'x'.repeat(60) }),
      ],
      [],
      { reviews: { [listed(2).id]: 'needs-you' } },
      w,
      [listed(2).id],
    ),
  ])
}

/** Archiving and deleting: the menu, the notice with Undo, the archive, and the question. */
function archiveStates(shell: string, state: SidebarState): TabState[] {
  const long = 'A very long title of a review that says everything it changes, and then some more'
  const rows = [listed(1, { new: true }), listed(2, { comments: 3 }), listed(3, { comments: 1 })]
  const kept = [
    listed(4, { comments: 12, branch: 'feature/' + 'long-branch-name-'.repeat(5) }),
    listed(5, { title: long, repo: LONG_REPO }),
    listed(6),
  ]
  const now = new Date(NOW)
  const none: BoardResult = { reviews: {}, requests: {} }
  const page = (
    name: string,
    key: string,
    w: number,
    s: {
      list?: ListedReview[]
      archived?: ListedReview[]
      view?: 'list' | 'archive'
      undo?: string
      focus?: string
      deleting?: Partial<archive.Deleting>
      menu?: { title: string; archived?: boolean; top: number }
      height?: number
      scroll?: number
    },
  ): TabState & { scroll?: number } => {
    const { list = rows, archived = kept, view = 'list' } = s
    let html = withHead(shell, headOf({ list, archived, requests: [], review: null }, view))
    html = fill(
      html,
      'reviews',
      view === 'archive'
        ? archiveHtml({ archived }, now)
        : (list.length ? '' : noneHtml(archived.length)) +
            listHtml({ list, archived, requests: [] }, none, new Set(), now),
    )
    if (s.undo) html = fill(html, 'undo', archive.undoHtml(s.undo))
    if (s.menu) html = withMenu(html, s.menu.title, !!s.menu.archived, s.menu.top)
    if (s.deleting) html = withQuestion(html, s.deleting)
    if (s.focus)
      html = swap(
        html,
        '<body class="surface-sidebar"',
        `<body class="surface-sidebar" data-focus='${s.focus}'`,
      )
    return {
      name: `sidebar-${name}-${w}`,
      width: w,
      height: s.height ?? 480,
      key,
      html: withSkill(html),
      ...(s.scroll ? { scroll: s.scroll } : {}),
    }
  }
  const withMenu = (html: string, title: string, archived: boolean, top: number) => {
    const spec = archive.reviewMenu(title, archived, () => {})
    const pop = `<div class="menu-pop" style="right:20px;left:auto;top:${top}px">${menuListHtml('row', spec, 0)}</div>`
    return swap(html, '<div class="menu-sr" id="said"', `${pop}<div class="menu-sr" id="said"`)
  }
  const withQuestion = (html: string, more: Partial<archive.Deleting>) => {
    const s: archive.Deleting = {
      root: '/w',
      id: rows[1].id,
      title: rows[1].title,
      from: 'list',
      what: { comments: 3, note: false, tests: 0, working: false },
      busy: false,
      error: '',
      ...more,
    }
    html = swap(html, /id="delete" hidden(="")?/, 'id="delete"')
    html = fill(html, 'delete-body', archive.deletingHtml(s))
    if (s.busy) html = swap(html, 'id="delete-cancel">Cancel', 'id="delete-cancel" disabled>Cancel')
    if (s.busy || !s.what)
      html = swap(
        html,
        'id="delete-confirm">Delete',
        `id="delete-confirm" disabled>${s.busy ? '<span class="spinner"></span>Deleting' : 'Delete'}`,
      )
    return html
  }
  const working = { comments: 3, note: true, tests: 2, working: true, agent: 'Fix the retries' }
  const one = { flow: 'checkout', step: 'charge', tab: 'flows' as const }
  const open = (name: string, key: string, s: Shown, w: number) => state(name, key, demo(), s, w)
  return [280, 440].flatMap((w) => [
    page('archive-row', 'Archived (3)', w, {}),
    page('archive-only', 'Every review is archived', w, { list: [], height: 560 }),
    page('archive-list', 'id="back"', w, { view: 'archive' }),
    page('archive-menu', 'Archive</span>', w, { menu: { title: rows[1].title, top: 150 } }),
    page('archive-menu-restore', 'Restore</span>', w, {
      view: 'archive',
      menu: { title: kept[0].title, archived: true, top: 89 },
    }),
    page('archive-undo', 'data-action="undo"', w, {
      undo: rows[1].title,
      list: [rows[0], rows[2]],
      focus: '[data-action="undo"]',
    }),
    page('archive-undo-long', 'data-action="undo"', w, {
      undo: long,
      list: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => listed(n, { title: long })),
      height: 360,
      scroll: 90,
    }),
    page('archive-focus', 'data-focus', w, { focus: '.rv-more' }),
    page('delete', 'Delete this review?', w, { deleting: {}, focus: '#delete-cancel' }),
    page('delete-working', 'still working through', w, { deleting: { what: working } }),
    page('delete-updating', 'still updating', w, {
      deleting: { what: { ...working, updating: true } },
    }),
    page('delete-reading', 'Reading what goes', w, { deleting: { what: null } }),
    page('delete-busy', 'Deleting', w, { deleting: { busy: true } }),
    page('delete-error', 'role="alert"', w, {
      deleting: {
        title: LONG,
        error: 'another command held the store for 30s; nothing was changed, try again',
      },
    }),
    open(`archived-overview-${w}`, 'This review is archived', { archived: true }, w),
    open(`archived-flows-${w}`, 'This review is archived', { ...one, archived: true }, w),
    (() => {
      const at = open(`archived-menu-${w}`, 'Restore</span>', { archived: true }, w)
      return { ...at, html: withMenu(at.html, demo().review.title, true, 40) }
    })(),
  ])
}

/** The New review dialog. */
function newStates(shell: string): TabState[] {
  const agent: Target = {
    kind: 'new',
    key: 'new:claude',
    agent: 'claude',
    agentName: 'Claude',
    workspaceId: 'folder:shop',
    workspace: 'shop',
    label: 'New Claude agent',
  }
  const picker: target.Picker = {
    targets: [agent],
    choice: agent.key,
    surface: 'chat',
    canChat: true,
    terminals: false,
    chatError: null,
  }
  const base: newreview.Asking = {
    root: '/w',
    update: null,
    loading: false,
    busy: false,
    draft: {
      request: 'r-0123456789abcdef',
      prompt:
        'Flow review request r-0123456789abcdef: run ~/.local/share/flow-review/bin/flow-review guide --request r-0123456789abcdef and write the review it asks for.',
      current: 'shop-42',
      default: 'main',
      branches: ['main', 'shop-42'],
      repos: [{ path: '/w', at: '/w', name: 'w', own: true }],
      repo: '/w',
    },
    repo: '/w',
    branches: { current: 'shop-42', default: 'main', branches: ['main', 'shop-42'] },
    compare: 'uncommitted',
    branch: 'main',
    from: 'main',
    to: 'shop-42',
    wrong: '',
    files: 6,
    picker,
    extra: '',
    error: '',
    sent: null,
  }
  const page = (
    name: string,
    key: string,
    more: Partial<newreview.Asking>,
    w: number,
  ): TabState => {
    const s = { ...base, ...more }
    const html = askDialog(fill(shell, 'reviews', noneHtml()), s)
    return { name: `sidebar-new-${name}-${w}`, width: w, height: 720, key, html: withSkill(html) }
  }
  const branchMenu = (w: number): TabState => {
    const state = page('menu', 'class="menu-pop"', { compare: 'branch', files: 12 }, w)
    const items = ['main', 'shop-42', 'release/2026-01-a-branch-with-a-very-long-name'].map(
      (b) => ({ value: b, label: b, ...(b === 'main' ? { detail: 'Default branch' } : {}) }),
    )
    const menu = menuListHtml(
      'branch',
      { label: 'Base branch', current: 'main', groups: [{ items }] },
      1,
    )
    const pop = `<div class="menu-pop" style="left:12px;top:210px;width:${w - 24}px">${menu}</div>`
    return {
      ...state,
      html: swap(
        state.html,
        '<div class="menu-sr" id="said"',
        `${pop}<div class="menu-sr" id="said"`,
      ),
    }
  }
  const repos = [
    { path: '/home/sam/work/shop', at: '/home/sam/work/shop', name: 'shop', own: true },
    {
      path: '/home/sam/work/shop/red-backend',
      at: '/home/sam/work/shop/red-backend',
      name: 'red-backend',
      own: false,
    },
    {
      path: `/home/sam/work/shared/${LONG_REPO}`,
      at: `/home/sam/work/shop/${LONG_REPO}`,
      name: LONG_REPO,
      own: false,
    },
  ]
  const many = { draft: { ...base.draft!, repos, repo: repos[0].path } }
  const repoMenu = (w: number): TabState => {
    const state = page(
      'repo-menu',
      'class="menu-pop"',
      { ...many, repo: repos[1].path, compare: 'branch' },
      w,
    )
    const items = repos.map((r) => ({ value: r.path, label: r.name, detail: r.path }))
    const menu = menuListHtml(
      'repo',
      { label: 'Repository', current: repos[1].path, groups: [{ items }] },
      1,
    )
    const pop = `<div class="menu-pop" style="left:12px;top:150px;width:${w - 24}px">${menu}</div>`
    return {
      ...state,
      html: swap(
        state.html,
        '<div class="menu-sr" id="said"',
        `${pop}<div class="menu-sr" id="said"`,
      ),
    }
  }
  const commits = { compare: 'commits' as const }
  const LONG_REF = 'release/2026-01-a-branch-with-a-very-long-name-that-goes-on'
  const endMenu = (end: newreview.End, w: number): TabState => {
    const state = page(`commits-menu-${end}`, 'class="menu-pop"', { ...commits, files: 4 }, w)
    const items = ['main', 'shop-42', LONG_REF].map((b) => ({
      value: b,
      label: b,
      ...(b === 'main' ? { detail: 'Default branch' } : {}),
    }))
    const label = end === 'from' ? 'From' : 'To'
    const current = base[end]
    const menu = menuListHtml(end, { label, current, groups: [{ items }] }, 1)
    const pop = `<div class="menu-pop" style="left:60px;top:${end === 'from' ? 188 : 228}px;width:${w - 84}px">${menu}</div>`
    return {
      ...state,
      html: swap(
        state.html,
        '<div class="menu-sr" id="said"',
        `${pop}<div class="menu-sr" id="said"`,
      ),
    }
  }
  const ranges = (w: number) => [
    page('commits', '4 files changed', { ...commits, files: 4 }, w),
    page('commits-empty', 'Name the two ends', { ...commits, from: '', to: '', files: 0 }, w),
    page('commits-no-end', 'the range ends at', { ...commits, to: '', files: 0 }, w),
    page('commits-counting', 'Counting the files', { ...commits, files: null }, w),
    page(
      'commits-nothing',
      'has no changes',
      { ...commits, from: 'shop-42', to: 'main', files: 0 },
      w,
    ),
    page(
      'commits-wrong',
      'aria-invalid="true"',
      {
        ...commits,
        to: 'shop-24',
        files: 0,
        wrong: 'To "shop-24": no such branch, tag or commit in /home/sam/work/shop',
      },
      w,
    ),
    page('commits-long', LONG_REF, { ...commits, from: 'a94f21c7', to: LONG_REF, files: 128 }, w),
    page('commits-busy', 'readonly', { ...commits, files: 4, busy: true }, w),
    endMenu('from', w),
    endMenu('to', w),
  ]
  return [280, 440, 600]
    .flatMap(ranges)
    .concat(
      [280, 440].flatMap((w) => [
        page('repo', 'data-act="repo"', { ...many, repo: repos[0].path }, w),
        page(
          'repo-long',
          'data-act="repo"',
          { ...many, repo: repos[2].path, compare: 'branch' },
          w,
        ),
        page('repo-nothing', 'Nothing to review', { ...many, repo: repos[1].path, files: 0 }, w),
        page(
          'repo-reading',
          'aria-busy="true"',
          { ...many, repo: repos[1].path, branches: null, files: null },
          w,
        ),
        repoMenu(w),
        branchMenu(w),
        page(
          'loading',
          'aria-busy="true"',
          { loading: true, draft: null, picker: null, files: null },
          w,
        ),
        page('uncommitted', '6 files changed', {}, w),
        page('branch', 'since shop-42 left it', { compare: 'branch', files: 12 }, w),
        page('nothing', 'Nothing to review', { files: 0 }, w),
        page('nothing-branch', 'nothing differs', { compare: 'branch', files: 0 }, w),
        page(
          'error',
          'Nothing was sent',
          { error: 'Orca did not take it: the chat is gone. Nothing was sent.' },
          w,
        ),
        page('busy', 'Sending', { busy: true, extra: 'Look at the retries first.' }, w),
        page(
          'receipt',
          'Sent to',
          { sent: { target: agent, delivery: 'delivered', surface: 'chat' } },
          w,
        ),
        page(
          'receipt-unknown',
          'This may have reached',
          { sent: { target: agent, delivery: 'unknown', note: 'Orca did not answer in time.' } },
          w,
        ),
        page(
          'receipt-lost',
          'without the prompt',
          { sent: { target: agent, delivery: 'not-delivered', surface: 'chat' } },
          w,
        ),
      ]),
    )
}

export type TabState = {
  name: string
  width: number
  height: number
  key: string
  html: string
}

/** The sidebar's Tests tab: each state of its tests, at the widths it can have. */
function testStates(state: SidebarState): TabState[] {
  const tests = { tab: 'tests' as const }
  const some = { ...none(), tests: results(demo()) }
  const passed = {
    ...none(),
    tests: Object.fromEntries(
      demo().review.tests.map((t) => [t.id, { ...some.tests.hard, title: t.title }]),
    ),
  }
  const failed = { ...none(), tests: { soft: some.tests.soft } }
  const unsaved = {
    test: 'soft',
    error: 'another command held the store for 30s; nothing was changed, try again',
  }
  const earlier = { ...none(), tests: { 'retry-ok': some.tests['retry-ok'] } }
  const noTests = demo()
  noTests.review.tests = []
  const many = long()
  many.review.tests = Array.from({ length: 24 }, (_, i) => ({
    id: i ? `t${i}` : 'long',
    title: i ? `Test ${i + 1}` : LONG,
    covers: ['AC1', 'AC2', 'AC3'],
    flow: 'long',
    setup: LONG,
    steps: [LONG, `\`${LONG}\``],
    expect: LONG,
    example: LONG,
  }))
  const manyResults = {
    ...none(),
    tests: {
      ...Object.fromEntries(many.review.tests.slice(0, 12).map((t) => [t.id, some.tests.hard])),
      long: { ...some.tests.soft, note: LONG },
      gone: { ...some.tests.gone, title: LONG },
    },
  }
  const RUN = 'python3 -m shop.jobs.retry --order 4171 --now'
  const commands = demo()
  Object.assign(commands.review.tests[0], {
    setup: `A paid order in the demo shop. Make one:\n\`\`\`bash\n${RUN}\n\`\`\``,
    steps: [
      'Open `/orders/4171`.',
      `Run the job:\n\`\`\`bash\n${RUN} --verbose --queue payments --worker-name ${'retry-'.repeat(14)}end\n\`\`\`\nIt ends within a second.`,
      'Read the attempts:\n```sql\nSELECT id, status, charged_at\n  FROM payment_attempts\n WHERE order_id = 4171\n ORDER BY id;\n```',
    ],
    expect:
      'Two attempts, and this line in the log:\n```\nretry order=4171 attempt=2 status=paid\n```',
  })
  const opened = { ...tests, open: commands.review.tests[0].id }
  const copied = (s: TabState): TabState => ({
    ...s,
    html: swap(s.html, `title="Copy">${ICON.copy}`, `title="Copied" data-copied="1">${ICON.check}`),
  })
  return [280, 440, 600].flatMap((w) => [
    state(`tests-commands-${w}`, 'class="cmd"', commands, opened, w, 1000),
    copied(state(`tests-copied-${w}`, 'data-copied', commands, opened, w)),
    state(
      `tests-replies-${w}`,
      'To an earlier result',
      demo(),
      { ...tests, feedback: replied(failed), open: 'soft' },
      w,
    ),
    state(
      `tests-replies-long-${w}`,
      'tag is-fixed',
      demo(),
      { ...tests, feedback: replied(failed, true), open: 'soft' },
      w,
    ),
    state(
      `tests-replies-gone-${w}`,
      'tag is-replied',
      demo(),
      { ...tests, feedback: replied(some), open: 'gone' },
      w,
    ),
    state(`tests-open-${w}`, 'data-act="pass"', demo(), tests, w),
    state(`tests-none-${w}`, 'no manual tests', noTests, tests, w),
    state(
      `tests-passed-${w}`,
      'data-act="pass" aria-pressed="true"',
      demo(),
      { ...tests, feedback: passed },
      w,
    ),
    state(
      `tests-failed-${w}`,
      'What happened',
      demo(),
      { ...tests, feedback: failed, open: 'soft' },
      w,
    ),
    state(
      `tests-save-failed-${w}`,
      'save-failed',
      demo(),
      {
        ...tests,
        feedback: failed,
        open: 'soft',
        unsaved,
      },
      w,
    ),
    state(
      `tests-save-failed-folded-${w}`,
      'Note not saved',
      demo(),
      { ...tests, feedback: failed, unsaved },
      w,
    ),
    state(
      `tests-folded-${w}`,
      'class="fold-earlier"',
      demo(),
      { ...tests, feedback: some, open: null, focus: '.test .fold' },
      w,
    ),
    state(
      `tests-earlier-${w}`,
      '<span class="earlier">',
      demo(),
      { ...tests, feedback: earlier, open: 'retry-ok' },
      w,
    ),
    state(
      `tests-gone-${w}`,
      'not in the review any more',
      demo(),
      { ...tests, feedback: some, open: 'gone' },
      w,
    ),
    state(`tests-long-${w}`, '12/24', many, { ...tests, feedback: manyResults, open: 'long' }, w),
    state(`tests-long-folded-${w}`, '12/24', many, { ...tests, feedback: manyResults }, w),
  ])
}

type SidebarState = (
  name: string,
  key: string,
  stored: Stored,
  s: Shown,
  width?: number,
  height?: number,
) => TabState

const classNode = (name: string, more: Partial<ClassNode> = {}): ClassNode => ({
  file: `src/${name}.ts`,
  name,
  kind: 'class',
  line: 1,
  end: 9,
  change: 'changed',
  ctx: false,
  test: false,
  members: [],
  ...more,
})
/** Each kind of class, change and line between them, with the names of `long` where asked for. */
function mixedClasses(long = false): ClassGraph {
  const named = (name: string) => (long ? `${name}${LONG.replace(/\W+/g, '')}` : name)
  return {
    diff: demo().review.diff,
    nodes: [
      classNode(named('Gateway'), { kind: 'abstract', ctx: true, change: 'same' }),
      classNode(named('Refunds'), { kind: 'interface', change: 'new' }),
      classNode(named('Card'), {
        file: 'app/payments/charge.py',
        line: 1,
        end: 30,
        members: [
          [named('charge'), 'method', '+', 18, 27, 'changed'],
          [named('refund'), 'method', '#', 28, 28, 'new'],
          [named('retries'), 'prop', '-', 29, 29, 'removed'],
          ['id', 'prop', '+', 3, 3, 'same'],
          ['close', 'method', '+', 4, 4, 'same'],
        ],
      }),
      classNode(named('OldCard'), {
        change: 'removed',
        members: [['charge', 'method', '+', 2, 4, 'removed']],
      }),
      classNode(named('Status'), { kind: 'enum', change: 'new' }),
      classNode('CardTest', {
        test: true,
        change: 'new',
        members: Array.from({ length: 9 }, (_, i) => [
          `test_${i}`,
          'method',
          '+',
          i + 1,
          i + 1,
          'new',
        ]),
      }),
      classNode(named('Logs'), { kind: 'trait', change: 'same' }),
      classNode('payments.yaml', { kind: 'config', file: 'config/payments.yaml' }),
    ],
    edges: [
      [2, 0, 'ext'],
      [2, 1, 'impl'],
      [2, 4, 'uses'],
      [5, 2, 'tests'],
      [2, 6, 'uses'],
      [3, 0, 'ext'],
      [5, 0, 'uses'],
    ],
  }
}
/** Sixty classes, in layers that refer to the ones under them and past them. */
function manyClasses(): ClassGraph {
  const nodes = Array.from({ length: 60 }, (_, i) =>
    classNode(`Service${i + 1}`, {
      change: (['new', 'changed', 'removed'] as const)[i % 3],
      test: i % 10 === 9,
      members: i % 4 ? [] : [['run', 'method', '+', 2, 3, 'new']],
    }),
  )
  const edges = nodes.flatMap((_, i): ClassGraph['edges'] =>
    i < 50 && i % 3
      ? [
          [i, i + 7, 'uses'],
          [i, i % 5 ? i + 3 : i + 19 > 59 ? 0 : i + 19, i % 2 ? 'ext' : 'uses'],
        ]
      : [],
  )
  return { diff: demo().review.diff, nodes, edges }
}

/** The sidebar's Classes tab: each state of the diagram, at the widths it can have. */
function classStates(state: SidebarState): TabState[] {
  const one = { flow: 'checkout', step: 'charge', tab: 'classes' as const }
  const graph = (g: ClassGraph): Reading => ({ is: 'ready', graph: g })
  const all = { all: true, tests: true }
  const flat = (g: ClassGraph): ClassGraph => ({
    ...g,
    nodes: g.nodes.filter(() => false),
    edges: [],
  })
  const deleted = mixedClasses()
  const error = 'the classes were not worked out: the store is locked by another command'
  const node = 'class="class-node'
  const twelve = manyFlows()
  twelve.review.flows.push(
    ...Array.from({ length: 5 }, (_, i) => ({ ...twelve.review.flows[0], id: `x${i}` })),
  )
  twelve.review.tests = Array.from({ length: 24 }, (_, i) => ({
    ...twelve.review.tests[0],
    id: `t${i}`,
  }))
  const passed = {
    ...none(),
    tests: Object.fromEntries(
      twelve.review.tests.map((t) => [t.id, { ...results(demo()).hard, title: t.title }]),
    ),
  }
  return [280, 440, 600].flatMap((w) => [
    state(`classes-${w}`, node, demo(), one, w),
    state(`classes-all-${w}`, node, demo(), { ...one, chosen: { scope: all } }, w),
    state(
      `classes-current-${w}`,
      'aria-current="true"',
      demo(),
      {
        ...one,
        chosen: {
          file: 'app/orders/models.py',
          at: { diff: '', side: 'new', line: 17 } satisfies At,
        },
      },
      w,
    ),
    state(
      `classes-kinds-${w}`,
      'is-ctx',
      demo(),
      { ...one, classes: graph(mixedClasses()), chosen: { scope: all } },
      w,
    ),
    state(
      `classes-open-${w}`,
      'Show fewer',
      demo(),
      {
        ...one,
        classes: graph(mixedClasses()),
        chosen: {
          scope: all,
          open: new Set(['app/payments/charge.py Card', 'src/CardTest.ts CardTest']),
        },
        focus: '[data-more="2"]',
      },
      w,
    ),
    state(
      `classes-long-${w}`,
      node,
      long(),
      { tab: 'classes', step: 'step', classes: graph(mixedClasses(true)), chosen: { scope: all } },
      w,
    ),
    state(
      `classes-deleted-${w}`,
      'is-removed',
      demo(),
      {
        ...one,
        classes: graph({ ...deleted, nodes: [deleted.nodes[3]], edges: [] }),
        chosen: { scope: all },
      },
      w,
    ),
    state(
      `classes-large-${w}`,
      node,
      demo(),
      { ...one, classes: graph(manyClasses()), chosen: { scope: all } },
      w,
    ),
    state(
      `classes-large-fitted-${w}`,
      'scale(0.',
      demo(),
      { ...one, classes: graph(manyClasses()), chosen: { scope: all }, place: fit },
      w,
    ),
    state(
      `classes-no-tests-${w}`,
      node,
      demo(),
      { ...one, chosen: { scope: { all: true, tests: false } } },
      w,
    ),
    state(
      `classes-only-tests-${w}`,
      'Only tests here',
      demo(),
      {
        ...one,
        classes: graph({
          ...deleted,
          nodes: [classNode('CardTest', { file: 'app/payments/charge.py', test: true })],
          edges: [],
        }),
        chosen: { scope: { all: false, tests: false } },
      },
      w,
    ),
    state(
      `classes-untouched-step-${w}`,
      'No class',
      demo(),
      { ...one, flow: 'checkout', step: 'accepted', classes: graph(mixedClasses()) },
      w,
    ),
    state(
      `classes-empty-flow-${w}`,
      'No classes in this flow',
      demo(),
      { ...one, flow: 'retry', step: 'task', classes: graph(mixedClasses()) },
      w,
    ),
    state(
      `classes-none-${w}`,
      'No classes in this change',
      demo(),
      { ...one, classes: graph(flat(mixedClasses())) },
      w,
    ),
    state(
      `classes-loading-${w}`,
      'Reading the classes',
      demo(),
      { ...one, classes: { is: 'loading' } },
      w,
    ),
    state(
      `classes-error-${w}`,
      'data-action="retry"',
      demo(),
      { ...one, classes: { is: 'error', error } },
      w,
    ),
    state(`classes-left-out-${w}`, node, withLeftOut(), { flow: LEFT_OUT, tab: 'classes' }, w),
    state(`classes-archived-${w}`, 'is-archived', demo(), { ...one, archived: true }, w),
    state(
      `classes-focus-${w}`,
      'data-focus',
      twelve,
      { ...one, feedback: passed, focus: '[data-at="5"]' },
      w,
    ),
    state(`classes-short-${w}`, node, demo(), { ...one, focus: '[data-at="0:0"]' }, w, 420),
  ])
}

/** The switch of the skill for agents: the card, the footer and the question, with no review and with
 * one, at the widths the sidebar can have. */
function skillStates(shell: string, state: SidebarState): TabState[] {
  const unasked = { on: false, asked: false }
  const off = { on: false }
  const problem = '~/.agents/skills or the folder above it is not a folder'
  const failed = "EACCES: permission denied, mkdir '/home/someone/.claude/skills/orca-flow-review'"
  const edited = { edited: ['~/.claude/skills', '~/.agents/skills'] }
  const card = 'Let agents write reviews'
  const states: [string, string, Skill][] = [
    ['card', card, { agents: unasked }],
    ['card-busy', 'data-agents="on" disabled', { agents: unasked, busy: true }],
    ['card-error', 'setup-error', { agents: unasked, error: failed }],
    ['card-problem', 'setup-problem', { agents: { ...unasked, problem } }],
    ['on', 'aria-checked="true"', {}],
    ['off', 'aria-checked="false"', { agents: off }],
    ['busy', 'data-agents="off" title="Removes the skill" disabled', { busy: true }],
    ['error', 'foot-error', { agents: off, error: failed }],
    ['problem', 'foot-agents is-off', { agents: { ...off, problem } }],
    [
      'gap',
      'foot-gap',
      { agents: { gap: `Not written for Codex, Gemini CLI and other agents: ${problem}` } },
    ],
    [
      'stranded',
      'foot-gap',
      {
        agents: {
          stranded: [
            'The skill in ~/.claude/skills/orca-flow-review is still read by Claude Code, but Flow Review cannot update or remove it: ~/.claude/skills is outside your home folder. Delete that folder to remove it.',
          ],
        },
      },
    ],
    ['ask', 'Turn off the agent skill?', { agents: edited, asking: true }],
    ['ask-busy', 'data-agents="discard" disabled', { agents: edited, asking: true, busy: true }],
  ]
  const empty = fill(shell, 'reviews', noneHtml())
  return [280, 440].flatMap((w) =>
    states.flatMap(([name, key, skill]) => [
      {
        name: `sidebar-skill-${name}-${w}`,
        width: w,
        height: 480,
        key,
        html: withSkill(empty, skill),
      },
      state(`skill-${name}-review-${w}`, key, demo(), { tab: 'flows', skill }, w, 720),
    ]),
  )
}

/** The sidebar's states with a review, at the widths it can have. */
export function sidebarStates(shell: string): TabState[] {
  const one = { flow: 'checkout', step: 'charge', tab: 'flows' as const }
  const soft = { ...one, step: 'soft' }
  const state: SidebarState = (name, key, stored, s, width = 440, height = 920) => ({
    name: `sidebar-${name}`,
    width,
    height,
    key,
    html: sidebarPage(shell, stored, s, width),
  })
  return [
    ...[280, 440, 600].flatMap((w) => [
      state(`overview-${w}`, 'class="folds reqs"', demo(), {}, w),
      state(
        `overview-open-${w}`,
        'class="folds reqs"',
        withPlain(),
        { opened: true, focus: '.req .fold' },
        w,
      ),
      state(`flows-${w}`, 'class="node', demo(), one, w),
      state(`long-${w}`, 'class="node', long(), { tab: 'flows', step: 'step' }, w),
      state(`long-overview-${w}`, 'is-later', long(), {}, w),
      state(`long-overview-open-${w}`, 'is-later', long(), { opened: true }, w, 1700),
    ]),
    ...[280, 440].flatMap((w) =>
      (
        [
          ['apart', 'yes, nothing was saved since', 'the file is not in the kept rows', true],
          ['overlap', 'yes, nothing was saved since', 'the file is not in the kept rows', false],
          [
            'wide',
            'WWWWW MMMMM WWWWW MMMMM WWWWW MMMMM',
            'ConfigurableRetryableSoftDeclineSchedulerFactory',
            false,
          ],
        ] as const
      ).map(([name, skip, loop, apart]) =>
        state(
          `labels-${name}-${w}`,
          'edge-label is-side',
          labelled(skip, loop, apart),
          { flow: demo().review.flows[0].id, step: 'a', tab: 'flows' },
          w,
          1000,
        ),
      ),
    ),
    ...[280, 440].map((w) =>
      state(
        `labels-diagonal-${w}`,
        'title="yes, nothing was saved since"',
        diagonal(),
        { flow: demo().review.flows[0].id, step: 'a', tab: 'flows' },
        w,
        1000,
      ),
    ),
    ...[280, 440].flatMap((w) =>
      (
        [
          ['branches', 'title="no review is stored yet"', false],
          ['crowded', 'max-width:', true],
        ] as const
      ).map(([name, has, crossed]) =>
        state(
          `labels-${name}-${w}`,
          has,
          branches(crossed),
          { flow: demo().review.flows[0].id, step: 'a', tab: 'flows' },
          w,
          1000,
        ),
      ),
    ),
    ...classStates(state),
    state('left-out', 'no flow covers', withLeftOut(), { flow: LEFT_OUT, tab: 'flows' }),
    state('new-elsewhere', 'id="back-dot"', demo(), { newElsewhere: true }, 280),
    state('overview-copied-280', '<span>Copied</span>', demo(), { copied: true }, 280),
    state('overview-copied-440', 'data-focus', demo(), { copied: true, focus: '#copy-id' }, 440),
    state('repo-overview-280', 'class="from-repo"', demo(), { repo: LONG_REPO }, 280),
    state('repo-overview-440', 'class="from-repo"', demo(), { repo: 'red-backend' }, 440),
    state('left-out-overview', 'class="left-out"', withLeftOut(), {}),
    state('open-error', 'Orca could not', demo(), {
      ...one,
      error: 'Orca could not open the file: No Orca workspace contains the current directory',
    }),
    state('skill-focus', 'data-focus', demo(), { focus: '.switch' }),
    state('focus', 'data-focus', demo(), { ...one, focus: '.node[aria-pressed="true"]' }),
    ...[280, 440].map((w) =>
      state(`marks-${w}`, 'is-done', demo(), { ...one, feedback: answers(demo()) }, w),
    ),
    ...[280, 440, 600].flatMap((w) => [
      state(`ranges-${w}`, '1/2 reviewed', demo(), { ...soft, read: { soft: [0] } }, w),
      state(
        `ranges-many-${w}`,
        '3/8 reviewed',
        manyRanges(),
        { ...one, read: { charge: [0, 2, 7] } },
        w,
        1100,
      ),
    ]),
    state('ranges-none', '0/2 reviewed', demo(), soft, 280),
    state('ranges-done', '2/2 reviewed', demo(), { ...soft, read: { soft: [0, 1] } }, 280),
    state('ranges-failed', 'held the store', demo(), { ...soft, failed: HELD_STORE }, 280),
    state('ranges-focus', 'data-focus', demo(), { ...soft, focus: '.ranges .tick' }, 440),
    state(
      'ranges-archived',
      '1/2 reviewed',
      demo(),
      { ...soft, read: { soft: [0] }, archived: true },
      440,
    ),
    state(
      'ranges-outdated',
      'Reviewed on an earlier',
      withOutdated(),
      { ...one, read: { charge: [0] }, mark: 'earlier' },
      280,
    ),
    ...[280, 440, 600].flatMap((w) => [
      state(
        `outdated-${w}`,
        'was old 3',
        withOutdated(),
        { flow: 'checkout', step: demo().review.flows[0].steps[1].id, tab: 'flows' as const },
        w,
      ),
      state(`outdated-long-${w}`, 'was ', longOutdated(), { tab: 'flows', step: 'step' }, w),
    ]),
    ...[280, 440].flatMap((w) => {
      const many = manyFlows()
      const read = { ...one, feedback: someRead(many) }
      const last = many.review.flows[0].steps.at(-1)!.id
      return [
        state(`many-flows-${w}`, 'class="flow-more"', many, { ...read, more: 3 }, w),
        state(
          `many-flows-focus-${w}`,
          'data-focus',
          many,
          { ...read, more: 3, focus: '#flow-more' },
          w,
        ),
        state(
          `zoomed-${w}`,
          'scale(2)',
          demo(),
          {
            ...one,
            focus: '[data-zoom="out"]',
            place: (f) => zoomTo(f, home(f), 2, { x: w / 2, y: 0 }),
          },
          w,
        ),
        state(`fitted-${w}`, 'scale(0.', demo(), { ...one, place: fit }, w),
        state(
          `scrolled-${w}`,
          'translate(',
          demo(),
          { ...one, step: last, place: (f) => scrollBy(f, home(f), 0, -9999) },
          w,
        ),
      ]
    }),
    ...[280, 440].map((w) =>
      state(`opening-${w}`, 'is-opening', demo(), { ...one, opening: true }, w),
    ),
    state('mark-earlier', 'earlier version', demo(), { ...one, mark: 'earlier' }, 280),
    ...testStates(state),
    ...skillStates(shell, state),
    {
      name: 'sidebar-loading',
      width: 440,
      height: 500,
      key: 'wait-panel',
      html: withSkill(fill(shell, 'reviews', panes.panelSkeletonHtml())),
    },
    {
      name: 'sidebar-empty',
      width: 440,
      height: 480,
      key: 'No reviews yet',
      html: withSkill(fill(shell, 'reviews', noneHtml())),
    },
    ...listStates(shell),
    ...archiveStates(shell, state),
    ...newStates(shell),
    ...updateStates(
      'sidebar',
      demo().review,
      (review, s, size) =>
        sidebarPage(
          shell,
          { ...demo(), review: { ...demo().review, ...review } },
          s,
          size.width - 34,
        ),
      [280, 440].map((width) => ({ width, height: 760 })),
    ),
  ]
}

export function tabStates(shell: string): TabState[] {
  const wide = { width: 1130, height: 880 }
  const one = { flow: 'checkout', step: 'charge' }
  const start = (inner: string) => fill(shell, 'reviews', inner)
  return [
    {
      name: 'review-empty',
      width: 900,
      height: 500,
      key: 'No reviews yet',
      html: start(noReviewsHtml()),
    },
    {
      name: 'review-all-archived',
      width: 900,
      height: 500,
      key: 'Every review is archived',
      html: start(noReviewsHtml(2)),
    },
    {
      name: 'review-deleted',
      width: 900,
      height: 500,
      key: 'This review was deleted',
      html: start(goneHtml(demo().review.title)),
    },
    {
      name: 'review-deleted-small',
      width: 440,
      height: 500,
      key: 'This review was deleted',
      html: start(goneHtml(LONG)),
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
      html: tabPage(shell, long(), { step: 'step', panel: true }),
    },
    {
      name: 'review-repo',
      ...wide,
      key: 'red-backend · ',
      html: tabPage(shell, demo(), { ...one, repo: 'red-backend' }),
    },
    {
      name: 'review-repo-narrow',
      width: 680,
      height: 700,
      key: 'class="head-change"',
      html: tabPage(shell, demo(), { ...one, panel: true, repo: LONG_REPO }),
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
    ...reviewerStates(shell),
    ...sendStates(shell),
    ...changedStates(shell),
    {
      name: 'code-colors',
      width: 700,
      height: 1080,
      key: 'tk-f',
      html: start(colorsHtml()),
    },
  ]
}
