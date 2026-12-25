// The states of asking an agent to update a review: the strip of both pages, the dialog, and an update
// that runs, ended or could not go.
import type { AgentState, ListedRequest, Review, Sent, TargetsResult } from '../../src/protocol'
import { listHtml } from '../../ui/board'
import { menuFooterHtml, menuListHtml, menuNoteHtml } from '../../ui/menu'
import * as newreview from '../../ui/newreview'
import type { Stale } from '../../ui/stale'
import * as target from '../../ui/target'
import type { Strip } from '../../ui/update'
import { esc } from '../../ui/view'
import { fill, opened, swap, type TabState } from './tab'

type Size = { width: number; height: number }
/** What a page of a review shows of it: the strip, whose review the page adds. */
export type Updating = { stale?: Stale; strip?: Omit<Strip, 'review'> }
/** Builds a page of a review whose code moved on. */
type Page = (review: Partial<Review>, s: Updating, size: Size) => string

/** Sets the ends of a range and what it holds, which the page puts in their fields. */
function withRange(html: string, s: newreview.Asking): string {
  if (s.compare !== 'commits' || !html.includes('ref-count')) return html
  for (const end of newreview.ENDS)
    html = swap(
      html,
      `data-ref="${end}"`,
      `data-ref="${end}" value="${esc(s[end])}" aria-invalid="${newreview.wrongEnd(s) === end}"${s.busy ? ' readonly' : ''}`,
    )
  return swap(
    html,
    /class="new-count" id="ref-count" role="status">/,
    `class="new-count${s.wrong ? ' is-wrong' : ''}" id="ref-count" role="status">${newreview.rangeCountHtml(s)}`,
  )
}

/** Fills and opens the dialog that asks for a review or an update, as frontends/orca/ui/asking.ts does. */
export function askDialog(html: string, s: newreview.Asking, menu = false): string {
  html = swap(html, /id="new" hidden(="")?/, 'id="new"')
  html = swap(
    html,
    'id="new-title">New review<',
    `id="new-title">${s.update ? 'Update review' : 'New review'}<`,
  )
  const parts = s.sent
    ? [target.receiptHtml(s.sent)]
    : newreview.requestParts(s).map((p) => (p.key === 'what' ? withRange(p.html, s) : p.html))
  html = fill(html, 'new-body', parts.map((p) => `<div>${p}</div>`).join(''))
  const foot = s.sent
    ? target.receiptFootHtml()
    : target.footHtml('Ctrl', newreview.canRequest(s), s.busy)
  html = fill(html, 'new-foot', foot)
  if (!menu) return html
  const spec = target.pickerMenu(s.picker!, { pick: () => {}, surface: () => {} })
  const pop = `<div class="menu-pop" style="left:50%;top:210px;width:min(400px, 90vw);translate:-50%">${menuListHtml('request-target', spec, 1)}${menuFooterHtml(spec.footer!)}${menuNoteHtml(spec.note)}</div>`
  return swap(
    opened(html, 'request-target'),
    '<div class="menu-sr" id="said"',
    `${pop}<div class="menu-sr" id="said"`,
  )
}

const at = { workspaceId: 'w', workspace: 'shop' }
const got: TargetsResult = {
  targets: [
    {
      kind: 'chat',
      key: 'chat:one',
      sessionId: 'one',
      agent: 'claude',
      state: 'idle',
      label: 'Retry soft declines at checkout',
      wrote: true,
      ...at,
    },
    {
      kind: 'chat',
      key: 'chat:two',
      sessionId: 'two',
      agent: 'claude',
      state: 'working',
      label: 'Look into the flaky payment tests',
      ...at,
    },
    {
      kind: 'new',
      key: 'new:claude',
      agent: 'claude',
      agentName: 'Claude',
      label: 'New Claude agent',
      ...at,
    },
  ],
  chatError: null,
  surface: 'chat',
  agent: 'claude',
  canChat: true,
  terminals: false,
}
const request: ListedRequest = {
  id: 'r-0123456789abcdef',
  update: 'fr-12',
  root: '/w',
  base: 'HEAD',
  at: '2026-01-31T12:00:00.000Z',
  to: { kind: 'chat', label: 'Retry soft declines at checkout' },
}
const LONG_AGENT = 'A chat with a very long title that says everything it was ever asked to do here'

/** What both pages show, by the name of its state. */
function states(
  review: Review,
  page: Page,
  size: Size,
): [name: string, key: string, html: string][] {
  const behind = { written: '0'.repeat(16) }
  const outdated: Partial<Review> = {
    ...behind,
    flows: review.flows.map((f) => ({
      ...f,
      steps: f.steps.map((s, i) =>
        i === 1 ? { ...s, refs: s.refs.map((r) => ({ ...r, diff: '0'.repeat(16) })) } : s,
      ),
    })),
    coverage: { ...review.coverage, inFlows: review.coverage.changed - 14 },
  }
  const strip = (agent: AgentState | 'ended', to: object = {}): Updating['strip'] => ({
    request: { ...request, to: { ...request.to, ...to } },
    agent,
  })
  const changed: Stale = { is: 'changed' }
  const asking: newreview.Asking = {
    root: '/w',
    update: { id: review.id, title: review.title },
    loading: false,
    busy: false,
    draft: {
      request: request.id,
      prompt: `Flow review request ${request.id}: run ~/.local/share/flow-review/bin/flow-review guide --request ${request.id} and update the review it names.`,
      current: null,
      default: null,
      branches: [],
      repos: [],
      repo: '/w',
    },
    repo: '/w',
    branches: null,
    compare: 'uncommitted',
    branch: '',
    from: '',
    to: '',
    wrong: '',
    files: null,
    picker: target.pickerOf(got),
    extra: '',
    error: '',
    sent: null,
  }
  const dialog = (more: Partial<newreview.Asking> = {}, menu = false) =>
    askDialog(page(behind, { stale: changed }, size), { ...asking, ...more }, menu)
  const sent: Sent = { target: got.targets[0], delivery: 'delivered' }
  const button = 'data-action="update"'
  return [
    ['changed', button, page({}, { stale: changed }, size)],
    ['refreshed', 'outdated, 14 changed lines in no flow', page(outdated, {}, size)],
    ['refreshed-found', 'texts are of earlier code.', page(behind, {}, size)],
    ['working', 'data-state="working"', page(behind, { strip: strip('working') }, size)],
    [
      'waiting-changed',
      'data-state="needs-you"',
      page(behind, { stale: changed, strip: strip('needs-you', { label: LONG_AGENT }) }, size),
    ],
    ['unknown', 'data-dismiss', page(behind, { strip: strip('unknown') }, size)],
    ['ended', 'was not updated', page(behind, { strip: strip('ended') }, size)],
    [
      'ended-changed',
      'was not updated',
      page(behind, { stale: changed, strip: strip('ended', { label: LONG_AGENT }) }, size),
    ],
    ['dialog', 'wrote this review', dialog()],
    ['menu', 'class="menu-pop"', dialog({}, true)],
    ['loading', 'is-still', dialog({ loading: true, draft: null, picker: null })],
    ['busy', 'Sending', dialog({ busy: true })],
    [
      'failed',
      'already updating',
      dialog({ error: 'An agent is already updating this review. Nothing was sent.' }),
    ],
    ['receipt', 'Sent to', dialog({ sent })],
  ]
}

/** `page` builds the review's page of the surface `name`, at each of `sizes`. */
export function updateStates(name: string, review: Review, page: Page, sizes: Size[]): TabState[] {
  return sizes.flatMap((size) =>
    states(review, page, size).map(([state, key, html]) => ({
      name: `${name}-update-${state}-${size.width}`,
      ...size,
      key,
      html,
    })),
  )
}

/** The rows of the sidebar's list for the updates of its reviews. */
export function updateRows(row: (n: number) => Parameters<typeof listHtml>[0]['list'][number]) {
  const list = [row(1), row(2), row(3)]
  const requests = list.map((r, i) => ({ ...request, id: `r-${i}`, update: r.id }))
  requests[2].to = { kind: 'chat', label: LONG_AGENT }
  const agents = { 'r-0': 'working', 'r-1': 'needs-you', 'r-2': 'ended' } as const
  return { list, requests, board: { requests: agents }, key: esc('The review was not updated') }
}
