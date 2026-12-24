// Sending the comments and failed tests to an agent, as the tab shows it: what is new since the last
// send, the dialog with its preview, and the state of the agent. The picker and the receipt are
// frontends/orca/ui/target.ts. No DOM, so the tests drive it against the real worker.
import type {
  AgentInput,
  AgentPost,
  AgentResult,
  AgentState,
  Feedback,
  Send,
  SendDocument,
  SendInput,
  SendResult,
  SendScope,
  SendView,
  Sent,
  Surface,
} from '../src/protocol'
import type { FeedbackStore } from './feedback'
import { count } from './model'
import { messageOf, readDocument, type Ask } from './session'
import { choiceOf, extraHtml, picked, pickerHtml, pickerOf, type Picker } from './target'
import { errorHtml, esc, ICON } from './view'

/* What counts as sent (docs/store.md, "Sends"): the rule the command has too. */

/** The sends of a review that went. */
const wentOf = (data: Feedback): Send[] =>
  data.sends.filter((s) => s.outcome === 'delivered' || s.outcome === 'pending')

/** Whether a send that went holds the comment or test `id` as it is now. */
export const wasSent = (
  data: Feedback,
  kind: 'comments' | 'tests',
  id: string,
  entry: { updated?: string },
): boolean => wentOf(data).some((s) => s[kind][id] === (entry.updated ?? ''))
export const noteSent = (data: Feedback): boolean =>
  !!data.overall.trim() && wentOf(data).some((s) => s.overall === data.overallUpdated)

/** How much there is to send, and how much of it no send holds as it is now. */
export function toSend(data: Feedback): { all: number; fresh: number } {
  const failed = Object.entries(data.tests).filter(([, t]) => t.result === 'fail')
  const note = data.overall.trim() ? 1 : 0
  return {
    all: data.comments.length + failed.length + note,
    fresh:
      data.comments.filter((c) => !wasSent(data, 'comments', c.id, c)).length +
      failed.filter(([id, t]) => !wasSent(data, 'tests', id, t)).length +
      (note && !noteSent(data) ? 1 : 0),
  }
}

/** The last send when it may have arrived and nobody knows: another one could be the second. */
export const doubtful = (data: Feedback | null): Send | null => {
  const last = data?.sends.at(-1)
  return last && ['sending', 'unconfirmed', 'unknown'].includes(last.outcome) ? last : null
}

/* The dialog. */

/** Longer than the worker waits for the store and for Orca together. */
export const SEND_TIMEOUT_MS = 120_000

export type Sending = {
  root: string
  id: string
  /** The preview or the targets are being read. */
  loading: boolean
  /** The send is on its way. */
  busy: boolean
  doc: SendDocument | null
  scope: SendScope
  picker: Picker | null
  extra: string
  error: string
  /** The feedback changed after the preview, so that nothing was sent and the preview is another. */
  changed: boolean
  sent: Sent | null
}
export const viewOf = (s: Sending): SendView | null => s.doc && s.doc[s.scope]
export const canSend = (s: Sending): boolean =>
  !s.loading && !s.busy && !!viewOf(s)?.key && !!s.picker && !!picked(s.picker)

type Shown = { root: string; review: { id: string } | null; feedback: FeedbackStore }

/** `on` answers what the page shows; `changed` runs after each change of the dialog. */
export function createSender(ask: Ask, on: () => Shown | null, changed: () => void) {
  let state: Sending | null = null

  /** Reads the preview and the targets. What was typed and picked stays. */
  async function load(s: Sending): Promise<void> {
    s.loading = true
    changed()
    const at = { root: s.root, id: s.id }
    const failed = (e: unknown) => {
      s.error ||= messageOf(e)
      return null
    }
    // A field that saves on its own may hold what was typed last.
    const here = on()
    if (here?.root === s.root && here.review?.id === s.id) await here.feedback.flush()
    const [doc, targets] = await Promise.all([
      readDocument(ask, 'review.sendPreview', at).then((got) => got.value as SendDocument, failed),
      ask('review.targets', at).then((got) => pickerOf(got as never, s.picker), failed),
    ])
    s.doc = doc
    s.picker = targets ?? s.picker
    s.loading = false
    if (state === s) changed()
  }

  return {
    get state(): Sending | null {
      return state
    },
    /** Opens the dialog for the review on screen. Resolves when it has loaded. */
    async open(): Promise<void> {
      const here = on()
      if (!here?.review || state) return
      state = {
        root: here.root,
        id: here.review.id,
        loading: true,
        busy: false,
        doc: null,
        scope: 'new',
        picker: null,
        extra: '',
        error: '',
        changed: false,
        sent: null,
      }
      await load(state)
    },
    /** False while a send is on its way: its outcome would be lost. */
    close(): boolean {
      if (!state || state.busy) return false
      state = null
      changed()
      return true
    },
    async retry(): Promise<void> {
      if (!state || state.loading || state.busy) return
      state.error = ''
      await load(state)
    },
    dismiss(): void {
      if (state) state.error = ''
      changed()
    },
    scope(scope: SendScope): void {
      if (state && !state.busy) state.scope = scope
      changed()
    },
    pick(key: string): void {
      if (state?.picker && !state.busy) state.picker.choice = key
      changed()
    },
    /** What a new agent starts as: used for this send, and remembered for the next. */
    surface(surface: Surface): void {
      const p = state?.picker
      if (!p || state!.busy || (surface === 'chat' && !p.canChat)) return
      p.surface = surface
      changed()
      ask('review.setSurface', { surface }).catch(() => {})
    },
    type(extra: string): void {
      if (state) state.extra = extra
    },

    /** Sends what the dialog shows. True when it went, or may have. */
    async send(): Promise<boolean> {
      const s = state
      if (!s || !canSend(s)) return false
      const target = picked(s.picker!)!
      s.busy = true
      s.error = ''
      s.changed = false
      changed()
      const input: SendInput = {
        root: s.root,
        id: s.id,
        send: s.doc!.send,
        scope: s.scope,
        key: viewOf(s)!.key,
        ...choiceOf(s.picker!, target),
        ...(s.extra.trim() ? { extra: s.extra } : {}),
      }
      try {
        const got = (await ask('review.send', input, SEND_TIMEOUT_MS)) as SendResult
        if (!got.changed) {
          s.sent = got
          return true
        }
        s.changed = true
      } catch (e) {
        const lost =
          (e as { code?: unknown } | null)?.code === 'timeout' || /timed? ?out/i.test(messageOf(e))
        s.error = lost
          ? `Orca did not answer in time, so this may have been sent. Look at ${target.label} before you send it again.`
          : messageOf(e)
      } finally {
        s.busy = false
        changed()
      }
      // Who can take it now, and what it would hold.
      await load(s)
      return false
    },
  }
}
export type Sender = ReturnType<typeof createSender>

/* The agent the last send went to. */

/** The least time from one answer about the agent to the next question. */
export const AGENT_MS = 10_000
const STARTING_MS = 3000

/** The send whose agent the header shows. */
export const followed = (data: Feedback | null): Send | null =>
  data?.sends.filter((s) => s.outcome !== 'sending').at(-1) ?? null

/** `on` answers the send to follow; `changed` runs after each change of the state. */
export function createAgentWatch(
  ask: Ask,
  on: () => AgentInput | null,
  changed: () => void,
  now: () => number = Date.now,
) {
  let state: AgentResult | null = null
  let about = ''
  let asking = false
  let next = 0
  /** Counts the posts: an answer that began before one is older than it. */
  let heard = 0

  const named = () => {
    const at = on()
    return at ? `${at.root} ${at.id} ${at.send}` : ''
  }
  const set = (to: AgentResult | null) => {
    if (to?.state === state?.state && to?.show === state?.show) return
    state = to
    changed()
  }
  /** Another send may be the last one: what was known of the agent goes. */
  function follow(): void {
    if (named() === about) return
    about = named()
    next = 0
    state = null
  }

  return {
    get state(): AgentResult | null {
      follow()
      return state
    },
    /** Asks for the state when it is time to; `soon`: now. An agent that is gone is asked for only
     * then, as a chat can be opened again. */
    async look(soon = false): Promise<void> {
      follow()
      const at = on()
      if (!at || asking || (!soon && (now() < next || state?.state === 'closed'))) return
      asking = true
      const was = about
      const before = heard
      let got: AgentResult
      try {
        got = (await ask('review.agent', at)) as AgentResult
      } catch {
        got = { state: 'unknown', show: false }
      }
      asking = false
      if (was !== named()) return
      next = now() + (got.state === 'starting' ? STARTING_MS : AGENT_MS)
      if (before === heard) set(got)
    },
    /** The worker heard of a change. */
    posted({ root, id, send, state: to, show }: AgentPost): void {
      follow()
      if (`${root} ${id} ${send}` !== about) return
      heard++
      set({ state: to, show })
    },
  }
}

/* The markup. */

export const STATES: Record<AgentState, string> = {
  working: 'Working',
  'needs-you': 'Waiting on you',
  finished: 'Finished',
  starting: 'Starting',
  closed: 'Agent closed',
  unknown: 'State unknown',
}

/** Whether a send is a prompt the reviewer copied from an HTML page: there is no agent to follow. */
export const fromPage = (send: Pick<Send, 'to'> | null | undefined): boolean =>
  send?.to.kind === 'page'
/** Stands where the agent's state is, for such a send. */
export const pageSendHtml = (): string =>
  `<span class="agent-state is-page" title="Its prompt was copied from the HTML page, so Orca does not know which agent has it">${ICON.file}<span class="agent-name"><span class="page-from">Sent from </span>HTML page</span></span>`

/** The state of the agent, beside the button, once it is known. It leads to the agent where Orca can
 * show it. */
export function agentHtml(send: Send, now: AgentResult | null): string {
  if (fromPage(send)) return pageSendHtml()
  if (!now) return ''
  const name = send.to.label || 'The agent'
  const inner = `<span class="agent-dot"></span><span class="agent-name">${STATES[now.state]}</span>`
  const what = `${name}: ${STATES[now.state].toLowerCase()}`
  if (now.show)
    return `<button class="agent-state" type="button" data-action="agent" data-state="${now.state}" aria-label="${esc(`${what}. Show it in Orca`)}" title="${esc(`${what}. Press to show it`)}">${inner}</button>`
  return `<span class="agent-state" data-state="${now.state}" title="${esc(what)}">${inner}</span>`
}

/** The header's button, with how much is new. */
export function sendButtonHtml(data: Feedback | null): string {
  const { all, fresh } = data ? toSend(data) : { all: 0, fresh: 0 }
  const title = !all
    ? 'There are no comments or failed tests to send'
    : fresh
      ? `Send ${fresh} new to an agent`
      : 'Everything here was sent'
  return `<button class="btn outline send-button" type="button" data-action="send" aria-haspopup="dialog" aria-label="Send to agent${fresh ? `, ${fresh} new` : ''}" title="${title}"${all ? '' : ' disabled'}>${ICON.send}<span class="send-name">Send to agent</span>${fresh ? `<span class="n">${fresh}</span>` : ''}</button>`
}

/** What a view holds, in words. */
export function holds(v: SendView): string {
  const parts = [
    v.comments ? count(v.comments, 'comment') : '',
    v.tests ? count(v.tests, 'failed test') : '',
    v.note ? 'the overall note' : '',
  ].filter(Boolean)
  const last = parts.pop()
  return parts.length ? `${parts.join(', ')} and ${last}` : (last ?? '')
}
const size = (v: SendView) => v.comments + v.tests + +v.note

/** The dialog's first notices: a last send that may have arrived, texts that are not in this one, and
 * a preview that is not the one that was refused. */
function noticesHtml(s: Sending, last: Send | null, writing: number): string {
  const notice = (name: string, why: string) =>
    `<div class="sent is-warn" role="status">${ICON.warn}<div class="sent-text"><p class="sent-name">${name}</p><p>${why}</p></div></div>`
  const out = [
    s.changed
      ? notice(
          'Nothing was sent: the comments changed',
          'Below is what they are now. Look at it, then send again.',
        )
      : '',
    last && !s.busy
      ? notice(
          'The last send may have arrived',
          `Orca did not confirm it. Look at ${esc(last.to.label || 'the agent')} before you send again.`,
        )
      : '',
    writing
      ? notice(
          `${count(writing, 'comment')} not saved yet`,
          `Save ${writing === 1 ? 'it' : 'them'} first to send ${writing === 1 ? 'it' : 'them'} along.`,
        )
      : '',
  ].join('')
  return out && `<div class="send-notices">${out}</div>`
}

/** The text the agent reads, with the switch between what is new and everything. */
function readsHtml(s: Sending): string {
  const label = '<span class="label" id="reads-label">What the agent reads</span>'
  const v = viewOf(s)
  if (!v)
    return s.loading
      ? `<div class="reads-head">${label}</div><div class="send-text" aria-busy="true"><span class="sk sk-line"></span><span class="sk sk-line"></span><span class="sk sk-line sk-short"></span></div>`
      : ''
  const { new: fresh, all } = s.doc!
  const both = fresh.key !== all.key
  const option = (scope: SendScope, name: string, n: number) =>
    `<button class="menu-seg-opt" type="button" data-act="scope-${scope}" aria-pressed="${s.scope === scope}"${s.busy ? ' disabled' : ''}>${name}<span class="n">${n}</span></button>`
  const seg = both
    ? `<span class="menu-seg" role="group" aria-label="What to send">${option('new', 'New', size(fresh))}${option('all', 'All', size(all))}</span>`
    : ''
  const before = s.scope === 'all' ? size(all) - size(fresh) : 0
  const sum = v.key
    ? `<span class="reads-sum">${holds(v)}${before ? `, ${before} sent before` : ''}</span>`
    : ''
  const body = v.key
    ? `<pre class="send-text" tabindex="0" role="region" aria-labelledby="reads-label">${esc(v.text)}</pre>`
    : `<p class="send-text is-none">${size(all) ? 'Nothing is new or edited since the last send. Pick All to send everything again.' : 'There are no comments or failed tests to send.'}</p>`
  return `<div class="reads-head">${label}${sum}${seg}</div>${body}`
}

/** The line the agent is given, which names what it reads. */
const promptHtml = (s: Sending): string =>
  !s.doc && !s.loading
    ? ''
    : `<div class="label">Prompt</div>${s.doc ? `<p class="send-text is-prompt">${esc(s.doc.prompt)}</p>` : '<div class="send-text is-prompt"><span class="sk sk-line"></span></div>'}`

/** The parts of the dialog before a send, in their order. `last` is a send that may have arrived, and
 * `writing` how many comments have a text that is not saved. */
export function sendParts(
  s: Sending,
  last: Send | null,
  writing: number,
): { key: string; html: string }[] {
  const parts = [
    { key: 'notices', html: noticesHtml(s, last, writing) },
    { key: 'target', html: s.picker || s.loading ? pickerHtml(s.picker, 'target', s.busy) : '' },
    { key: 'reads', html: readsHtml(s) },
    { key: 'prompt', html: promptHtml(s) },
    { key: 'extra', html: extraHtml() },
  ].filter((p) => p.html)
  // An alert is read out as its text comes, so its place is there before.
  const error = s.error ? errorHtml(s.error, s.doc && s.picker ? 'dismiss' : 'retry') : ''
  return [...parts, { key: 'error', html: error }]
}
