// New reviews asked for from the sidebar: what can be compared, the request that goes to an agent, and
// the state of what the list of reviews shows. The prompt is one line that names the request; what to
// review is stored with it (docs/store.md, "Requests") and printed by `flow-review guide --request`.
import { randomBytes } from 'node:crypto'
import type { DeliveryApi, Handed } from './deliver'
import type {
  AgentState,
  BoardResult,
  CompareResult,
  Branches,
  DraftResult,
  ListedRequest,
  RequestInput,
  Sent,
  SentTo,
  TargetsResult,
} from './protocol'
import { refuse, type Reads } from './reviews'
import { withExtra, type Ws } from './send'
import { rootOf } from './shown'
import { replyOf, type Watcher } from './watch'

const REQUEST_ID = /^r-[0-9a-f]{16}$/

/** The line an agent is given: only values the worker made go in. */
export const requestPrompt = (command: string, id: string): string =>
  `Flow review request ${id}: run ${command} guide --request ${id} and write the review it asks for.`

export function requestId(value: unknown): string {
  if (typeof value !== 'string' || !REQUEST_ID.test(value)) throw refuse('Invalid request id')
  return value
}

export function createRequests(
  reads: Reads,
  delivery: DeliveryApi,
  watcher: Watcher,
  host: {
    entryAt: (root: string) => Promise<Ws>
    command: () => string
    stateOf: (to: SentTo, age: number) => Promise<AgentState>
  },
) {
  const field = (input: unknown, name: string) =>
    (input as Record<string, unknown> | null | undefined)?.[name]
  const rootIn = (input: unknown) => rootOf(field(input, 'root'))

  /** The repository a page names, which must be one of the workspace at `root`. */
  async function repoOf(input: unknown, root: string): Promise<string> {
    const value = field(input, 'repo')
    const has = (all: { path: string }[]) => all.some((r) => r.path === value)
    if (
      typeof value === 'string' &&
      (has(await reads.repos(root)) || has(await reads.repos(root, true)))
    )
      return value
    throw refuse('That repository is not in this workspace now. Nothing was sent: pick again.')
  }

  async function baseOf(repo: string, value: unknown): Promise<string> {
    if (value === 'HEAD') return value
    const { branches } = await reads.branches(repo)
    if (typeof value !== 'string' || !branches.includes(value))
      throw refuse('That branch is not in the repository now. Nothing was sent: pick again.')
    return value
  }

  return {
    async draft(input: unknown): Promise<DraftResult> {
      const root = rootIn(input)
      const request = `r-${randomBytes(8).toString('hex')}`
      const repos = await reads.repos(root, true)
      if (!repos.length) throw new Error('This workspace holds no git repository')
      return {
        request,
        prompt: requestPrompt(host.command(), request),
        repos,
        repo: repos[0].path,
        ...(await reads.branches(repos[0].path)),
      }
    },

    async branches(input: unknown): Promise<Branches> {
      return reads.branches(await repoOf(input, rootIn(input)))
    },

    async compare(input: unknown): Promise<CompareResult> {
      const repo = await repoOf(input, rootIn(input))
      return reads.compare(repo, await baseOf(repo, field(input, 'base')))
    },

    async targets(input: unknown): Promise<TargetsResult> {
      return delivery.targets(await host.entryAt(rootIn(input)))
    },

    async send(input: unknown): Promise<Sent> {
      const asked = (input ?? {}) as Partial<RequestInput>
      const root = rootIn(input)
      const id = requestId(asked.request)
      const text = withExtra(requestPrompt(host.command(), id), asked.extra)
      const repo = await repoOf(input, root)
      const base = await baseOf(repo, asked.base)
      if (!(await reads.compare(repo, base)).files)
        throw new Error('There is nothing to review in that comparison. Nothing was sent.')
      const workspace = await host.entryAt(root)
      let stored = false
      let reply: string | null = null
      let handed: Handed | null
      try {
        handed = await delivery.send(
          workspace,
          { target: asked.target, surface: asked.surface },
          text,
          async (to, chat) => {
            reply = replyOf(chat)
            await reads.requestStep({ do: 'start', id, root: repo, base, to })
            return (stored = true)
          },
        )
      } catch (e) {
        if (stored) await reads.requestStep({ do: 'dismiss', id })
        throw e
      }
      const { sent, to } = handed!
      if (sent.delivery === 'not-delivered') {
        await reads.requestStep({ do: 'finish', id, failed: true })
        return sent
      }
      await reads.requestStep({ do: 'finish', id, to })
      const wait = handed!.request
      await watcher.follow({
        kind: 'request',
        id,
        about: id,
        to,
        at: Date.now(),
        reply,
        ...(wait ? { wait } : {}),
      })
      return sent
    },

    async dismiss(input: unknown): Promise<null> {
      rootIn(input)
      await reads.requestStep({ do: 'dismiss', id: requestId(field(input, 'request')) })
      return null
    },

    /** The state of the agent each row of the list shows. */
    async board(input: unknown): Promise<BoardResult> {
      const { reviews, requests } = await reads.listed(rootIn(input))
      const at = (when: string) => Date.now() - (Date.parse(when) || 0)
      const waited = async (r: ListedRequest): Promise<[string, AgentState | 'ended']> => {
        const state = await host.stateOf(r.to, at(r.at))
        if (state === 'closed' || r.ended) return [r.id, 'ended']
        if (state !== 'finished') return [r.id, state]
        // A chat can be idle before it takes the prompt: its end is the watcher's to tell.
        if (!(await watcher.follows(r.id))) return [r.id, 'ended']
        return [r.id, r.to.started ? 'starting' : 'working']
      }
      const [sends, waiting] = await Promise.all([
        Promise.all(
          reviews.flatMap((r) =>
            r.send ? [host.stateOf(r.send.to, at(r.send.at)).then((s) => [r.id, s] as const)] : [],
          ),
        ),
        Promise.all(requests.map(waited)),
      ])
      return { reviews: Object.fromEntries(sends), requests: Object.fromEntries(waiting) }
    },
  }
}
