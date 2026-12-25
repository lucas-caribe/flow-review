// frontends/orca/ui/finish.ts and how the pages take a finished and a deleted review (frontends/orca/ui/session.ts,
// frontends/orca/ui/follow.ts), on the real worker
// and the saved answers of the command.
import { Repo, temp, test } from '../../../../tests/testenv'
import { assert, mockHost, mountWorker } from 'orca/testing'
import type { DeletionResult, ListedReview } from '../../src/protocol'
import { cli, reviewOf, save, show } from '../../../../tests/testreview'
import * as main from '../../src/worker'
import { createRemover, deletingHtml, lossText, neighbor, reviewMenu, undoHtml } from '../finish'
import { createFollower } from '../follow'
import { rowOf, type Ask } from '../session'

async function pages() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const worker = await mountWorker(main, { host: mockHost() })
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const make = (title: string) =>
    save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }], { title }))
  const asked: string[] = []
  const ask: Ask = (name, input) => {
    asked.push(name)
    return worker.request(name, input as never)
  }
  const page = (on: 'tab' | 'sidebar', view?: () => 'list' | 'review') =>
    createFollower(ask, on, repo.dir, {
      draw: () => {},
      move: () => {},
      showing: () => true,
      ...(view ? { view } : {}),
    })
  const run = (...args: string[]) => {
    const done = cli(store, args)
    assert.equal(done.code, 0, done.err)
  }
  return { store, worker, repo, make, ask, asked, page, run, close: () => worker.deactivate() }
}
const settle = () => new Promise((done) => setTimeout(done, 200))

test('the tab keeps a finished review on screen, and a new page opens on it', async () => {
  const t = await pages()
  const first = t.make('First')
  t.make('Second')
  const tab = t.page('tab')
  await tab.poll()
  await tab.pick(first)
  t.run('finish', first)
  await tab.poll()
  assert.equal(tab.review?.title, 'First')
  assert.deepEqual(
    [tab.state.phase, tab.state.list.length, tab.state.finished.length],
    ['ready', 1, 1],
  )
  const late = t.page('tab')
  await late.poll()
  assert.equal(late.review?.title, 'First')
  // With every review finished, it is still what the tab shows.
  t.run('finish', tab.state.list[0].id)
  await tab.poll()
  assert.equal(tab.review?.title, 'First')
  await settle()
  await t.close()
})

test('once deleted, nothing takes its place until another is picked', async () => {
  const t = await pages()
  const first = t.make('First')
  const second = t.make('Second')
  const tab = t.page('tab')
  const side = t.page('sidebar', () => 'review')
  await side.poll()
  await side.pick(first)
  await tab.poll()
  assert.equal(tab.review?.title, 'First')
  tab.feedback.type({ kind: 'overall' }, 'half', tab.review!.diff)
  await t.ask('review.delete', { root: t.repo.dir, id: first })
  for (const p of [tab, side]) await p.poll()
  for (const p of [tab, side])
    assert.deepEqual(
      [p.state.phase, p.state.gone, p.review, p.state.error],
      ['gone', 'First', null, null],
    )
  t.asked.length = 0
  await settle()
  await tab.feedback.flush()
  assert.ok(!t.asked.includes('review.answer'), 'what was typed has nowhere to go')
  t.make('Third')
  for (const p of [tab, side]) await p.poll()
  assert.deepEqual([tab.state.phase, tab.state.gone], ['gone', 'First'])
  assert.equal(tab.state.list.length, 2)
  await tab.load()
  assert.equal(tab.state.phase, 'gone')
  await side.pick(second)
  await tab.poll()
  assert.deepEqual([tab.review?.title, tab.state.gone], ['Second', undefined])
  await settle()
  await t.close()
})

test('a review that comes back as new after it was finished stops being new again', async () => {
  const t = await pages()
  const id = t.make('First')
  const tab = t.page('tab')
  const isNew = () => rowOf(tab.state, id)?.new
  /** The page marks the review as seen in its own time, with a run of the command. */
  const seen = async () => {
    for (const end = Date.now() + 10_000; isNew() !== false && Date.now() < end;) {
      await settle()
      await tab.poll()
    }
  }
  await tab.poll()
  await seen()
  assert.equal(isNew(), false)
  t.run('finish', id)
  await tab.poll()
  save(t.store, t.repo.dir, reviewOf([]), '--update', id)
  await tab.poll()
  await seen()
  assert.equal(isNew(), false)
  assert.equal(tab.state.finished.length, 0)
  await t.close()
})

test('nothing is deleted before the question is answered, and then once', async () => {
  const t = await pages()
  const id = t.make('First')
  const on = { root: t.repo.dir, id, title: 'First', from: 'list' as const }
  const remover = createRemover(t.ask, () => {})
  const reading = remover.open(on)
  assert.equal(await remover.confirm(), false, 'not before it says what goes')
  await reading
  assert.equal(remover.close(), true)
  assert.ok(!t.asked.includes('review.delete'))
  assert.equal(await remover.confirm(), false)
  await remover.open(on)
  const both = [remover.confirm(), remover.confirm()]
  assert.equal(remover.close(), false)
  assert.deepEqual(await Promise.all(both), [true, false])
  assert.equal(t.asked.filter((a) => a === 'review.delete').length, 1)
  assert.equal(remover.state, null)
  assert.throws(() => show(t.store, id))
  // One that is gone already: the question says so, and can be closed.
  await remover.open(on)
  assert.match(remover.state!.error, /no review/)
  assert.equal(await remover.confirm(), false)
  assert.equal(remover.close(), true)
  await t.close()
})

test('the question names the review and counts what goes, with a warning while an agent works', () => {
  const what: DeletionResult = { comments: 3, note: true, tests: 1, working: false }
  assert.equal(lossText(what), '3 comments, the overall note and 1 test result go with it.')
  assert.equal(lossText({ ...what, note: false, tests: 0 }), '3 comments go with it.')
  assert.equal(lossText({ ...what, comments: 1, note: false, tests: 0 }), '1 comment goes with it.')
  assert.equal(lossText({ ...what, comments: 0, tests: 0 }), 'The overall note goes with it.')
  assert.match(lossText({ ...what, comments: 0, note: false, tests: 0 }), /no comments/)
  const s = {
    root: '/w',
    id: 'x',
    title: '<T>',
    from: 'list' as const,
    what,
    busy: false,
    error: '',
  }
  assert.match(deletingHtml(s), /&lt;T&gt;/)
  assert.ok(!deletingHtml(s).includes('still working'))
  const warned = deletingHtml({ ...s, what: { ...what, working: true, agent: '<A>' } })
  assert.match(warned, /still working[^]*&lt;A&gt;[^]*no longer read them/)
  assert.match(undoHtml('<T>'), /&lt;T&gt;[^]*data-action="undo"/)
})

test('the menu of a finished review has Reopen in the place of Finish, and the focus goes to the next row', () => {
  const labels = (finished: boolean) =>
    reviewMenu('T', finished, () => {}).groups.flatMap((g) => g.items.map((i) => i.label))
  assert.deepEqual(labels(false), ['Finish', 'Delete'])
  assert.deepEqual(labels(true), ['Reopen', 'Delete'])
  const rows = ['a', 'b', 'c'].map((id) => ({ id }) as ListedReview)
  assert.deepEqual([neighbor(rows, 'a'), neighbor(rows, 'c')], ['b', 'b'])
  assert.equal(neighbor(rows.slice(0, 1), 'a'), null)
})
