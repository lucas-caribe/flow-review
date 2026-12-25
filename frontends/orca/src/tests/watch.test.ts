// The worker with no page in view: the notifications, and a request for a new review from the dialog
// to the review saved with it. A real worker on the saved answers of the
// command, over the stand-in Orca.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import { createRequester } from '../../ui/newreview'
import { readDocument } from '../../ui/session'
import type { BoardResult, Listing } from '../protocol'
import { cli, reviewOf, save } from '../../../../tests/testreview'
import { NEW, setup, toChat } from '../../../../tests/testsend'
import { chatOf, type StandInChat } from '../../../../tests/testorca'
import { TIMING } from '../watch'
import { COOLDOWN } from '../deliver'

TIMING.storeMs = 10
TIMING.chatMs = 10
COOLDOWN.ms = 0

const small = reviewOf([{ file: 'a.py', lines: [2, 2] }])
const DONE = 'Agent finished your comments'
const READY = 'Flow review ready'

/** Long enough for several looks of the worker. */
const later = () => new Promise((done) => setTimeout(done, 200))

async function until<T>(get: () => T, what: (got: T) => boolean): Promise<T> {
  for (let left = 200; left; left--) {
    const got = get()
    if (what(got)) return got
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error(`still ${JSON.stringify(get())}`)
}

async function started(chat: Partial<StandInChat> = {}) {
  const t = await setup()
  const set = (next: Partial<StandInChat>) =>
    t.orca.change({ chats: [chatOf('c1', { lastAssistantMessage: 'before', ...next })] })
  set(chat)
  const titles = () => t.world.notified.map(([title]) => title)
  const count = (title: string) => titles().filter((x) => x === title).length
  return { ...t, set, titles, count }
}

test('a review saved later is announced once, not one that was there, nor an update', async () => {
  const t = await started()
  await later()
  assert.deepEqual(t.titles(), [])
  const id = save(t.store, t.repo.dir, { ...small, title: 'Second' })
  await until(t.titles, (got) => got.length > 0)
  save(t.store, t.repo.dir, small, '--update', id)
  await later()
  assert.deepEqual(t.world.notified, [[READY, 'Second']])
  await t.restart()
  await later()
  assert.equal(t.titles().length, 1)
  await t.stop()
})

test('a chat that was idle before the prompt is not finished until it replies', async () => {
  const t = await started()
  await t.send(await t.preview(), toChat('c1'))
  await later()
  assert.equal(t.count(DONE), 0)
  t.set({ state: 'working', updatedAt: 2 })
  await later()
  t.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'after' })
  await until(
    () => t.count(DONE),
    (n) => n > 0,
  )
  await later()
  assert.equal(t.count(DONE), 1)
  await t.stop()
})

test('a finish between two looks is told by the reply, also after a restart', async () => {
  const t = await started()
  await t.send(await t.preview(), toChat('c1'))
  await t.restart()
  t.set({ updatedAt: 9, lastAssistantMessage: 'after' })
  await until(
    () => t.count(DONE),
    (n) => n > 0,
  )
  await later()
  assert.equal(t.count(DONE), 1)
  await t.stop()
})

test('two sends to one chat are announced once each', async () => {
  const t = await started()
  for (const [n, name] of [
    [1, 'c2'],
    [2, 'c3'],
  ] as const) {
    t.comment(name, [2, 3], `Comment ${n}`)
    await t.send(await t.preview(), toChat('c1'))
    await later()
    assert.equal(t.count(DONE), n - 1)
    t.set({ updatedAt: n * 10, lastAssistantMessage: `reply ${n}` })
    await until(
      () => t.count(DONE),
      (got) => got === n,
    )
  }
  await later()
  assert.equal(t.count(DONE), 2)
  await t.stop()
})

test('a terminal agent is announced when it is done after working', async () => {
  const t = await started()
  await t.send(await t.preview(), NEW, { surface: 'terminal' })
  const at = { workspaceId: null, paneKey: 'p', terminalId: 'term-new' }
  await t.emit({ ...at, state: 'done' })
  await later()
  assert.equal(t.count(DONE), 0)
  await t.emit({ ...at, state: 'working' })
  await t.emit({ ...at, state: 'done' })
  await t.emit({ ...at, state: 'done' })
  await later()
  assert.equal(t.count(DONE), 1)
  t.orca.clear()
  await later()
  assert.deepEqual(t.orca.calls(), [], 'nothing is followed, so Orca is not asked')
  await t.stop()
})

/** The dialog's requester on the worker, with a chat picked. */
async function dialog(t: Awaited<ReturnType<typeof started>>) {
  const requester = createRequester(
    t.ask,
    () => t.repo.dir,
    () => {},
  )
  await requester.open()
  requester.pick('chat:c1')
  const list = async () =>
    (await readDocument(t.ask, 'review.list', { root: t.repo.dir })).value as Listing
  const board = () => t.ask('review.board', { root: t.repo.dir }) as Promise<BoardResult>
  return { requester, list, board }
}

test('a request reaches the chat, and the review saved with it takes its row away', async () => {
  const t = await started()
  const { requester, list, board } = await dialog(t)
  const { request, prompt } = requester.state!.draft!
  requester.type('Mind the retries')
  assert.equal(await requester.send(), true)
  assert.equal(requester.state!.sent?.delivery, 'delivered')
  const [run] = t.orca.prompts()
  assert.equal(run.a[run.a.indexOf('--text') + 1], `${prompt} Mind the retries`)
  assert.equal((await list()).requests[0].id, request)
  assert.equal((await board()).requests[request], 'working', 'idle, before it took the prompt')
  const done = cli(t.store, ['save', '-', '--repo', t.repo.dir, '--request', request], small)
  assert.equal(done.code, 0, done.err)
  const after = await list()
  assert.deepEqual(after.requests, [])
  assert.equal(after.reviews.length, 2)
  await until(t.titles, (got) => got.includes(READY))
  await t.stop()
})

test('an agent that ends its turn without a review says so, and the row is dismissed', async () => {
  const t = await started()
  const { requester, list, board } = await dialog(t)
  const { request } = requester.state!.draft!
  await requester.send()
  assert.equal((await list()).requests[0].ended, undefined)
  t.set({ updatedAt: 5, lastAssistantMessage: 'I cannot' })
  for (let left = 200; left && !(await list()).requests[0].ended; left--) await later()
  assert.equal((await board()).requests[request], 'ended')
  await t.ask('review.dismiss', { root: t.repo.dir, request })
  assert.deepEqual((await list()).requests, [])
  assert.deepEqual(t.titles(), [])
  await t.stop()
})

test('a request that could not go leaves nothing, and a branch of no repository is refused', async () => {
  const t = await started()
  t.orca.change({ answers: { send: { json: { ok: false, error: { code: 'x', message: 'no' } } } } })
  const { requester, list } = await dialog(t)
  assert.equal(await requester.send(), false)
  assert.match(requester.state!.error, /Nothing was sent|may have/)
  const { request } = requester.state!.draft!
  const bad = {
    root: t.repo.dir,
    repo: t.repo.dir,
    request,
    base: '--output=x',
    target: toChat('c1'),
  }
  await assert.rejects(t.ask('review.request', bad), /not in the repository/)
  if (/Nothing was sent/.test(requester.state!.error)) assert.deepEqual((await list()).requests, [])
  await t.stop()
})

/** A chat that takes a message with the request id `q1`, and how its turn stands. */
async function waiting() {
  const t = await started({ state: 'working' })
  t.orca.change({ request: 'q1' })
  return {
    ...t,
    turn: (status: string, more: { outcome?: string; reason?: string } = {}) =>
      t.orca.change({ waits: { q1: { status, ...more } } }),
  }
}
const waits = (t: Awaited<ReturnType<typeof waiting>>) =>
  t.orca.calls().filter(({ a }) => a[1] === 'wait')

test('a prompt queued behind a running turn is announced when its own turn ends', async () => {
  const t = await waiting()
  await t.send(await t.preview(), toChat('c1'))
  await later()
  t.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'the earlier turn' })
  await later()
  assert.equal(t.count(DONE), 0)
  assert.deepEqual(waits(t)[0].a, ['agent', 'wait', 'q1', '--timeout', '1', '--json'])
  // The reply is the same as the one before, which Orca's answer does not mind.
  t.turn('done', { outcome: 'success' })
  await until(
    () => t.count(DONE),
    (n) => n > 0,
  )
  await later()
  assert.equal(t.count(DONE), 1)
  await t.stop()
})

test('a cancelled turn is not announced, and an unproven one is told by the listing', async () => {
  const cancelled = await waiting()
  cancelled.turn('done', { outcome: 'cancellation' })
  await cancelled.send(await cancelled.preview(), toChat('c1'))
  await later()
  cancelled.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'after' })
  await later()
  assert.equal(cancelled.count(DONE), 0)
  await cancelled.stop()

  const unproven = await waiting()
  unproven.turn('unproven', { reason: 'receipt_unavailable' })
  await unproven.send(await unproven.preview(), toChat('c1'))
  await later()
  unproven.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'after' })
  await until(
    () => unproven.count(DONE),
    (n) => n > 0,
  )
  await later()
  assert.equal(unproven.count(DONE), 1)
  await unproven.stop()
})

test('a queued request is not ended by the turn before it, and is by its own', async () => {
  const t = await waiting()
  const { requester, list, board } = await dialog(t)
  const { request } = requester.state!.draft!
  await requester.send()
  await later()
  t.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'the earlier turn' })
  await later()
  assert.equal((await list()).requests[0].ended, undefined)
  assert.equal((await board()).requests[request], 'working')
  t.turn('done', { outcome: 'failure' })
  for (let left = 200; left && !(await list()).requests[0].ended; left--) await later()
  assert.equal((await board()).requests[request], 'ended')
  assert.deepEqual(t.titles(), [])
  await t.stop()
})
