// Handing a prompt to an agent, whatever the prompt is about: who it goes to, the menu that picks, the
// words added to it, and what became of it. frontends/orca/ui/send.ts uses it for a review's comments. Markup and
// plain functions; the page wires them.
import type { SendInput, Sent, Surface, Target, TargetsResult } from '../src/protocol'
import type { MenuSpec } from './menu'
import { esc, ICON } from './view'

/** The most characters "Add to the prompt" takes (`EXTRA_MAX` in frontends/orca/src/send.ts; a test compares them). */
export const EXTRA_MAX = 2000

/** The targets of a workspace and the one picked. */
export type Picker = {
  targets: Target[]
  choice: string
  surface: Surface
  canChat: boolean
  terminals: boolean
  /** Why the chats could not be read. */
  chatError: string | null
}
export const picked = (p: Picker): Target | undefined => p.targets.find((t) => t.key === p.choice)

/** What the menu holds after an answer of the worker. A choice made before stays while it is still
 * offered; else the chat that wrote the review, then the new agent picked last, then any new agent. */
export function pickerOf(got: TargetsResult, was?: Picker | null): Picker {
  const { targets, canChat, terminals, chatError } = got
  const first =
    targets.find((t) => t.key === was?.choice) ??
    targets.find((t) => t.kind === 'chat' && t.wrote) ??
    targets.find((t) => t.kind === 'new' && t.agent === got.agent) ??
    targets.find((t) => t.kind === 'new') ??
    targets[0]
  const surface = canChat ? (was?.surface ?? got.surface) : 'terminal'
  return { targets, choice: first?.key ?? '', surface, canChat, terminals, chatError }
}

/** The part of a request that names the target. */
export const choiceOf = (p: Picker, t: Target): Pick<SendInput, 'target' | 'surface'> =>
  t.kind === 'chat'
    ? { target: { kind: 'chat', sessionId: t.sessionId } }
    : { target: { kind: 'new', agent: t.agent }, surface: p.surface }

const surfaceName = (s: Surface) => (s === 'terminal' ? 'Terminal' : 'Chat')
const surfaceIcon = (s: Surface) => (s === 'terminal' ? ICON.terminal : ICON.chat)
const targetIcon = (t: Target) => (t.kind === 'chat' ? ICON.chat : ICON.plus)

const WROTE = 'wrote this review'
/** A target's second line. */
export function targetDetail(t: Target, surface: Surface): string {
  if (t.kind === 'new') return `Opens in a ${surface === 'chat' ? 'chat' : 'terminal'}`
  const state = t.state === 'working' ? 'Chat, working: reads it after its turn' : 'Chat, idle'
  return t.wrote ? `${state}, ${WROTE}` : state
}

export const TERMINALS_NOTE =
  'Agents already running in a terminal are not listed: nothing is typed into a terminal.'

export function pickerMenu(
  p: Picker,
  set: { pick(key: string): void; surface(s: Surface): void },
): MenuSpec {
  const chats = p.targets.filter((t) => t.kind === 'chat')
  const fresh = p.targets.filter((t) => t.kind === 'new')
  const item = (t: Target) => ({
    value: t.key,
    label: t.label,
    detail: targetDetail(t, p.surface),
    icon: targetIcon(t),
    ...(t.kind === 'new'
      ? { describe: `Opens in ${surfaceName(p.surface)}. Left and Right switch it.` }
      : {}),
  })
  const notes = [
    p.chatError ? `The chats could not be read: ${p.chatError}` : '',
    p.terminals ? TERMINALS_NOTE : '',
  ].filter(Boolean)
  return {
    label: 'Send to',
    current: p.choice,
    pick: set.pick,
    groups: [
      ...(chats.length ? [{ label: 'Open chats', items: chats.map(item) }] : []),
      ...(fresh.length ? [{ label: 'New agent', items: fresh.map(item) }] : []),
    ],
    ...(fresh.length
      ? {
          footer: {
            label: 'Open a new agent in',
            value: p.surface,
            forItems: fresh.map((t) => t.key),
            options: (['chat', 'terminal'] as const).map((s) => ({
              value: s,
              label: surfaceName(s),
              icon: surfaceIcon(s),
              ...(s === 'chat' && !p.canChat
                ? { disabled: true, title: "Orca's command-line tool was not found" }
                : {}),
            })),
            set: (v: string) => set.surface(v === 'terminal' ? 'terminal' : 'chat'),
            said: (v: string) => `Opens in ${surfaceName(v === 'terminal' ? 'terminal' : 'chat')}`,
          },
        }
      : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  }
}

/** The field that shows the picked target and opens the menu `menu`. `p` is null while it loads. */
export function pickerHtml(p: Picker | null, menu: string, busy: boolean): string {
  const label = '<div class="label">Send to</div>'
  if (!p) return `${label}<div class="target is-still"><span class="sk sk-line"></span></div>`
  const t = picked(p)
  if (!t)
    return `${label}<div class="target is-still">${ICON.warn}<span class="target-text"><span class="target-name">No agent to send to</span><span class="target-place">${esc(p.chatError ?? 'Orca lists no chat here and no installed agent')}</span></span></div>`
  const detail = targetDetail(t, p.surface)
  const surface =
    t.kind === 'new' ? `<span class="target-surface">${surfaceIcon(p.surface)}</span>` : ''
  return `${label}<button class="target" type="button" data-act="target" data-menu="${esc(menu)}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`Send to: ${t.label}. ${detail}`)}"${busy ? ' disabled' : ''}>${targetIcon(t)}<span class="target-text"><span class="target-name" title="${esc(t.label)}">${esc(t.label)}</span><span class="target-place">${esc(detail)}</span></span>${surface}${ICON.chevron}</button>`
}

/** The field for words of the person's own. Its text and whether it is off are set on the page. */
export const extraHtml = (): string =>
  `<label class="label" for="extra">Add to the prompt <span class="n">optional</span></label><div class="field"><textarea class="input" id="extra" rows="2" maxlength="${EXTRA_MAX}" placeholder="More for the agent, sent after the prompt"></textarea></div>`

/** The foot of the dialog. `ready`: there is something to send and someone to take it. */
export const footHtml = (mod: string, ready: boolean, busy: boolean): string =>
  `<span class="hint"><span class="nw"><kbd>${esc(mod)}</kbd><kbd>Enter</kbd> to send</span></span><span class="dlg-actions"><button class="btn ghost" type="button" data-act="cancel"${busy ? ' disabled' : ''}><span>Cancel</span></button><button class="btn primary" type="button" data-act="send"${ready && !busy ? '' : ' disabled'}>${busy ? '<span class="spinner"></span><span>Sending</span>' : `${ICON.send}<span>Send</span>`}</button></span>`

export const receiptFootHtml = (): string =>
  '<span class="dlg-actions"><button class="btn primary" type="button" data-act="cancel"><span>Close</span></button></span>'

/** Whether the prompt may not have arrived, or there is more to read than that it did. */
export const needsReading = (s: Sent): boolean =>
  !['delivered', 'pending'].includes(s.delivery) || !!s.why || !!s.note

/** What became of a prompt. */
export function receiptHtml(s: Sent): string {
  const t = s.target
  const chat = s.surface === 'chat'
  const warn = !['delivered', 'pending'].includes(s.delivery)
  const who = t.kind === 'chat' ? t.label : `a new ${t.agentName} ${chat ? 'chat' : 'terminal'}`
  const queued = t.kind === 'chat' && t.state === 'working'
  const [said, then] = {
    delivered: [
      queued ? `Queued for ${who}` : `Sent to ${who}`,
      queued ? 'It reads it after its turn.' : '',
    ],
    pending: [`Started ${who}`, 'Orca hands it the prompt as it starts.'],
    unconfirmed: [
      `Started ${who}`,
      'Orca could not confirm that the prompt arrived. Look there before you send again.',
    ],
    unknown: [
      `This may have reached ${who}`,
      'Orca did not say whether it did. Look there before you send again.',
    ],
    'not-delivered': [
      `Started ${who}, without the prompt`,
      'The prompt did not reach it, so nothing counts as sent.',
    ],
  }[s.delivery]
  const lines = [then, s.why ? `Orca opened a terminal instead of a chat: ${s.why}` : '', s.note]
  return `<div class="sent${warn ? ' is-warn' : ''}" role="status">${warn ? ICON.warn : ICON.checkCircle}<div class="sent-text"><p class="sent-name">${esc(said)}</p>${lines.map((l) => (l ? `<p>${esc(l)}</p>` : '')).join('')}</div></div>`
}
