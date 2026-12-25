// How the tab follows a workspace's reviews (frontends/orca/ui/session.ts), on the real worker
// and the saved answers of the command.
import { Repo, temp, test } from '../../../../tests/testenv'
import { assert, mockHost, mountWorker } from 'orca/testing'
import type { Row } from '../../src/protocol'
import { cli, inStore, reviewOf, rowsOf, save } from '../../../../tests/testreview'
import * as main from '../../src/worker'
import { keepPlace, viewsOf } from '../model'
import type { StampResult } from '../../src/protocol'
import { createSession, patient, readDocument, STALE, type Ask, type State } from '../session'

async function following() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  let worker = await mountWorker(main, { host: mockHost() })
  const repo = new Repo().write('a.txt', 'one\n').write('b.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n').write('b.txt', 'two\n')
  const seen: State[] = []
  const asked: string[] = []
  const ask: Ask = (name, input) => {
    asked.push(name)
    return worker.request(name, input as never)
  }
  const made = createSession(ask, repo.dir, (s) => seen.push(s))
  const session = Object.assign(made, {
    async poll() {
      try {
        const got = await ask('review.stamp', { on: 'tab', root: repo.dir })
        await made.heard((got as StampResult).stamp)
      } catch (e) {
        made.failed(e)
      }
    },
  })
  return {
    store,
    repo,
    session,
    seen,
    asked,
    /** The worker as it is now. */
    worker: {
      request: (name: string, input: never) => worker.request(name, input),
      deactivate: () => worker.deactivate(),
    },
    /** Another worker takes over, which has read nothing yet. */
    async restart() {
      await worker.deactivate()
      worker = await mountWorker(main, { host: mockHost() })
    },
  }
}
const twoSteps = (title: string, extra: object[] = []) => ({
  title,
  flows: [
    ...extra,
    {
      id: 'f',
      name: 'Flow',
      steps: [
        { id: 's', label: 'First', refs: [{ file: 'a.txt', lines: [1, 1] }] },
        { id: 't', label: 'Second', refs: [{ file: 'b.txt', lines: [1, 1] }] },
      ],
    },
  ],
})

test('the first save and an update show without a click, a new review waits in the list', async () => {
  const { store, worker, repo, session } = await following()
  await session.poll()
  assert.equal(session.state.phase, 'empty')

  const id = save(store, repo.dir, twoSteps('First'))
  await session.poll()
  assert.equal(session.state.review?.title, 'First')

  // The reader is on the second step. The update puts a flow before theirs and changes the code.
  const { review } = session.state
  const place = { flow: 'f', step: 't', file: 'b.txt' }
  assert.deepEqual(keepPlace(place, viewsOf(review!), review!.files), place)
  repo.write('b.txt', 'zero\ntwo\n')
  const other = { id: 'g', name: 'New', steps: [{ id: 'x', label: 'X', refs: [] }] }
  save(store, repo.dir, twoSteps('Updated', [other]), '--update', id)
  await session.poll()
  const now = session.state.review!
  assert.equal(now.title, 'Updated')
  assert.notEqual(now.diff, review!.diff)
  assert.deepEqual(keepPlace(place, viewsOf(now), now.files), place)
  const file = now.files.find((f) => f.path === 'b.txt')!
  assert.deepEqual(await session.rows(file), rowsOf(store, id, 'b.txt') as Row[])

  const second = save(store, repo.dir, twoSteps('Second'))
  await session.poll()
  assert.equal(session.state.review?.id, id)
  assert.deepEqual(
    session.state.list.map((r) => [r.id, r.new]),
    [
      [second, true],
      [id, true],
    ],
  )
  await worker.deactivate()
})

test('the review on screen stays when another is saved', async () => {
  const { store, worker, repo, session } = await following()
  const first = save(store, repo.dir, twoSteps('First'))
  const second = save(store, repo.dir, twoSteps('Second'))
  const elsewhere = new Repo().write('a.txt', '1\n')
  elsewhere.commit()
  elsewhere.write('a.txt', '2\n')
  await session.poll()
  assert.equal(session.state.review?.id, second)
  await session.load(first)
  assert.equal(session.state.review?.id, first)
  // Another workspace's review changes the store, and nothing here.
  save(store, elsewhere.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]))
  await session.poll()
  assert.equal(session.state.review?.id, first)
  save(store, repo.dir, twoSteps('Second again'), '--update', second)
  await session.poll()
  assert.equal(session.state.review?.id, first)
  await session.load(second)
  assert.equal(session.state.review?.title, 'Second again')
  await worker.deactivate()
})

test('a store that did not change costs one small request and draws nothing', async () => {
  const { store, worker, repo, session, seen, asked } = await following()
  save(store, repo.dir, twoSteps('First'))
  await session.poll()
  const [drawn, before] = [seen.length, asked.length]
  await session.poll()
  await session.poll()
  assert.equal(seen.length, drawn)
  assert.deepEqual(asked.slice(before), ['review.stamp', 'review.stamp'])
  await worker.deactivate()
})

test('rows an update removed bring the new review instead', async () => {
  const { store, worker, repo, session, restart } = await following()
  const id = save(store, repo.dir, twoSteps('First'))
  await session.poll()
  const file = session.state.review!.files[0]
  repo.write('a.txt', 'three\n')
  save(store, repo.dir, twoSteps('Between'), '--update', id)
  repo.write('a.txt', 'three\n\n')
  save(store, repo.dir, twoSteps('Updated'), '--update', id)
  await restart()
  await assert.rejects(session.rows(file), (e) => (e as Error).message === STALE)
  assert.equal(session.state.review?.title, 'Updated')
  const now = session.state.review!.files[0]
  assert.equal((await session.rows(now)).at(-2)![3], 'three')

  repo.write('b.txt', 'four\n')
  save(store, repo.dir, twoSteps('Without its code'), '--update', id)
  inStore(store, 'DELETE FROM diff_rows')
  await session.poll()
  await assert.rejects(
    session.rows(session.state.review!.files[1]),
    /stored code of b\.txt is missing/,
  )
  await worker.deactivate()
})

test('a failed read keeps the review on screen, and says why', async () => {
  const { store, worker, repo, session } = await following()
  save(store, repo.dir, twoSteps('First'))
  let fail = true
  const flaky = createSession(
    (name, input) =>
      fail && name === 'review.list'
        ? Promise.reject(new Error('no answer'))
        : worker.request(name, input as never),
    repo.dir,
    () => {},
  )
  await flaky.load()
  assert.deepEqual([flaky.state.phase, flaky.state.error], ['error', 'no answer'])
  fail = false
  await flaky.load()
  assert.deepEqual([flaky.state.phase, flaky.state.error], ['ready', null])
  fail = true
  await flaky.load()
  assert.equal(flaky.state.error, 'no answer')
  assert.equal(flaky.state.review?.title, 'First')
  fail = false
  await flaky.load()
  assert.equal(flaky.state.error, null)
  assert.ok(session)
  await worker.deactivate()
})

test('a document that changes between two parts is read again from the start', async () => {
  const texts = ['"aaaa"', '"bbbb"']
  let at = 0
  const got = await readDocument(
    async (_, input) => {
      const { part, version } = input as { part: number; version?: string }
      if (part === 1 && at === 0) at = 1
      if (part > 0 && version !== String(at))
        throw Object.assign(new Error('x'), { code: 'conflict' })
      return {
        version: String(at),
        parts: 2,
        data: btoa(part ? texts[at].slice(3) : texts[at].slice(0, 3)),
      }
    },
    'review.show',
    { id: 'x' },
  )
  assert.deepEqual(got, { version: '1', value: 'bbbb' })
})

test('a request Orca holds back is sent again after the time it names', async () => {
  let left = 2
  const waits: number[] = []
  const ask = patient(
    async () => {
      if (left--) throw Object.assign(new Error('slow'), { code: 'rate_limited', retryAfterMs: 40 })
      return 'done'
    },
    async (ms) => waits.push(ms),
  )
  assert.equal(await ask('review.stamp'), 'done')
  assert.deepEqual(waits, [40, 40])
})

test('a pick from the list reads only the review, and the list when that review is gone', async () => {
  const { store, worker, repo, session, asked } = await following()
  const first = save(store, repo.dir, twoSteps('First'))
  const second = save(store, repo.dir, twoSteps('Second'))
  await session.poll()
  asked.length = 0
  await session.load(first)
  assert.equal(session.state.review?.title, 'First')
  assert.deepEqual(asked, ['review.show'])
  assert.equal(cli(store, ['user-delete', second]).code, 0)
  await session.load(second)
  assert.deepEqual([session.state.review?.title, session.state.error], ['First', null])
  assert.deepEqual(
    session.state.list.map((r) => r.id),
    [first],
  )
  await worker.deactivate()
})

test('a pick does not lose a list being read', async () => {
  const { store, worker, repo, session } = await following()
  const first = save(store, repo.dir, twoSteps('First'))
  save(store, repo.dir, twoSteps('Second'))
  await session.poll()
  save(store, repo.dir, twoSteps('Third'))
  await Promise.all([session.poll(), session.load(first)])
  assert.equal(session.state.review?.title, 'First')
  await session.poll()
  assert.equal(session.state.list.length, 3)
  await worker.deactivate()
})

test('a page that opens takes the last list read, unless the store holds other reviews', async () => {
  const { store, worker, repo, session, asked } = await following()
  const first = save(store, repo.dir, twoSteps('First'))
  await session.poll()
  const quick = () => {
    const ask: Ask = (name, input) => {
      asked.push(`${name} ${(input as { recent?: boolean }).recent}`)
      return worker.request(name, input as never)
    }
    return createSession(ask, repo.dir, () => {}, undefined, true)
  }
  save(store, repo.dir, twoSteps('First again'), '--update', first)
  asked.length = 0
  const opened = quick()
  await opened.load(first)
  // The review itself is the store's, whatever the list says.
  assert.equal(opened.state.review?.title, 'First again')
  assert.deepEqual(asked, ['review.list true', 'review.show undefined'])
  const second = save(store, repo.dir, twoSteps('Second'))
  const later = quick()
  await later.load(second)
  assert.equal(later.state.review?.title, 'Second')
  assert.equal(later.state.list.length, 2)
  await worker.deactivate()
})
