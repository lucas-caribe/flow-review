// The state of the agent a send went to, from what Orca lists: a chat by `orca agent list`, one in a
// terminal by the host's `agents.list`. Pure, so the tests drive it.
import type { AgentState, SentTo } from './protocol'
import type { ListedAgent } from './send'

/** Orca's state of an agent, as the page names it. */
export function stateOf(state: string): AgentState {
  if (state === 'working') return 'working'
  if (state === 'blocked' || state === 'waiting') return 'needs-you'
  return state === 'done' ? 'finished' : 'unknown'
}

/** The most rows the host's `agents.list` answers: a list that long may leave some out. */
export const AGENTS_MAX = 50
/** Orca can take this long to list an agent it was asked to start. */
export const STARTING_MS = 60_000

/** What it means that Orca does not list the agent. */
export const missing = (to: SentTo, age: number): AgentState =>
  to.started && age < STARTING_MS ? 'starting' : 'closed'

export function chatState(to: SentTo, chats: readonly ListedAgent[], age: number): AgentState {
  // A launch that did not say which chat it started.
  if (!to.chat) return 'unknown'
  const row = chats.find((a) => a.kind === 'chat' && a.orcaSessionId === to.chat)
  return row ? stateOf(row.state) : missing(to, age)
}

/** `rows` are the agents of the workspace, `terminals` whether the terminal is still open there. */
export function terminalState(
  to: SentTo,
  rows: readonly { terminalId: string | null; state: string }[],
  open: boolean | null,
  age: number,
): AgentState {
  const id = to.terminal ?? to.handle
  const row = rows.find((a) => !!id && a.terminalId === id)
  if (row) return stateOf(row.state)
  // A handle of Orca's command-line tool need not be the id the host lists.
  if (!to.terminal || rows.length >= AGENTS_MAX) return 'unknown'
  if (open && to.started && age < STARTING_MS) return 'starting'
  return open === null ? 'unknown' : 'closed'
}
