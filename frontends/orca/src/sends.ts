// Sends the comments and failed tests of a review to an agent, and follows that agent. The prompt is
// one line that names the send; the text the agent reads is stored with it before it goes
// (docs/store.md, "Sends"), so it is the text the preview showed.
import { randomBytes } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import type { DeliveryApi, Handed } from './deliver'
import { chatState, stateOf, terminalState } from './live'
import type {
  AgentInput,
  AgentPost,
  AgentResult,
  AgentState,
  DeleteResult,
  DeletionResult,
  FeedbackPost,
  Part,
  SendInput,
  SendResult,
  SentTo,
  ShowAgentResult,
  TargetsResult,
} from './protocol'
import { refuse, reviewId, type Reads } from './reviews'
import { withExtra, type Ws } from './send'
import { rootOf } from './shown'
import { replyOf, type Watcher } from './watch'

const SEND_ID = /^s-[0-9a-f]{16}$/
/** The sends whose agent this worker knows. */
const KNOWN = 200
/** The states of an agent that has not finished. */
const AT_WORK: AgentState[] = ['working', 'needs-you', 'starting']

/** The line an agent is given. Only values the worker made go in, never a text of the review: a
 * session that dropped to a shell runs nothing of it. `command` is how a shell calls the command. */
export const sendPrompt = (command: string, id: string, send: string): string =>
  `Flow review ${id}: run ${command} feedback ${id} --send ${send} and work through what it prints, as "Work through the comments" in ${command} guide says.`

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function createSends(
  orca: OrcaWorkerApi,
  reads: Reads,
  delivery: DeliveryApi,
  watcher: Watcher,
  host: {
    entryAt: (root: string) => Promise<Ws>
    /** The command as the prompt names it. */
    command: () => Promise<string>
  },
) {
  const known = new Map<string, AgentInput & { at: number; to: SentTo }>()
  const sending = new Set<string>()

  /** The review a page names, which must be of the workspace the page is of. */
  async function reviewAt(input: unknown) {
    const asked = (input ?? {}) as Partial<SendInput>
    const root = rootOf(asked.root)
    const id = reviewId(asked.id)
    const review = await reads.sending(id)
    if (!(await reads.holds(root, review.root)))
      throw refuse(`Review ${id} is not of the workspace at ${root}`)
    return { root, id, review }
  }

  /** The send a page names, with who it went to. */
  async function sendAt(input: unknown) {
    const { root, id, send } = (input ?? {}) as Partial<AgentInput>
    if (typeof send !== 'string' || !SEND_ID.test(send)) throw refuse('Invalid send id')
    const have = known.get(send)
    if (have && have.root === root && have.id === id) return have
    const at = await reviewAt(input)
    const found = at.review.sends.find((s) => s.id === send)
    if (!found) throw refuse(`Review ${at.id} has no send ${send}`)
    const got = { root: at.root, id: at.id, send, at: Date.parse(found.at) || 0, to: found.to }
    // One on its way can still learn who it went to.
    if (found.outcome !== 'sending') {
      known.set(send, got)
      for (const old of known.keys()) if (known.size > KNOWN) known.delete(old)
    }
    return got
  }

  const answer = (to: SentTo, state: AgentState): AgentResult => ({
    state,
    show: !!to.terminal && state !== 'closed',
  })

  async function terminalNow(to: SentTo, age: number): Promise<AgentState> {
    const workspaceId = to.workspace
    if (!workspaceId) return 'unknown'
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId })
      const listed = agents.some((a) => a.terminalId === to.terminal)
      const open = listed
        ? true
        : await orca.host.call('terminal.list', { workspaceId }).then(
            ({ terminals, truncated }) =>
              terminals.some((t) => t.id === to.terminal) || (truncated ? null : false),
            () => null,
          )
      return terminalState(to, agents, open, age)
    } catch (e) {
      // The host refuses a workspace it does not have.
      const { workspaces, truncated } = await orca.host.call('workspace.list')
      if (!truncated && !workspaces.some((w) => w.id === workspaceId)) return 'closed'
      throw e
    }
  }

  orca.events.on('agent.status.changed', (e) => {
    if (!e.terminalId) return
    for (const { root, id, send, to } of known.values())
      if ((to.terminal ?? to.handle) === e.terminalId)
        orca.panels.post('review.agentChanged', {
          root,
          id,
          send,
          ...answer(to, stateOf(e.state)),
        } satisfies AgentPost)
  })

  /** Records what became of a send. Answers why it could not, or null. */
  async function finish(root: string, id: string, send: string, step: object) {
    try {
      await reads.recordSend(id, { do: 'finish', send, ...step })
      return null
    } catch (e) {
      orca.log(`send ${send} of ${id} was not recorded: ${messageOf(e)}`)
      return messageOf(e)
    } finally {
      orca.panels.post('review.feedback', { root, id } satisfies FeedbackPost)
    }
  }

  /** The state of the agent something went to, `age` milliseconds ago. */
  async function stateNow(to: SentTo, age: number): Promise<AgentState> {
    if (to.kind === 'page') return 'unknown'
    try {
      return to.kind === 'chat'
        ? chatState(to, await delivery.listed(), age)
        : await terminalNow(to, age)
    } catch (e) {
      orca.log(`agent of a send: ${messageOf(e)}`)
      return 'unknown'
    }
  }

  return {
    stateNow,
    reviewAt,

    async preview(input: unknown): Promise<Part> {
      const { root, id } = (input ?? {}) as { root?: unknown; id?: unknown }
      const review = reviewId(id)
      if ((input as { part?: unknown })?.part === 0) await reviewAt({ root, id })
      const command = await host.command()
      return reads.sendPreview(review, input, () => {
        const send = `s-${randomBytes(8).toString('hex')}`
        return { send, prompt: sendPrompt(command, review, send) }
      })
    },

    /** What goes with a review that is deleted. An agent counts as working through its comments while
     * the end of its turn on one of the sends is waited for, or when the last one's is at work. */
    async deletion(input: unknown): Promise<DeletionResult> {
      const { review } = await reviewAt(input)
      const { comments, overall, tests } = review.feedback
      const went = review.sends.filter((s) => s.outcome !== 'sending')
      const busy = await Promise.all(
        went.map(async (s) => {
          const last = s === went.at(-1)
          const followed = await watcher.follows(s.id)
          if (!last && !followed) return false
          const state = await stateNow(s.to, Date.now() - (Date.parse(s.at) || 0))
          return followed ? state !== 'closed' : AT_WORK.includes(state)
        }),
      )
      const at = went[busy.lastIndexOf(true)]
      return {
        comments: comments.length,
        note: !!overall.trim(),
        tests: Object.keys(tests).length,
        working: !!at,
        ...(at?.to.label ? { agent: at.to.label } : {}),
      }
    },

    /** Deletes a review for good, and forgets what was sent of it. */
    async remove(input: unknown): Promise<DeleteResult> {
      const { id } = await reviewAt(input)
      if (sending.has(id))
        throw new Error('Its comments are on their way to an agent. Try again in a moment.')
      await reads.remove(id)
      for (const [send, at] of known) if (at.id === id) known.delete(send)
      await watcher.drop(id)
      return { deleted: true }
    },

    async targets(input: unknown): Promise<TargetsResult> {
      const { root, review } = await reviewAt(input)
      return delivery.targets(await host.entryAt(root), review.session)
    },

    async send(input: unknown): Promise<SendResult> {
      const asked = (input ?? {}) as Partial<SendInput>
      const { send, scope, key } = asked
      if (typeof send !== 'string' || !SEND_ID.test(send)) throw refuse('Invalid send id')
      const { root, id } = await reviewAt(input)
      const text = withExtra(sendPrompt(await host.command(), id, send), asked.extra)
      const workspace = await host.entryAt(root)
      if (sending.has(id))
        throw new Error('Another send of this review is on its way. Nothing was sent.')
      sending.add(id)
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
            return (stored = await reads.recordSend(id, { do: 'start', send, scope, key, to }))
          },
        )
        if (!handed) return { changed: true }
        const { sent, to } = handed
        orca.log(`send ${send} of ${id} to ${sent.target.key}: ${sent.delivery}`)
        if (sent.delivery !== 'not-delivered')
          await watcher.follow({
            kind: 'send',
            id: send,
            about: id,
            to,
            at: Date.now(),
            reply,
            ...(handed.request ? { wait: handed.request } : {}),
          })
        const problem = await finish(root, id, send, {
          outcome: sent.delivery === 'not-delivered' ? 'failed' : sent.delivery,
          to,
        })
        if (!problem) return sent
        const note = `Flow Review could not record it, so nothing shows as sent: ${problem}`
        return { ...sent, note: sent.note ? `${sent.note} ${note}` : note }
      } catch (e) {
        if (stored) await finish(root, id, send, { outcome: 'failed' })
        throw e
      } finally {
        sending.delete(id)
      }
    },

    async agent(input: unknown): Promise<AgentResult> {
      const { at, to } = await sendAt(input)
      return answer(to, await stateNow(to, Date.now() - at))
    },

    async showAgent(input: unknown): Promise<ShowAgentResult> {
      const { to } = await sendAt(input)
      if (!to.terminal) throw refuse('Orca can bring only an agent in a terminal forward')
      const { focused } = await orca.host.call('terminal.focus', { terminalId: to.terminal })
      return { focused }
    },
  }
}
export type SendsApi = ReturnType<typeof createSends>
