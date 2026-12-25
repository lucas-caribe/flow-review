// Finishing, reopening and deleting through the worker: what the pages read, the watcher and the
// selection afterwards. A real worker on the saved answers of the
// command, over the stand-in Orca.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import { readDocument } from '../../ui/session'
import type { DeletionResult, Listing, StampResult } from '../protocol'
import { COOLDOWN } from '../deliver'
import { chatOf, type StandInChat } from '../../../../tests/testorca'
import { cli, contents, reviewOf, save, show } from '../../../../tests/testreview'
import { NEW, setup, toChat } from '../../../../tests/testsend'
import { TIMING } from '../watch'

TIMING.storeMs = 10
TIMING.chatMs = 10
COOLDOWN.ms = 0

const small = reviewOf([{ file: 'a.py', lines: [2, 2] }])
const later = () => new Promise((done) => setTimeout(done, 200))

async function started(chat: Partial<StandInChat> = {}) {
  const t = await setup()
  const set = (next: Partial<StandInChat>) =>
    t.orca.change({ chats: [chatOf('c1', { lastAssistantMessage: 'before', ...next })] })
  set(chat)
  const list = async (more: { shown?: string; recent?: boolean } = {}) =>
    (await readDocument(t.ask, 'review.list', { root: t.repo.dir, ...more })).value as Listing
  const ids = async () => {
    const { reviews, finished } = await list()
    return { list: reviews.map((r) => r.id), finished: finished.map((r) => r.id) }
  }
  const stamp = async () =>
    ((await t.ask('review.stamp', { on: 'tab', root: t.repo.dir })) as StampResult).stamp
  const finish = (finished: boolean) => t.ask('review.finish', { ...t.at, finished })
  const deletion = (): Promise<DeletionResult> => t.ask('review.deletion', t.at)
  return { ...t, set, list, ids, stamp, finish, deletion }
}

test('each of finish, reopen and delete changes the stamp and the lists', async () => {
  const t = await started()
  const other = save(t.store, t.repo.dir, small)
  const seen = [await t.stamp()]
  const next = async () => {
    const now = await t.stamp()
    assert.notEqual(now, seen.at(-1))
    seen.push(now)
  }
  await t.list()
  await t.finish(true)
  await next()
  assert.deepEqual(await t.ids(), { list: [other], finished: [t.id] })
  // The list a page opens on is not one from before.
  assert.equal((await t.list({ recent: true })).finished.length, 1)
  await t.finish(false)
  await next()
  assert.equal((await t.ids()).finished.length, 0)
  assert.equal((await t.list({ shown: t.id })).gone, undefined)
  assert.deepEqual(await t.ask('review.delete', t.at), { deleted: true })
  await next()
  assert.deepEqual(await t.ids(), { list: [other], finished: [] })
  assert.equal((await t.list({ shown: t.id })).gone, true)
  assert.deepEqual(
    contents(t.store).reviews.map(([id]) => id),
    [other],
  )
  await assert.rejects(t.ask('review.delete', t.at), /no review/)
  await t.stop()
})

test('a page can change only the reviews of its workspace', async () => {
  const t = await started()
  const elsewhere = { ...t.at, root: t.world.workspaces[1].path }
  for (const name of ['review.finish', 'review.deletion', 'review.delete'])
    await assert.rejects(t.ask(name, { ...elsewhere, finished: true }), /not of the workspace/)
  await assert.rejects(t.ask('review.finish', t.at), /Invalid/)
  await assert.rejects(t.ask('review.delete', { ...t.at, id: '../x' }), /Invalid review id/)
  assert.equal(show(t.store, t.id).id, t.id)
  await t.stop()
})

test('a reopened review is not announced, nor one an agent brings back', async () => {
  const t = await started()
  await t.finish(true)
  await later()
  await t.finish(false)
  await t.finish(true)
  save(t.store, t.repo.dir, small, '--update', t.id)
  await later()
  assert.deepEqual(t.world.notified, [])
  await t.restart()
  await later()
  assert.deepEqual(t.world.notified, [])
  await t.stop()
})

test('what goes with a review is counted, and an agent at work on it is named', async () => {
  const t = await started()
  assert.deepEqual(await t.deletion(), { comments: 1, note: false, tests: 1, working: false })
  t.answer({ do: 'overall', text: 'Good' })
  await t.send(await t.preview(), toChat('c1'))
  // The chat is idle, and has yet to take the prompt.
  const asked = await t.deletion()
  assert.deepEqual(asked, { comments: 1, note: true, tests: 1, working: true, agent: 'Chat c1' })
  t.set({ state: 'working', updatedAt: 2 })
  assert.equal((await t.deletion()).working, true)
  await later()
  t.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'after' })
  // The worker has to find it done twice, which takes longer on a busy machine.
  let working = true
  for (let left = 20; working && left; left--) {
    await later()
    working = (await t.deletion()).working
  }
  assert.equal(working, false)
  await t.stop()
})

test('a deleted review is followed no more, also after a restart, and a finished one is', async () => {
  const t = await started()
  await t.send(await t.preview(), toChat('c1'))
  await t.finish(true)
  t.set({ state: 'working', updatedAt: 2 })
  await later()
  await t.ask('review.delete', t.at)
  await later()
  t.orca.clear()
  await later()
  assert.deepEqual(t.orca.calls(), [], 'nothing is followed, so Orca is not asked')
  await t.restart()
  t.set({ state: 'done', updatedAt: 3, lastAssistantMessage: 'after' })
  await later()
  assert.deepEqual(t.orca.calls(), [])
  assert.deepEqual(t.world.notified, [])
  await t.stop()
})

test('a look or an event under way as a review is deleted announces nothing', async () => {
  const t = await started({ state: 'working' })
  t.orca.change({ request: 'q1' })
  await t.send(await t.preview(), toChat('c1'))
  // The command alone, so the worker still follows the chat as its turn ends.
  assert.equal(cli(t.store, ['user-delete', t.id]).code, 0)
  t.orca.change({ waits: { q1: { status: 'done', outcome: 'success' } } })
  await later()
  assert.deepEqual(t.world.notified, [])
  await t.stop()

  const u = await started()
  await u.send(await u.preview(), NEW, { surface: 'terminal' })
  const at = { workspaceId: null, paneKey: 'p', terminalId: 'term-new' }
  await u.emit({ ...at, state: 'working' })
  assert.equal(cli(u.store, ['user-delete', u.id]).code, 0)
  await u.emit({ ...at, state: 'done' })
  await later()
  assert.deepEqual(u.world.notified, [])
  await u.stop()
})

test('the worker shows a deleted review nowhere, whatever a page says', async () => {
  const t = await started()
  const selection = {
    review: t.id,
    flow: 'f',
    step: 's',
    file: 'a.py',
    ref: null,
    at: null,
    picked: true,
  }
  const root = t.repo.dir
  const { shown } = await t.ask('review.choose', { root, selection, known: 0 })
  await t.ask('review.delete', t.at)
  const ask = (mine: unknown) => t.ask('review.stamp', { on: 'tab', root, mine })
  assert.equal((await ask(null)).shown, null)
  assert.equal((await ask(shown)).shown, null)
  await assert.rejects(t.ask('review.choose', { root, selection, known: 0 }), /was deleted/)
  await t.stop()
})
