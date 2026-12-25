// What a page says of a review whose code moved on: the strip with Refresh and "Update review", and the
// state of the agent that updates it. No DOM.
import type { AgentState, ListedRequest, Review } from '../src/protocol'
import { agentState } from './board'
import { count, isOutdated } from './model'
import type { State } from './session'
import type { Stale } from './stale'
import { esc, ICON } from './view'

/** What the present code left behind in a review an agent wrote for earlier code, in words. Empty while the
 * review is of the code it was written for. */
export function behindText(
  review: Pick<Review, 'diff' | 'written' | 'flows' | 'coverage'>,
): string {
  const outdated = review.flows.flatMap((f) => f.steps).filter(isOutdated).length
  if (!outdated && review.written === review.diff) return ''
  const left = review.coverage.changed - review.coverage.inFlows
  const parts = [
    outdated ? `${count(outdated, 'step')} outdated` : '',
    left ? `${count(left, 'changed line')} in no flow` : '',
  ].filter(Boolean)
  return `The flows and texts are of earlier code${parts.length ? `: ${parts.join(', ')}` : ''}.`
}

/** The request to update review `id` that has nothing saved yet. */
export const updateOf = (
  state: Pick<State, 'requests'>,
  id: string | undefined,
): ListedRequest | undefined => state.requests.find((r) => r.update && r.update === id)

export type Strip = {
  review?: Review | null
  /** The update asked for, and where its agent stands; no state while that is not known. */
  request?: ListedRequest
  agent?: AgentState | 'ended'
  /** The review is finished: its code stays, so only an update under way is told. */
  finished?: boolean
  /** The page has Refresh. */
  refresh?: boolean
}

/** The strip: one line, and what can be done about it. */
export function staleHtml(stale: Stale, on: Strip = {}): string {
  const { review, request, finished = false, refresh = true } = on
  const agent = request?.ended ? 'ended' : on.agent
  const ended = !!request && agent === 'ended'
  const running = !!request && !ended
  const changed = !finished && stale.is !== 'same'
  const behind = review && !finished ? behindText(review) : ''
  if (!changed && !behind && !request) return ''
  const busy = stale.is === 'refreshing'
  const said = running
    ? 'An agent is updating this review.'
    : ended
      ? 'The agent finished, and the review was not updated.'
      : changed
        ? 'The code has changed since this review.'
        : behind
  const more = [
    request?.to.label ? `<span class="stale-more">${esc(request.to.label)}</span>` : '',
    stale.is === 'failed'
      ? `<span class="stale-error" role="alert">Not refreshed: ${esc(stale.error)}</span>`
      : '',
  ].join('')
  const buttons = [
    running && agent ? agentState(agent as AgentState) : '',
    ended || (running && agent === 'unknown')
      ? `<button class="btn ghost" type="button" data-dismiss="${esc(request.id)}"><span>Dismiss</span></button>`
      : '',
    changed && refresh
      ? `<button class="btn outline" type="button" data-action="refresh"${busy ? ' disabled' : ''}>${busy ? '<span class="spinner"></span><span>Refreshing</span>' : `${ICON.refresh}<span>Refresh</span>`}</button>`
      : '',
    review && !running && (changed || behind)
      ? `<button class="btn outline" type="button" data-action="update" aria-haspopup="dialog"${busy ? ' disabled' : ''}>${ICON.send}<span>Update review</span></button>`
      : '',
  ].join('')
  return `<div class="stale-in"><span class="stale-text"><span>${esc(said)}</span>${more}</span>${buttons && `<span class="stale-acts">${buttons}</span>`}</div>`
}
