// The dialog that sends a review and the agent's state in the header (frontends/orca/ui/send.ts), against the real
// worker and command with a stand-in Orca (tests/testorca.ts).
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import { COOLDOWN } from '../../src/deliver'
import type { AgentInput, AgentPost, AgentResult, Feedback, Send } from '../../src/protocol'
import { chatOf } from '../../../../tests/testorca'
import { cli, rewrite, show } from '../../../../tests/testreview'
import { setup, WROTE } from '../../../../tests/testsend'
import { createFeedback } from '../feedback'
import { repliesHtml } from '../replies'
import {
  agentHtml,
  AGENT_MS,
  canSend,
  createAgentWatch,
  createSender,
  doubtful,
  followed,
  holds,
  sendButtonHtml,
  sendParts,
  toSend,
  viewOf,
  wasSent,
} from '../send'
import type { Ask } from '../session'

COOLDOWN.ms = 0

/** The tab's parts of a send over the real worker. `answer` can stand in for the worker's answers. */
async function page(options: Parameters<typeof setup>[0] = {}) {
  const s = await setup(options)
  s.orca.change({ chats: [chatOf(WROTE), chatOf('two')] })
  const own: Record<string, (input: unknown) => unknown> = {}
  const asked: string[] = []
  const ask: Ask = async (name, input) => {
    asked.push(name)
    return own[name] ? own[name](input) : s.ask(name, input)
  }
  const feedback = createFeedback(ask, s.at.root, () => {})
  feedback.show(s.id)
  await feedback.reload()
  const sender = createSender(
    ask,
    () => ({ root: s.at.root, review: { id: s.id }, feedback }),
    () => {},
  )
  const clock = { now: 0 }
  const drawn: (string | undefined)[] = []
  const following = (): AgentInput | null => {
    const last = followed(feedback.data)
    return last && { ...s.at, send: last.id }
  }
  const watch = createAgentWatch(
    ask,
    following,
    () => drawn.push(watch.state?.state),
    () => clock.now,
  )
  return { ...s, own, asked, feedback, sender, clock, drawn, watch }
}
const html = (p: { sender: { state: unknown } }, last: Send | null = null, writing = 0) =>
  sendParts(p.sender.state as never, last, writing)
    .map((part) => part.html)
    .join('')

test('the dialog opens on what is new for the chat that wrote the review, and sends what it shows', async () => {
  const p = await page()
  assert.deepEqual(toSend(p.feedback.data!), { all: 2, fresh: 2 })
  const opening = p.sender.open()
  assert.ok(p.sender.state!.loading && !canSend(p.sender.state!))
  await opening
  const state = p.sender.state!
  assert.equal(state.picker!.choice, state.picker!.targets.find((t) => t.kind === 'chat')!.key)
  assert.equal(viewOf(state)!.key, (await p.preview()).new.key)
  assert.equal(holds(viewOf(state)!), '1 comment and 1 failed test')
  assert.ok(!html(p).includes('scope-all'))

  p.sender.type('Begin with the test.')
  assert.equal(await p.sender.send(), true)
  assert.equal(p.sender.state!.sent!.delivery, 'delivered')
  const [{ a }] = p.orca.prompts()
  assert.ok(a.includes(`orca_session_id:${WROTE}`))
  assert.ok(a.includes(`${state.doc!.prompt} Begin with the test.`))
  assert.equal(p.reads(state.doc!.send), viewOf(state)!.text)

  await p.feedback.reload()
  assert.deepEqual(toSend(p.feedback.data!), { all: 2, fresh: 0 })
  assert.equal(p.sender.close(), true)
  assert.equal(p.sender.state, null)
  await p.stop()
})

test('a second send offers New and All, and the marks agree with what the command calls new', async () => {
  const p = await page()
  await p.sender.open()
  await p.sender.send()
  p.sender.close()
  p.comment('c2', [3, 3], 'And <this>?')
  await p.feedback.reload()
  const data = p.feedback.data!
  const sent = () =>
    p.feedback.data!.comments.map((c) => wasSent(p.feedback.data!, 'comments', c.id, c))
  assert.deepEqual(sent(), [true, false])
  assert.deepEqual(toSend(data), { all: 3, fresh: 1 })

  await p.sender.open()
  const { doc } = p.sender.state!
  assert.deepEqual([doc!.new.comments, doc!.new.tests], [1, 0])
  assert.deepEqual([doc!.all.comments, doc!.all.tests], [2, 1])
  assert.ok(html(p).includes('And &lt;this&gt;?') && !html(p).includes('<this>'))
  assert.ok(!html(p).includes('upper case'))
  p.sender.scope('all')
  assert.ok(html(p).includes('upper case') && html(p).includes('2 sent before'))
  await p.sender.send()
  assert.equal(p.reads(doc!.send), doc!.all.text)
  p.sender.close()
  await p.feedback.reload()
  assert.deepEqual(sent(), [true, true])
  assert.equal((await p.preview()).new.key, '')

  // An edit makes it new, also before the store has it.
  const [first] = p.feedback.data!.comments
  p.feedback.edit(first)
  p.feedback.rewrite(first.id, 'Edited')
  assert.equal(await p.feedback.keep(first.id), true)
  assert.deepEqual(sent(), [false, true])
  await p.stop()
})

test('what was typed or changed since is shown before it goes', async () => {
  const p = await page()
  const { diff } = p.feedback.data!.comments[0]
  // A note still being typed is saved first.
  p.feedback.type({ kind: 'overall' }, 'Good work', diff)
  await p.sender.open()
  assert.ok(viewOf(p.sender.state!)!.note)

  p.sender.type('Keep me')
  const { choice } = p.sender.state!.picker!
  p.comment('c2', [3, 3], 'Late')
  assert.equal(await p.sender.send(), false)
  const state = p.sender.state!
  assert.ok(state.changed && !state.sent && !state.error)
  assert.ok(html(p).includes('Nothing was sent: the comments changed'))
  assert.equal(viewOf(state)!.comments, 2)
  assert.deepEqual([state.extra, state.picker!.choice], ['Keep me', choice])
  assert.equal(p.orca.prompts().length, 0)
  assert.deepEqual(p.sends(), [])
  assert.equal(await p.sender.send(), true)
  await p.stop()
})

test('a send that failed marks nothing, and the dialog says why and stays', async () => {
  const p = await page()
  await p.sender.open()
  p.orca.change({ chats: [] })
  assert.equal(await p.sender.send(), false)
  assert.match(p.sender.state!.error, /Nothing was sent/)
  await p.feedback.reload()
  assert.equal(toSend(p.feedback.data!).fresh, 2)
  assert.deepEqual(p.sends(), [])
  // The chat is not offered any more: a new agent is picked.
  assert.match(html(p), /New Claude agent/)
  p.sender.dismiss()
  assert.equal(p.sender.state!.error, '')
  await p.stop()
})

test('a send without an answer in time may have gone, and cannot be closed while it is out', async () => {
  const p = await page()
  await p.sender.open()
  let fail = (_: Error) => {}
  p.own['review.send'] = () => new Promise((_, no) => (fail = no))
  const sending = p.sender.send()
  assert.equal(p.sender.close(), false)
  assert.equal(await p.sender.send(), false)
  fail(new Error('Request timed out'))
  assert.equal(await sending, false)
  assert.match(p.sender.state!.error, /may have been sent/)
  assert.equal(p.asked.filter((name) => name === 'review.send').length, 1)
  await p.stop()
})

test('a send Orca did not confirm is warned about in the next one', async () => {
  const p = await page()
  p.orca.change({ answers: { send: { text: 'not json' } } })
  await p.sender.open()
  await p.sender.send()
  p.sender.close()
  await p.feedback.reload()
  const last = doubtful(p.feedback.data)
  assert.ok(last)
  assert.equal(toSend(p.feedback.data!).fresh, 2)
  await p.sender.open()
  assert.match(html(p, last), /The last send may have arrived/)
  await p.stop()
})

test("a chat's state follows Orca's, and a closed one shows as gone", async () => {
  const p = await page()
  await p.watch.look()
  assert.ok(!p.asked.includes('review.agent'))
  await p.sender.open()
  await p.sender.send()
  await p.feedback.reload()
  const step = async (state: string | null) => {
    p.orca.change({ chats: state ? [chatOf(WROTE, { state })] : [] })
    p.clock.now += AGENT_MS
    await p.watch.look()
  }
  await step('working')
  p.orca.change({ chats: [] })
  // Not yet time to ask again.
  await p.watch.look()
  assert.equal(p.watch.state!.state, 'working')
  await step('waiting')
  await step('done')
  await step(null)
  assert.deepEqual(p.drawn, ['working', 'needs-you', 'finished', 'closed'])
  assert.match(
    agentHtml(followed(p.feedback.data)!, p.watch.state!),
    /<span class="agent-state" data-state="closed".*Agent closed/,
  )
  // An agent that is gone is asked for only on return to the page, as a chat can be opened again.
  await step('working')
  assert.equal(p.watch.state!.state, 'closed')
  await p.watch.look(true)
  assert.equal(p.watch.state!.state, 'working')
  await p.stop()
})

test("a terminal agent's state changes as the worker hears of it", async () => {
  const p = await page()
  p.orca.change({ chats: [] })
  await p.sender.open()
  p.sender.surface('terminal')
  await p.sender.send()
  await p.feedback.reload()
  p.world.terminals['folder:here'] = ['term-new']
  p.world.agents['folder:here'] = [{ terminalId: 'term-new', state: 'working' }]
  await p.watch.look()
  await p.emit({ workspaceId: null, paneKey: 'p', terminalId: 'term-new', state: 'waiting' })
  const [post] = p.posts('review.agentChanged') as AgentPost[]
  p.watch.posted({ ...post, send: 's-00000000' })
  assert.equal(p.watch.state!.state, 'working')
  p.watch.posted(post)
  assert.deepEqual(p.watch.state, { state: 'needs-you', show: true })
  assert.match(agentHtml(followed(p.feedback.data)!, p.watch.state!), /^<button .*Waiting on you/)

  p.world.agents = {}
  p.world.terminals = {}
  p.clock.now += AGENT_MS
  await p.watch.look()
  assert.deepEqual(p.watch.state, { state: 'closed', show: false })
  await p.stop()
})

test('a prompt pasted from an HTML page has no agent to follow, and shows as that', async () => {
  const p = await page()
  await p.sender.open()
  assert.equal(await p.sender.send(), true)
  const { feedback } = show(p.store, p.id)
  const to = { kind: 'page', label: 'the agent of the pasted prompt' }
  const sends = [{ ...feedback.sends[0], to }]
  rewrite(p.store, 'feedback', p.id, { ...feedback, format: 1, sends })
  await p.restart()
  await p.feedback.reload()
  const last = followed(p.feedback.data)!
  assert.equal(last.to.kind, 'page')
  assert.deepEqual(await p.ask('review.agent', { ...p.at, send: last.id }), {
    state: 'unknown',
    show: false,
  })
  assert.deepEqual((await p.ask('review.board', { root: p.at.root })).reviews, {})
  const said = agentHtml(last, null)
  assert.ok(said.includes('Sent from ') && said.includes('HTML page'))
  assert.ok(!said.includes('State unknown') && !said.includes('agent-dot'))
  // What it held counts as sent.
  assert.equal(toSend(p.feedback.data!).fresh, 0)
  await p.stop()
})

test('the text of a send asks for replies, which come back under the comment and the test', async () => {
  const p = await page()
  await p.sender.open()
  const { doc } = p.sender.state!
  assert.ok(doc!.new.text.includes(` reply ${p.id} <file> --send ${doc!.send}\``))
  assert.equal(await p.sender.send(), true)
  const answers = [
    { n: 1, status: 'fixed', text: 'Lower case now.' },
    { n: 'F1', status: 'question', text: 'Which shop?' },
  ]
  const done = cli(p.store, ['reply', p.id, '-', '--send', doc!.send], answers)
  assert.equal(done.code, 0, done.err)
  await p.feedback.reload()
  const under = (kind: 'comment' | 'test', id: string) => {
    const data = p.feedback.data!
    const now = kind === 'test' ? data.tests[id] : data.comments.find((c) => c.id === id)!
    return repliesHtml(data, kind, id, now.updated)
  }
  assert.ok(under('comment', 'c1').includes('Lower case now.'))
  assert.ok(under('test', 't1').includes('Which shop?'))
  assert.ok(!under('comment', 'c1').includes('To an earlier version'))
  // The comment is another one now.
  p.answer({ do: 'comment-edit', id: 'c1', text: 'And the third line?' })
  await p.feedback.reload()
  assert.ok(under('comment', 'c1').includes('To an earlier version'))
  assert.ok(!under('test', 't1').includes('To an earlier result'))
  await p.stop()
})

test('an answer about the agent that began before a change, or for another send, is dropped', async () => {
  let at: AgentInput = { root: '/r', id: 'one', send: 's-1' }
  let answer = (_: AgentResult) => {}
  const watch = createAgentWatch(
    () => new Promise((done) => (answer = done as never)),
    () => at,
    () => {},
  )
  let looking = watch.look()
  watch.posted({ ...at, state: 'finished', show: false })
  answer({ state: 'working', show: false })
  await looking
  assert.equal(watch.state!.state, 'finished')
  looking = watch.look(true)
  at = { ...at, send: 's-2' }
  answer({ state: 'working', show: false })
  await looking
  assert.equal(watch.state, null)
})

test('the button counts what is new, and is off only when there is nothing at all', () => {
  const none: Feedback = {
    overall: '',
    overallUpdated: '',
    comments: [],
    tests: {},
    reviewed: {},
    sends: [],
  } as never
  assert.match(sendButtonHtml(null), / disabled>/)
  assert.match(sendButtonHtml(none), / disabled>/)
  const noted = { ...none, overall: 'Good', overallUpdated: 'v1' }
  assert.match(sendButtonHtml(noted), /aria-label="Send to agent, 1 new".*<span class="n">1</)
  const went = { id: 's-1', outcome: 'delivered', overall: 'v1', comments: {}, tests: {} }
  const all = sendButtonHtml({ ...noted, sends: [went as never] })
  assert.ok(!all.includes('disabled') && !all.includes('class="n"'))
})
