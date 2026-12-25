// The strip that tells the code has changed, and Refresh (frontends/orca/ui/stale.ts): the watch on its own, and two
// pages on the real worker
// and the saved answers of the command.
import { Repo, temp, test } from '../../../../tests/testenv'
import { mock } from 'node:test'
import { assert, mockHost, mountWorker } from 'orca/testing'
import { cli, save, show } from '../../../../tests/testreview'
import type { ListedRequest, Review } from '../../src/protocol'
import * as main from '../../src/worker'
import { isCurrent } from '../comments'
import { createFeedback } from '../feedback'
import { createFollower } from '../follow'
import { createWatch, LOOK_MS, type Watched } from '../stale'
import { staleHtml } from '../update'

/** A watch whose questions the test answers. */
function watching() {
  const questions: { name: string; answer: (value: unknown) => void; fail: (e: Error) => void }[] =
    []
  const on: Watched = { root: '/r', review: { id: 'a', diff: '1' }, load: async () => {} }
  const clock = { now: 0 }
  const watch = createWatch(
    (name) =>
      new Promise((answer, fail) => {
        questions.push({ name, answer, fail })
      }),
    () => on,
    () => {},
    () => clock.now,
  )
  watch.follow()
  return { watch, on, clock, questions }
}
const settle = () => new Promise((done) => setTimeout(done))

test('one question is under way at a time, and a slow answer makes the next wait longer', async () => {
  const { watch, clock, questions } = watching()
  void watch.look()
  void watch.look()
  void watch.look()
  assert.equal(questions.length, 1)
  clock.now = 2000
  questions[0].answer({ changed: false })
  await settle()
  clock.now = 2000 + LOOK_MS
  void watch.look()
  assert.equal(questions.length, 1)
  clock.now = 22_000
  void watch.look()
  assert.equal(questions.length, 2)
  // The page got the focus back meanwhile: it asks once more, after this answer.
  void watch.look(true)
  void watch.look(true)
  assert.equal(questions.length, 2)
  questions[1].answer({ changed: true })
  await settle()
  assert.equal(questions.length, 3)
  assert.equal(watch.state.is, 'changed')
  questions[2].answer({ changed: false })
  await settle()
  assert.equal(watch.state.is, 'same')
})

test('an answer about a review that left the screen, or a failed question, changes nothing', async () => {
  const { watch, on, questions } = watching()
  void watch.look()
  on.review = { id: 'a', diff: '2' }
  watch.follow()
  questions[0].answer({ changed: true })
  await settle()
  assert.equal(watch.state.is, 'same')
  void watch.look(true)
  questions[1].answer({ changed: true })
  await settle()
  void watch.look(true)
  questions[2].fail(new Error('no git'))
  await settle()
  assert.equal(watch.state.is, 'changed')
})

test('a failed refresh says why and can be tried again', async () => {
  const { watch, on, questions } = watching()
  const first = watch.refresh()
  assert.equal(watch.state.is, 'refreshing')
  assert.equal(await watch.refresh(), false)
  void watch.look(true)
  assert.equal(questions.length, 1)
  questions[0].fail(new Error('the commit is gone'))
  assert.equal(await first, false)
  assert.deepEqual(watch.state, { is: 'failed', error: 'the commit is gone' })
  assert.match(
    staleHtml(watch.state),
    /has changed since this review.*Not refreshed: the commit is/,
  )
  const second = watch.refresh()
  on.review = { id: 'a', diff: '2' }
  questions[1].answer({ refreshed: true })
  assert.equal(await second, true)
  assert.equal(staleHtml(watch.state), '')
})

test('a finished review says nothing of changed code, only of an update under way', () => {
  const review = { diff: '2', written: '1', flows: [], coverage: { changed: 3, inFlows: 1 } }
  const on = { review: review as unknown as Review }
  assert.match(staleHtml({ is: 'changed' }, on), /Refresh[^]*Update review/)
  assert.match(staleHtml({ is: 'same' }, on), /earlier code/)
  assert.equal(staleHtml({ is: 'changed' }, { ...on, finished: true }), '')
  const request = { id: 'r-1', update: 'fr-1', to: {} } as ListedRequest
  const html = staleHtml({ is: 'changed' }, { ...on, finished: true, request })
  assert.match(html, /An agent is updating/)
  assert.ok(!html.includes('data-action'))
})

const spec = {
  title: 'A change',
  flows: [
    {
      id: 'f',
      name: 'Flow',
      steps: [{ id: 's', label: 'First', refs: [{ file: 'a.txt', lines: [2, 2] }] }],
    },
  ],
}

async function open() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const repo = new Repo().write('a.txt', 'one\ntwo\nthree\nfour\n')
  repo.commit()
  repo.write('a.txt', 'one\nTWO\nthree\nfour\n')
  const id = save(store, repo.dir, spec)
  const worker = await mountWorker(main, { host: mockHost() })
  const drawn: string[] = []
  const ask = (name: string, input?: unknown) => worker.request(name, input as never)
  const page = createFollower(ask, 'tab', repo.dir, {
    draw: (state, fresh) => {
      if (!fresh || !state.review) return
      const all = page.feedback.data?.comments ?? []
      drawn.push(all.map((c) => (isCurrent(c, state.review) ? 'on' : 'outdated')).join())
    },
    move: () => {},
  })
  await page.poll()
  await page.feedback.reload()
  const watch = createWatch(
    ask,
    () => ({ root: page.root, review: page.review, load: () => page.load() }),
    () => {},
  )
  watch.follow()
  return { store, repo, id, worker, page, watch, drawn }
}

test('Refresh brings the diff with the comments placed in it, the place and the draft', async () => {
  const { store, repo, id, worker, page, watch, drawn } = await open()
  const { diff } = page.review!
  const is = (): string => watch.state.is
  const select = (row: number, text: string) => {
    page.feedback.select({ diff, file: 'a.txt', first: row, last: row, code: [] })
    page.feedback.write(text)
  }
  // Rows: one, -two, +TWO, three, four.
  select(2, 'Why?')
  await page.feedback.add()
  select(4, 'Half a thought')
  const place = { ...page.where }

  repo.write('a.txt', 'zero\none\nTWO\nthree\nfour\n')
  await watch.look(true)
  assert.equal(is(), 'changed')
  assert.equal(page.review!.diff, diff)
  drawn.length = 0
  assert.equal(await watch.refresh(), true)
  assert.equal(is(), 'same')
  const now = page.review!
  assert.equal(now.diff, show(store, id).diff)
  assert.notEqual(now.diff, diff)
  // It was never drawn with comments of the diff before.
  assert.deepEqual(new Set(drawn), new Set(['on']))
  assert.deepEqual({ ...page.where }, place)
  const draft = page.feedback.draft!
  assert.deepEqual(
    [draft.text, draft.diff, draft.first, draft.code[0]],
    ['Half a thought', now.diff, 5, [' ', 4, 5, 'four']],
  )
  await watch.look(true)
  assert.equal(is(), 'same')

  // The draft's line goes: its text stays, on the diff it was selected in.
  repo.write('a.txt', 'zero\none\nTWO\nthree\n')
  await watch.refresh()
  assert.equal(page.feedback.draft!.text, 'Half a thought')
  assert.equal(page.feedback.draft!.diff, now.diff)
  await worker.deactivate()
})

test('a refusal reaches the page, and leaves the review on screen', async () => {
  const { store, repo, id, worker, page, watch } = await open()
  const { diff } = page.review!
  repo.branch('work')
  cli(store, ['save', '-', '--update', id, '--base', 'main'], spec)
  await page.poll()
  repo.dropBranch('main')
  assert.equal(await watch.refresh(), false)
  assert.match(watch.state.is === 'failed' ? watch.state.error : '', /no such branch/)
  assert.equal(page.review!.diff, diff)
  for (const name of ['review.changed', 'review.refresh', 'review.place'])
    await assert.rejects(worker.request(name, { root: repo.dir, id: '../x' } as never), /Invalid/)
  await worker.deactivate()
})

test('comments moved to a diff that is not here yet wait for it, and show without it in the end', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const comment = { id: 'c', file: 'a', side: 'new', lines: [1, 1], code: [], text: 'x' }
  let version = '1'
  const part = () => ({
    version,
    part: 0,
    parts: 1,
    data: btoa(
      JSON.stringify({
        format: 1,
        overall: '',
        comments: [{ ...comment, diff: version }],
        tests: {},
        reviewed: {},
      }),
    ),
  })
  const store = createFeedback(
    async () => part(),
    '/r',
    () => {},
  )
  const diffOf = () => store.data?.comments[0].diff
  store.show('a')
  store.arrive({ id: 'a', diff: '1' } as Review)
  await store.reload()
  assert.equal(diffOf(), '1')
  version = '2'
  await store.reload()
  assert.equal(diffOf(), '1')
  // The review with diff 2 comes, and brings them.
  const next = { id: 'a', diff: '2' } as Review
  await store.prepare(next)
  store.arrive(next)
  assert.equal(diffOf(), '2')
  // The next refresh is cut short: diff 3 never comes.
  version = '3'
  await store.reload()
  assert.equal(diffOf(), '2')
  mock.timers.tick(10_000)
  await store.reload()
  assert.equal(diffOf(), '3')
  mock.timers.reset()
})
