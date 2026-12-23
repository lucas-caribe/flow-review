// Hands a prompt to an agent in one workspace: an open chat, or a new agent started there. It knows
// nothing of reviews: frontends/orca/src/sends.ts says what the prompt is, and records what became of it. An agent
// that already runs in a terminal is never typed into, so it is not a target.
import type { OrcaWorkerApi } from 'orca/worker'
import { runOrca, saidError } from './orca'
import type { Delivery, Sent, SentTo, Session, Surface, Target, TargetsResult } from './protocol'
import {
  chatLaunchArgs,
  chatSendArgs,
  chatWaitArgs,
  FALLBACK_AGENT,
  NO_CHAT_SURFACE,
  parseAgentList,
  parseInstalled,
  parseLaunch,
  parseSurface,
  parseWait,
  sendRequestId,
  targetsIn,
  UNKNOWN_OPERATION,
  type Agent,
  type ListedAgent,
  type SendError,
  type Turn,
  type Ws,
} from './send'

/** How long Orca's tool may take. A prompt is not taken back, so sending gets more time. */
export const ORCA_TIMEOUTS = { listMs: 15_000, sendMs: 20_000, launchMs: 45_000 }
/** A target takes no other prompt for this long after one. */
export const COOLDOWN = { ms: 5000, now: (): number => Date.now() }

const SURFACE_KEY = 'send.surface'
const AGENT_KEY = 'send.agent'

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const sentence = (s: string): string => `${s.replace(/[.\s]+$/, '')}.`

export type Choice = { target: unknown; surface: unknown }
/** What a prompt is about to go to, and what became of it. */
export type Handed = {
  sent: Sent
  to: SentTo
  /** The id of the message a chat took, for `waited`. */
  request?: string
}

export function createDelivery(orca: OrcaWorkerApi, orcaBin: () => string | null) {
  /** By target: when it takes a prompt again. Infinity while one is on its way. */
  const busyUntil = new Map<string, number>()

  async function tool(args: string[], timeout: number): Promise<string> {
    const bin = orcaBin()
    if (!bin) throw new Error("Orca's command-line tool was not found")
    return runOrca(bin, args, timeout)
  }

  let listing: Promise<ListedAgent[]> | null = null
  /** The agents of every workspace. Those who ask at once share one run. */
  const listed = (): Promise<ListedAgent[]> =>
    (listing ??= tool(['agent', 'list', '--json'], ORCA_TIMEOUTS.listMs)
      .then(parseAgentList)
      .finally(() => (listing = null)))

  /** Claude alone when Orca's list cannot be read: the host still starts it in a terminal. */
  async function installed(): Promise<Agent[]> {
    if (!orcaBin()) return [FALLBACK_AGENT]
    try {
      const agents = parseInstalled(
        await tool(['agent', 'installed', '--json'], ORCA_TIMEOUTS.listMs),
      )
      return agents.length ? agents : [FALLBACK_AGENT]
    } catch (e) {
      orca.log(`installed agents: ${messageOf(e)}`)
      return [FALLBACK_AGENT]
    }
  }

  async function look(ws: Ws, writer?: Session) {
    let chatError: string | null = null
    const chats = listed().catch((e: unknown): ListedAgent[] => {
      chatError = messageOf(e)
      orca.log(`chats: ${chatError}`)
      return []
    })
    const [rows, agents] = await Promise.all([chats, installed()])
    return { targets: targetsIn(ws, rows, agents, writer), chats: rows, chatError }
  }

  async function terminals(ws: Ws): Promise<boolean> {
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId: ws.id })
      return agents.some((a) => !!a.terminalId)
    } catch (e) {
      orca.log(`agents of ${ws.id}: ${messageOf(e)}`)
      return false
    }
  }

  const remembered = async (key: string): Promise<unknown> =>
    orca.storage.get(key).catch((e: unknown) => {
      orca.log(`${key} could not be read: ${messageOf(e)}`)
      return null
    })

  /** Sends `text` to `t`. A rejection is an Orca error: `mayHaveGone` tells whether it went. */
  async function hand(t: Target, surface: Surface | null, text: string): Promise<Handed> {
    const to = { workspace: t.workspaceId, agent: t.agent, label: t.label }
    if (t.kind === 'chat') {
      const out = await tool(chatSendArgs(t.sessionId, text), ORCA_TIMEOUTS.sendMs)
      let answer: { ok?: unknown } | null = null
      try {
        answer = JSON.parse(out)
      } catch {}
      if (answer?.ok === false)
        throw Object.assign(
          new Error(saidError(answer).message ?? 'the chat did not take it'),
          saidError(answer),
        )
      // The tool ran and says neither that the chat took it nor that it did not.
      if (answer?.ok !== true)
        throw Object.assign(new Error('orca agent send did not answer JSON'), {
          unknownOutcome: true,
        })
      const request = sendRequestId(answer)
      return {
        sent: { target: t, delivery: 'delivered' },
        to: { kind: 'chat', chat: t.sessionId, ...to },
        ...(request ? { request } : {}),
      }
    }
    if (surface === 'chat') {
      const got = parseLaunch(
        await tool(chatLaunchArgs(t.workspaceId, text, t.agent), ORCA_TIMEOUTS.launchMs),
      )
      const { to: session, ...how } = got
      return {
        sent: { target: t, ...how },
        to: { kind: got.surface, ...session, ...to, started: true },
      }
    }
    const { terminalId } = await orca.host.call('agent.launch', {
      workspaceId: t.workspaceId,
      agent: t.agent,
      prompt: text,
    })
    return {
      sent: { target: t, delivery: 'pending', surface: 'terminal' },
      to: { kind: 'terminal', terminal: terminalId, ...to, started: true },
    }
  }

  /** Whether a prompt whose send failed with `e` may have gone all the same. */
  function mayHaveGone(t: Target, surface: Surface | null, e: SendError): boolean {
    if (e.timedOut || (e as { code?: unknown }).code === 'timeout' || e.unknownOutcome) return true
    if (e.operationId || e.orcaCode === UNKNOWN_OPERATION) return true
    // The tool started, and ended without saying why.
    return !!e.exited && !e.orcaCode && (t.kind === 'chat' || surface === 'chat')
  }

  /** How the turn that took a message stands. Orca's tool ends with an error for most answers, so
   * what it printed is read either way. */
  async function waited(requestId: string): Promise<Turn> {
    try {
      return parseWait(await tool(chatWaitArgs(requestId), ORCA_TIMEOUTS.listMs))
    } catch (e) {
      return parseWait((e as SendError).stdout ?? '')
    }
  }

  return {
    listed,
    waited,

    /** Where a prompt can go in `ws`. `writer`'s chat comes first. */
    async targets(ws: Ws, writer?: Session): Promise<TargetsResult> {
      const [{ targets, chatError }, running, surface, agent] = await Promise.all([
        look(ws, writer),
        terminals(ws),
        remembered(SURFACE_KEY),
        remembered(AGENT_KEY),
      ])
      return {
        targets,
        chatError,
        terminals: running,
        surface: parseSurface(surface) ?? 'chat',
        agent: typeof agent === 'string' && agent ? agent : null,
        canChat: !!orcaBin(),
      }
    },

    async setSurface(value: unknown): Promise<Surface> {
      const surface = parseSurface(value)
      if (!surface) throw new Error('surface must be chat or terminal')
      await orca.storage.set(SURFACE_KEY, surface)
      return surface
    },

    /** Sends `text` to the target `choice` names among those Orca lists in `ws` now. `before` runs when
     * all is checked, with who it goes to and, for an open chat, its row as listed; when it answers false nothing is sent, and neither when this
     * rejects. A send that may have gone resolves with the delivery `unknown`. */
    async send(
      ws: Ws,
      choice: Choice,
      text: string,
      before: (to: SentTo, chat?: ListedAgent) => Promise<boolean>,
    ): Promise<Handed | null> {
      const asked = (choice.target ?? {}) as {
        kind?: unknown
        sessionId?: unknown
        agent?: unknown
      }
      const key = asked.kind === 'chat' ? `chat:${asked.sessionId}` : `new:${asked.agent}`
      const now = await look(ws)
      const t = now.targets.find((x) => x.key === key)
      if (!t)
        throw new Error(
          asked.kind === 'chat'
            ? now.chatError
              ? `The chats of this workspace could not be read: ${sentence(now.chatError)} Nothing was sent.`
              : 'That chat is closed or waits on you now. Nothing was sent: pick again.'
            : 'Orca does not list that agent as installed now. Nothing was sent: pick again.',
        )
      const surface = t.kind === 'new' ? parseSurface(choice.surface) : null
      if (t.kind === 'new' && !surface)
        throw new Error('Pick whether the agent starts in a chat or a terminal. Nothing was sent.')
      if (surface === 'chat' && !orcaBin())
        throw new Error(
          "Orca's command-line tool was not found, so no chat can start. Nothing was sent: pick Terminal.",
        )
      const gate = `${ws.id} ${t.key}`
      if ((busyUntil.get(gate) ?? 0) > COOLDOWN.now())
        throw new Error(
          `Something just went to ${t.label}. Nothing was sent: wait a few seconds and try again.`,
        )
      busyUntil.set(gate, Infinity)
      try {
        const kind = t.kind === 'chat' ? 'chat' : surface!
        const planned: SentTo = {
          kind,
          ...(t.kind === 'chat' ? { chat: t.sessionId } : { started: true }),
          workspace: t.workspaceId,
          agent: t.agent,
          label: t.label,
        }
        let going = false
        try {
          going = await before(
            planned,
            t.kind === 'chat' ? now.chats.find((a) => a.orcaSessionId === t.sessionId) : undefined,
          )
        } finally {
          if (!going) busyUntil.delete(gate)
        }
        if (!going) return null
        try {
          const done = await hand(t, surface, text)
          if (t.kind === 'new')
            await orca.storage
              .set(AGENT_KEY, t.agent)
              .catch((e: unknown) => orca.log(`${AGENT_KEY} was not kept: ${messageOf(e)}`))
          return done
        } catch (raw) {
          const e = raw as SendError
          orca.log(`prompt to ${t.key}: ${messageOf(e)}`)
          if (mayHaveGone(t, surface, e)) {
            const unknown: Delivery = 'unknown'
            const note = e.timedOut ? 'Orca did not answer in time.' : sentence(messageOf(e))
            return {
              sent: { target: t, delivery: unknown, ...(surface ? { surface } : {}), note },
              to: planned,
            }
          }
          if (e.orcaCode === NO_CHAT_SURFACE) {
            const why = messageOf(e).trim()
            throw new Error(
              `Orca cannot open this agent as a chat here${/^[a-z_]+$/.test(why) ? '' : `: ${why.replace(/\.$/, '')}`}. Nothing was sent: pick Terminal.`,
              { cause: raw },
            )
          }
          throw new Error(`Orca did not take it: ${sentence(messageOf(e))} Nothing was sent.`, {
            cause: raw,
          })
        }
      } finally {
        if (busyUntil.has(gate)) busyUntil.set(gate, COOLDOWN.now() + COOLDOWN.ms)
      }
    },
  }
}
export type DeliveryApi = ReturnType<typeof createDelivery>
