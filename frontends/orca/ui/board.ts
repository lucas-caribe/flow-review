// The sidebar's list of a workspace's reviews: when it shows instead of a review, its rows, and the
// reading of what a row says that the store does not hold: the agents' states and whether the code
// changed. No DOM, so the tests drive it.
import type { BoardResult, ListedRequest, ListedReview, SidebarView } from '../src/protocol'
import { moreHtml } from './finish'
import { AGENT_MS, fromPage, pageSendHtml, STATES } from './send'
import { isFinished, rowOf, type Ask, type State } from './session'
import { LOOK_MS } from './stale'
import { esc, ICON } from './view'

/** What a workspace shows, given what it showed before: its list when there is no review to show, or
 * none finished. */
export function viewOf(view: SidebarView, state: Pick<State, 'phase' | 'finished'>): SidebarView {
  if (state.phase === 'loading' || state.phase === 'error') return view
  if (view === 'finished') return state.finished.length ? view : 'list'
  return state.phase === 'ready' ? view : 'list'
}

/** Whether a review other than `current` has never been shown. */
export const newElsewhere = (list: readonly ListedReview[], current: string | null): boolean =>
  list.some((r) => r.new && r.id !== current)

/** What the sidebar's header holds: with a review, the way back and the review's title and menu; with
 * the finished ones, the way back to the list; else the plugin's name, and the button that starts a review
 * when the list has rows. */
export function headOf(
  state: Pick<State, 'list' | 'finished' | 'requests' | 'review'>,
  view: SidebarView,
) {
  const review = view === 'review' ? state.review : null
  const back = !!review || view === 'finished'
  const dot = back && newElsewhere(state.list, review?.id ?? null)
  const to = review && backTo(state, review.id) === 'finished' ? 'Finished reviews' : 'All reviews'
  return {
    id: review?.id ?? '',
    title: review?.title ?? (back ? 'Finished' : 'Flow Review'),
    back,
    dot,
    backName: dot ? `${to}, one is new` : to,
    review: !!review,
    newButton: !back && !!(state.list.length || state.requests.length),
  }
}

/** What the button under an open review's title holds: the id, and `copied` once it was copied. */
export const idHtml = (id: string, copied = false): string =>
  `<span class="rv-id">${esc(id)}</span>${copied ? `${ICON.check}<span>Copied</span>` : ICON.copy}`

/** Where the way back from review `id` leads: to the list that has it. */
export const backTo = (state: Pick<State, 'finished'>, id: string): SidebarView =>
  isFinished(state, id) ? 'finished' : 'list'

export function ageText(iso: string, now = new Date(), locale?: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(at)) / (24 * 3600_000))
  if (days <= 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return at.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

export const baseText = (base: string, head?: string): string =>
  head ? `${head} against ${base}` : base === 'HEAD' ? 'Uncommitted changes' : `Against ${base}`

export const agentState = (state: keyof typeof STATES) =>
  `<span class="agent-state" data-state="${state}"><span class="agent-dot"></span><span class="agent-name">${STATES[state]}</span></span>`
const meta = (parts: string[]) => `<span class="rv-meta">${parts.filter(Boolean).join('')}</span>`
const part = (text: string, icon = '') =>
  text ? `<span class="rv-part">${icon}<span>${esc(text)}</span></span>` : ''

/** `of` is the review a request is to update. */
function requestHtml(
  r: ListedRequest,
  state: BoardResult['requests'][string] | undefined,
  of?: ListedReview,
) {
  const ended = state === 'ended'
  const [going, over] = r.update
    ? ['Updating a review', 'The review was not updated']
    : ['Writing a review', 'No review was saved']
  const name = ended ? over : going
  const dismiss =
    ended || state === 'unknown'
      ? `<button class="link-btn" type="button" data-dismiss="${esc(r.id)}">Dismiss</button>`
      : ''
  const right = ended || !state ? '' : agentState(state)
  const what = r.update ? (of?.title ?? '') : baseText(r.base, r.head)
  const id = r.update ? `<span class="rv-part rv-id">${esc(r.update)}</span>` : ''
  const repo = part(r.repo ?? '', ICON.folder)
  return `<div class="rv is-request"><span class="rv-line"><span class="rv-name">${name}</span>${right}</span>${meta([id, repo, `<span class="rv-part" title="${esc(what)}"><span>${esc(what)}</span></span>`, part(r.to.label ?? ''), dismiss])}</div>`
}

/** `board` is null for finished reviews, which say nothing of agents. */
function reviewHtml(r: ListedReview, board: BoardResult | null, changed: boolean, now: Date) {
  const state = r.send && board?.reviews[r.id]
  const sent = state ? agentState(state) : board && fromPage(r.send) ? pageSendHtml() : ''
  const right = r.new ? '<span class="rv-new">New</span>' : sent
  return `<div class="rv is-review"><button class="rv-open" type="button" data-review="${esc(r.id)}"><span class="rv-line"><span class="rv-name" title="${esc(r.title)}">${esc(r.title)}</span>${right}</span>${meta(
    [
      `<span class="rv-part rv-id">${esc(r.id)}</span>`,
      part(r.repo ?? '', ICON.folder),
      part(r.branch ?? '', ICON.branch),
      part(ageText(r.updated, now)),
      part(r.comments ? `${r.comments} open` : '', ICON.chat),
      changed
        ? `<span class="rv-part is-changed">${ICON.warn}<span>Code changed</span></span>`
        : '',
    ],
  )}</button>${moreHtml(r.id, r.title)}</div>`
}

export function listHtml(
  state: Pick<State, 'list' | 'finished' | 'requests'>,
  board: BoardResult,
  changed: ReadonlySet<string>,
  now = new Date(),
): string {
  const rows = [
    ...state.requests.map((r) => requestHtml(r, board.requests[r.id], rowOf(state, r.update))),
    ...state.list.map((r) => reviewHtml(r, board, changed.has(r.id), now)),
  ]
  const n = state.finished.length
  if (n)
    rows.push(
      `<button class="rv rv-finished" type="button" data-action="finished">${ICON.checkCircle}<span class="rv-finished-name">Finished (${n})</span>${ICON.chevronRight}</button>`,
    )
  return rows.length ? `<div class="rows">${rows.join('')}</div>` : ''
}

/** The finished reviews. */
export const finishedHtml = (state: Pick<State, 'finished'>, now = new Date()): string =>
  `<div class="rows">${state.finished.map((r) => reviewHtml(r, null, false, now)).join('')}</div>`

/** What stands in for the reviews of a list that has none. */
export const noneHtml = (finished = 0): string =>
  `<div class="empty">${ICON.inbox}<p class="empty-title">${finished ? 'Every review is finished' : 'No reviews yet'}</p><p class="empty-sub">An agent reads your change and writes a review of the flows it touches. Start one here, or ask an agent in a chat for a flow review.</p><button class="btn primary" type="button" data-action="new">${ICON.plus}<span>New review</span></button></div>`

/** The least share of the time between two looks at the code of one review that the look itself may
 * take, as in frontends/orca/ui/stale.ts. */
const REST = 10

/** What the list shows beside the store's rows, read while `on` answers what is listed: the agents'
 * states every AGENT_MS, and whether the code changed, one review at a time. */
export function createBoard(
  ask: Ask,
  on: () => { root: string; state: Pick<State, 'list' | 'requests'> } | null,
  changed: () => void,
  now: () => number = Date.now,
) {
  let board: BoardResult = { reviews: {}, requests: {} }
  const stale = new Set<string>()
  const next = new Map<string, number>()
  let root = ''
  let rows = ''
  let boardAt = 0
  let asking = false
  let checking = false

  async function states(at: NonNullable<ReturnType<typeof on>>): Promise<void> {
    const { list, requests } = at.state
    const followed = JSON.stringify([
      list.map((r) => r.send?.id),
      requests.map((r) => [r.id, r.ended]),
    ])
    const agents = list.filter((r) => r.send && !fromPage(r.send))
    // Rows with no agent, or one that is gone, have nothing to ask about.
    const live =
      requests.some((r) => board.requests[r.id] !== 'ended') ||
      agents.some((r) => board.reviews[r.id] !== 'closed')
    if (asking || (followed === rows && (!live || now() < boardAt))) return
    if (!requests.length && !agents.length) return
    asking = true
    rows = followed
    boardAt = now() + AGENT_MS
    try {
      const got = (await ask('review.board', { root: at.root })) as BoardResult
      if (root === at.root && JSON.stringify(got) !== JSON.stringify(board)) {
        board = got
        changed()
      }
    } catch {
      // Asked again at the next time.
    }
    asking = false
  }

  async function code(at: NonNullable<ReturnType<typeof on>>): Promise<void> {
    if (checking) return
    const due = at.state.list.find((r) => (next.get(r.id) ?? 0) <= now())
    if (!due) return
    checking = true
    const from = now()
    try {
      const got = (await ask('review.changed', { id: due.id })) as { changed: boolean }
      if (got.changed !== stale.has(due.id)) {
        if (got.changed) stale.add(due.id)
        else stale.delete(due.id)
        changed()
      }
    } catch {
      // A workspace that is gone: the row says nothing of its code.
    }
    next.set(due.id, now() + Math.max(LOOK_MS, (now() - from) * REST))
    checking = false
  }

  return {
    get board(): BoardResult {
      return board
    },
    get changed(): ReadonlySet<string> {
      return stale
    },
    /** Reads what is due. To be called about once a second while the list is in view. */
    async look(): Promise<void> {
      const at = on()
      if (!at) return
      if (at.root !== root) {
        root = at.root
        rows = ''
        board = { reviews: {}, requests: {} }
      }
      await Promise.all([states(at), code(at)])
    },
  }
}
