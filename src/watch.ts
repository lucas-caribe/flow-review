// What the worker follows with no page in view: reviews as they are saved, and the agents that hold a
// send or a request for a new review. It shows the desktop notifications, and records that an agent
// ended its turn without the review it was asked for. Chats are asked for by Orca's command-line tool,
// only while one is followed; a terminal agent is heard by `agent.status.changed`. A chat's turn ends
// when `orca agent wait` says so for the message it took; without such an answer, when the listing
// shows it done.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { DeliveryApi } from './deliver'
import { STARTING_MS, stateOf } from './live'
import type { SentTo } from './protocol'
import type { Reads } from './reviews'
import type { ListedAgent } from './send'

export const TIMING = { storeMs: 3000, chatMs: 10_000, keptMs: 24 * 3600_000 }
const FOLLOWS_KEY = 'follows'
const REVIEW_ID = /^[0-9]{8}-[0-9a-f]{6}$/

/** A send of a review's comments (`id` the send, `about` the review), or a request for a new review
 * (`id` the request). */
export type Followed = {
  kind: 'send' | 'request'
  id: string
  about: string
  to: SentTo
  /** When it went. */
  at: number
  /** The chat's last reply before it took the prompt, hashed. */
  reply: string | null
  /** The id of the message, while Orca can still say how the turn that took it stands. */
  wait?: string
  /** The agent was seen at work since. */
  worked?: boolean
  /** The chat's `updatedAt` when it was last found done: done twice with one value, it is finished. */
  done?: number | null
}

export const replyOf = (row: ListedAgent | undefined): string | null =>
  row?.lastAssistantMessage
    ? createHash('sha256').update(row.lastAssistantMessage).digest('hex').slice(0, 16)
    : null

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createWatcher(
  orca: OrcaWorkerApi,
  reads: Reads,
  delivery: DeliveryApi,
  store: () => string,
) {
  const follows = new Map<string, Followed>()
  let chats: ReturnType<typeof setInterval> | null = null
  let looking = false
  let stopped = false

  const folder = () => join(store(), 'reviews')
  const saved = (): string[] => {
    try {
      return readdirSync(folder()).filter((n) => REVIEW_ID.test(n))
    } catch {
      return []
    }
  }
  const titleOf = (id: string): string => {
    try {
      return String(JSON.parse(readFileSync(join(folder(), id, 'review.json'), 'utf8')).title)
    } catch {
      return id
    }
  }

  async function notify(title: string, body: string): Promise<void> {
    try {
      await orca.host.call('notifications.show', { title, body })
    } catch (e) {
      orca.log(`notification: ${messageOf(e)}`)
    }
  }

  /* The reviews that were there when the worker started are not announced. */
  const known = new Set(saved())
  const reviews = setInterval(() => {
    for (const id of saved()) {
      if (known.has(id)) continue
      known.add(id)
      void notify('Flow review ready', titleOf(id))
    }
  }, TIMING.storeMs)
  // The worker's process is Orca's to end: its own timers keep nothing alive.
  reviews.unref()

  const keep = () =>
    orca.storage
      .set(FOLLOWS_KEY, [...follows.values()] as never)
      .catch((e: unknown) => orca.log(`${FOLLOWS_KEY} was not kept: ${messageOf(e)}`))

  /** Asks for chats only while one is followed. */
  function pace(): void {
    const wanted = !stopped && [...follows.values()].some((f) => f.to.kind === 'chat')
    if (wanted) (chats ??= setInterval(() => void look(), TIMING.chatMs)).unref()
    else if (chats) {
      clearInterval(chats)
      chats = null
    }
  }

  /** The turn is over. One that did not succeed is not announced. */
  async function finished(f: Followed, succeeded = true): Promise<void> {
    if (!follows.delete(f.id)) return
    if (f.kind === 'send') {
      // The review may be deleted, and this not told yet.
      if (succeeded && reads.exists(f.about))
        await notify('Agent finished your comments', titleOf(f.about))
    } else
      await reads
        .requestStep({ do: 'end', id: f.id })
        .catch((e: unknown) => orca.log(`request ${f.id}: ${messageOf(e)}`))
  }

  function expire(): void {
    for (const [id, f] of follows) if (Date.now() - f.at > TIMING.keptMs) follows.delete(id)
  }

  /** Where the turn of a chat's message stands: Orca's word for it when it has one, else what the
   * listing shows of the chat. */
  async function check(f: Followed, rows: readonly ListedAgent[]): Promise<void> {
    const turn = f.wait ? await delivery.waited(f.wait) : 'unproven'
    if (turn === 'succeeded' || turn === 'failed') return finished(f, turn === 'succeeded')
    if (turn === 'unproven') delete f.wait
    const row = rows.find((a) => a.kind === 'chat' && a.orcaSessionId === f.to.chat)
    if (!row) {
      if (Date.now() - f.at >= STARTING_MS) follows.delete(f.id)
      return
    }
    const state = stateOf(row.state)
    if (state !== 'finished') {
      if (state !== 'unknown') f.worked = true
      f.done = null
    } else if (
      turn === 'unproven' &&
      (f.worked || (replyOf(row) !== null && replyOf(row) !== f.reply))
    ) {
      if (f.done === row.updatedAt) await finished(f)
      else f.done = row.updatedAt
    }
  }

  async function look(): Promise<void> {
    if (looking) return
    looking = true
    try {
      const rows = await delivery.listed()
      const before = JSON.stringify([...follows.values()])
      expire()
      const chatting = [...follows.values()].filter((f) => f.to.kind === 'chat')
      await Promise.all(chatting.map((f) => check(f, rows)))
      if (JSON.stringify([...follows.values()]) !== before) await keep()
    } catch (e) {
      orca.log(`chats followed: ${messageOf(e)}`)
    } finally {
      looking = false
      pace()
    }
  }

  orca.events.on('agent.status.changed', async (e) => {
    await ready
    if (!e.terminalId) return
    let changed = false
    for (const f of [...follows.values()]) {
      if (f.to.kind !== 'terminal' || (f.to.terminal ?? f.to.handle) !== e.terminalId) continue
      const state = stateOf(e.state)
      if ((state === 'working' || state === 'needs-you') && !f.worked) f.worked = changed = true
      else if (state === 'finished' && f.worked) {
        changed = true
        await finished(f)
      }
    }
    if (changed) await keep()
  })

  const ready = orca.storage.get(FOLLOWS_KEY).then(
    (got) => {
      for (const f of Array.isArray(got) ? (got as unknown as Followed[]) : [])
        if (f && typeof f.id === 'string' && f.to && !follows.has(f.id)) follows.set(f.id, f)
      expire()
      pace()
    },
    (e: unknown) => orca.log(`${FOLLOWS_KEY} could not be read: ${messageOf(e)}`),
  )

  return {
    async follow(f: Followed): Promise<void> {
      await ready
      if (f.kind === 'send' && !reads.exists(f.about)) return
      follows.set(f.id, f)
      await keep()
      pace()
    },
    /** Whether the end of the agent's turn on `id` is still waited for. */
    async follows(id: string): Promise<boolean> {
      await ready
      return follows.has(id)
    },
    /** Review `id` was deleted: the agents that hold its comments are followed no more. */
    async drop(id: string): Promise<void> {
      await ready
      const held = [...follows.values()].filter((f) => f.kind === 'send' && f.about === id)
      if (!held.length) return
      for (const f of held) follows.delete(f.id)
      await keep()
      pace()
    },
    stop(): void {
      stopped = true
      clearInterval(reviews)
      pace()
    },
  }
}
export type Watcher = ReturnType<typeof createWatcher>
