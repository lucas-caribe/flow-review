// New reviews, and updates of a review, asked for from the pages: what can be compared, the request that
// goes to an agent, and the state of what the list of reviews shows. The prompt is one line that names the
// request; what it asks for is stored with it (docs/store.md, "Requests") and printed by `flow-review guide --request`.
import { randomBytes } from 'node:crypto'
import type { DeliveryApi, Handed } from './deliver'
import type {
  AgentState,
  BoardResult,
  CompareResult,
  Branches,
  DeletionResult,
  DraftResult,
  ListedRequest,
  RequestInput,
  Sent,
  SentTo,
  TargetsResult,
} from './protocol'
import { refuse, reviewId, type Reads } from './reviews'
import { withExtra, type Ws } from './send'
import type { SendsApi } from './sends'
import { rootOf } from './shown'
import { replyOf, type Watcher } from './watch'

const REQUEST_ID = /^r-[0-9a-f]{16}$/

/** The line an agent is given: only values the worker made go in. */
export const requestPrompt = (command: string, id: string): string =>
  `Flow review request ${id}: run ${command} guide --request ${id} and write the review it asks for.`
export const updatePrompt = (command: string, id: string): string =>
  `Flow review request ${id}: run ${command} guide --request ${id} and update the review it names.`

export function requestId(value: unknown): string {
  if (typeof value !== 'string' || !REQUEST_ID.test(value)) throw refuse('Invalid request id')
  return value
}

/** A branch or commit the reader typed at one end of a range. */
export function refOf(end: 'Review' | 'Against', value: unknown): string {
  if (typeof value !== 'string' || !value.trim())
    throw refuse(`${end} is empty: name a branch or commit`)
  if (value.startsWith('-'))
    throw refuse(`${end} "${value}": the name of a branch or commit does not start with a dash`)
  if (value.length > 1000 || /\p{Cc}/u.test(value))
    throw refuse(`${end} is no name of a branch or commit`)
  return value
}
/** What the command says of an end of a range, by the end's name on the page. */
const endNamed = (said: string): string =>
  said.replace(/^--(base|head) (.*?):(?= )/, (_, option: string, ref: string) => {
    return `${option === 'base' ? 'Against' : 'Review'} "${ref}":`
  })

export function createRequests(
  reads: Reads,
  delivery: DeliveryApi,
  watcher: Watcher,
  host: {
    entryAt: (root: string) => Promise<Ws>
    command: () => Promise<string>
    stateOf: (to: SentTo, age: number) => Promise<AgentState>
    reviewAt: SendsApi['reviewAt']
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

  /** The files that differ between what the page asks to compare, with the fields that name it in a
   * request. The refs of a range are as the reader typed them. */
  async function compared(repo: string, input: unknown) {
    const head = field(input, 'head')
    if (head === undefined) {
      const base = await baseOf(repo, field(input, 'base'))
      return { about: { base }, files: (await reads.compare(repo, base)).files }
    }
    const about = { base: refOf('Against', field(input, 'base')), head: refOf('Review', head) }
    if (about.base === 'HEAD')
      throw refuse('Against cannot be HEAD: name the branch or commit to compare with')
    try {
      return { about, files: (await reads.compare(repo, about.base, about.head)).files }
    } catch (e) {
      const said = e instanceof Error ? e.message : String(e)
      const named = endNamed(said)
      throw named === said ? e : refuse(named)
    }
  }

  /** Where the agent of a request stands. */
  async function waited(r: ListedRequest): Promise<AgentState | 'ended'> {
    const state = await host.stateOf(r.to, Date.now() - (Date.parse(r.at) || 0))
    if (state === 'closed' || r.ended) return 'ended'
    if (state !== 'finished') return state
    // A chat can be idle before it takes the prompt: its end is the watcher's to tell.
    if (!(await watcher.follows(r.id))) return 'ended'
    return r.to.started ? 'starting' : 'working'
  }

  /** The request for an update of the review that is not answered. */
  const updateOf = async (root: string, id: string): Promise<ListedRequest | undefined> =>
    (await reads.listed(root)).requests.find((r) => r.update === id)

  /** What a request asks for, once it is checked: its prompt and the fields of its `start`, and for an
   * update the review. */
  async function askedFor(root: string, id: string, input: unknown) {
    const command = await host.command()
    if (field(input, 'update') !== undefined) {
      const update = reviewId(field(input, 'update'))
      await host.reviewAt({ root, id: update })
      const other = await updateOf(root, update)
      if (other && (await waited(other)) !== 'ended')
        throw new Error('An agent is already updating this review. Nothing was sent.')
      // Its agent is gone, and the store may not know.
      if (other && !other.ended) await reads.requestStep({ do: 'end', id: other.id })
      return { prompt: updatePrompt(command, id), about: { update }, update }
    }
    const repo = await repoOf(input, root)
    const { about, files } = await compared(repo, input)
    if (!files) throw new Error('There is nothing to review in that comparison. Nothing was sent.')
    return { prompt: requestPrompt(command, id), about: { root: repo, ...about } }
  }

  return {
    async draft(input: unknown): Promise<DraftResult> {
      const root = rootIn(input)
      const request = `r-${randomBytes(8).toString('hex')}`
      if (field(input, 'update') !== undefined) {
        const { review } = await host.reviewAt({ root, id: field(input, 'update') })
        const repos = (await reads.repos(root)).filter((r) => r.path === review.root)
        const none = { current: null, default: null, branches: [] }
        const prompt = updatePrompt(await host.command(), request)
        return { request, prompt, repos, repo: review.root, ...none }
      }
      const repos = await reads.repos(root, true)
      if (!repos.length) throw new Error('This workspace holds no git repository')
      return {
        request,
        prompt: requestPrompt(await host.command(), request),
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
      return { files: (await compared(repo, input)).files }
    },

    async targets(input: unknown): Promise<TargetsResult> {
      return delivery.targets(await host.entryAt(rootIn(input)))
    },

    async send(input: unknown): Promise<Sent> {
      const asked = (input ?? {}) as Partial<RequestInput>
      const root = rootIn(input)
      const id = requestId(asked.request)
      const { prompt, about, update } = await askedFor(root, id, input)
      const text = withExtra(prompt, asked.extra)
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
            await reads.requestStep({ do: 'start', id, ...about, to })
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
        about: update ?? id,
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

    /** The agent that updates the review now, for the question before it is deleted. */
    async updating(input: unknown): Promise<Partial<DeletionResult>> {
      const found = await updateOf(rootIn(input), reviewId(field(input, 'id')))
      if (!found || (await waited(found)) === 'ended') return {}
      const { label } = found.to
      return { working: true, updating: true, ...(label ? { agent: label } : {}) }
    },

    /** The state of the agent each row of the list shows. */
    async board(input: unknown): Promise<BoardResult> {
      const { reviews, requests } = await reads.listed(rootIn(input))
      const at = (when: string) => Date.now() - (Date.parse(when) || 0)
      const [sends, waiting] = await Promise.all([
        Promise.all(
          reviews.flatMap((r) =>
            r.send && r.send.to.kind !== 'page'
              ? [host.stateOf(r.send.to, at(r.send.at)).then((s) => [r.id, s] as const)]
              : [],
          ),
        ),
        Promise.all(requests.map(async (r) => [r.id, await waited(r)] as const)),
      ])
      return { reviews: Object.fromEntries(sends), requests: Object.fromEntries(waiting) }
    },
  }
}
