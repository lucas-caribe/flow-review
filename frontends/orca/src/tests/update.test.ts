// An update of a review asked for from a page: the dialog, the request to the agent, what the pages show
// while it runs, and the update saved with it. A real worker on the saved answers of the command, over the
// stand-in Orca.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import { createRequester } from '../../ui/newreview'
import { createFollower } from '../../ui/follow'
import { readDocument } from '../../ui/session'
import { staleHtml, updateOf } from '../../ui/update'
import type { BoardResult, DeletionResult, Listing } from '../protocol'
import { cli, reviewOf, save, show } from '../../../../tests/testreview'
import { setup, toChat, WROTE } from '../../../../tests/testsend'
import { chatOf, type StandInChat } from '../../../../tests/testorca'
import { COOLDOWN } from '../deliver'
import { TIMING } from '../watch'

TIMING.storeMs = 10
TIMING.chatMs = 10
COOLDOWN.ms = 0

const small = reviewOf([{ file: 'a.py', lines: [2, 2] }], { title: 'Updated' })
const UPDATED = 'Flow review updated'
const pause = () => new Promise((done) => setTimeout(done, 100))
async function until(what: () => unknown): Promise<void> {
  for (let left = 100; left; left--) {
    if (await what()) return
    await pause()
  }
  throw new Error('it did not come')
}

/** The worker with the chat that wrote the review and another one open, and the dialog for its update. */
async function open() {
  const t = await setup()
  const set = (next: Partial<StandInChat> = {}) =>
    t.orca.change({
      chats: [chatOf('other'), chatOf(WROTE, { lastAssistantMessage: 'before', ...next })],
    })
  set()
  const root = t.repo.dir
  const requester = createRequester(
    t.ask,
    () => root,
    () => {},
  )
  await requester.open({ id: t.id, title: 'A change' })
  const list = async () => (await readDocument(t.ask, 'review.list', { root })).value as Listing
  const board = () => t.ask('review.board', { root }) as Promise<BoardResult>
  const update = (request: string) => {
    const done = cli(t.store, ['save', '-', '--update', t.id, '--request', request], small)
    assert.equal(done.code, 0, done.err)
  }
  const said = () => t.world.notified.map(([title, body]) => `${title}: ${body}`)
  return { ...t, set, root, requester, list, board, update, said }
}

test('an update goes to the chat that wrote the review, and its save takes the request away', async () => {
  const t = await open()
  const { draft, picker } = t.requester.state!
  assert.equal(picker!.choice, `chat:${WROTE}`)
  assert.match(
    draft!.prompt,
    /^Flow review request r-\w+: run \S+ guide --request r-\w+ and update/,
  )
  assert.equal(await t.requester.send(), true)
  const [run] = t.orca.prompts()
  assert.equal(run.a[run.a.indexOf('--text') + 1], draft!.prompt)
  const [request] = (await t.list()).requests
  assert.deepEqual([request.id, request.update], [draft!.request, t.id])
  assert.equal((await t.board()).requests[request.id], 'working')
  await pause()
  t.update(request.id)
  const after = await t.list()
  assert.deepEqual(after.requests, [])
  assert.deepEqual(
    after.reviews.map((r) => r.id),
    [t.id],
  )
  assert.equal(show(t.store, t.id).feedback.comments.length, 1)
  await until(() => t.said().length)
  await pause()
  assert.deepEqual(t.said(), [`${UPDATED}: Updated`])
  await t.stop()
})

test('a review takes one update at a time, and another once the agent ended with nothing saved', async () => {
  const t = await open()
  const { request } = t.requester.state!.draft!
  await t.requester.send()
  const again = { root: t.root, update: t.id, target: toChat('other') }
  const second = 'r-2222222222222222'
  await assert.rejects(
    t.ask('review.request', { ...again, request: second }),
    /already updating this review. Nothing was sent/,
  )
  assert.equal(t.orca.prompts().length, 1)
  t.set({ updatedAt: 5, lastAssistantMessage: 'I cannot' })
  await until(async () => (await t.list()).requests[0].ended)
  assert.equal((await t.board()).requests[request], 'ended')
  assert.deepEqual(t.said(), [])
  await t.ask('review.request', { ...again, request: second })
  assert.deepEqual(
    (await t.list()).requests.map((r) => r.id),
    [second],
  )
  await t.stop()
})

test('an agent that is gone does not keep the review from another update', async () => {
  const t = await open()
  const old = 'r-1111111111111111'
  const to = { kind: 'chat', chat: 'closed' }
  cli(t.store, ['request'], { do: 'start', id: old, update: t.id, to })
  assert.equal((await t.board()).requests[old], 'ended')
  assert.equal(await t.requester.send(), true)
  assert.equal((await t.list()).requests.length, 1)
  await t.stop()
})

test('a prompt that did not go leaves no request, and a review of no workspace is refused', async () => {
  const t = await open()
  t.orca.change({ answers: { send: { json: { ok: false, error: { code: 'x', message: 'no' } } } } })
  assert.equal(await t.requester.send(), false)
  assert.match(t.requester.state!.error, /Nothing was sent/)
  assert.deepEqual((await t.list()).requests, [])
  for (const update of ['fr-99', '../x', 3])
    await assert.rejects(t.ask('review.draft', { root: t.root, update }))
  await t.stop()
})

test('a deletion says that an agent updates the review, and takes the request with it', async () => {
  const t = await open()
  await t.requester.send()
  const what = (await t.ask('review.deletion', t.at)) as DeletionResult
  assert.deepEqual([what.working, what.updating, what.agent], [true, true, `Chat ${WROTE}`])
  await t.ask('review.delete', t.at)
  assert.deepEqual((await t.list()).requests, [])
  await pause()
  assert.deepEqual(t.said(), [])
  await t.stop()
})

test('a saved update leaves another review on screen, and a finished one comes back to the list', async () => {
  const t = await open()
  const other = save(t.store, t.root, { ...small, title: 'Other' })
  const page = createFollower(t.ask, 'tab', t.root, { draw() {}, move() {} })
  await page.poll()
  await page.pick(other)
  await t.requester.send()
  cli(t.store, ['finish', t.id])
  await page.poll()
  const request = updateOf(page.state, t.id)!
  assert.equal(page.state.finished.length, 1)
  t.update(request.id)
  await page.poll()
  assert.equal(page.review!.id, other)
  assert.deepEqual(page.state.finished, [])
  assert.equal(page.state.list.find((r) => r.id === t.id)!.new, true)
  await t.stop()
})

test('a page offers the update until the review is written for the code it shows', async () => {
  const t = await open()
  const page = createFollower(t.ask, 'tab', t.root, { draw() {}, move() {} })
  await page.poll()
  const strip = (is: 'same' | 'changed' = 'same') => staleHtml({ is }, { review: page.review })
  assert.equal(strip(), '')
  assert.match(strip('changed'), /code has changed[^]*"refresh"[^]*"update"/)
  t.repo.write('a.py', 'alpha one\nBETA 2 two\ngamma three\nDELTA FOUR four\nfive\n')
  await t.ask('review.refresh', t.at)
  await page.poll()
  assert.match(strip(), /earlier code: 1 step outdated, \d+ changed lines in no flow\.[^]*"update"/)
  assert.ok(!strip().includes('"refresh"'))
  save(t.store, t.root, small, '--update', t.id)
  await page.poll()
  assert.equal(strip(), '')
  await t.stop()
})
