// How the worker notices that the store changed (docs/store.md, "Noticing a change"): what tells the pages, and
// that nothing is asked while it does not.
import { mountWorker, Repo, temp, test } from '../../../../tests/testenv'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost } from 'orca/testing'
import type { StampResult } from '../protocol'
import { mark } from '../../../../tests/testcommand'
import { cli, reviewOf, save, show } from '../../../../tests/testreview'
import { PROGRAMS } from '../run'
import * as main from '../worker'

const spec = (title: string) =>
  reviewOf([{ file: 'a.txt', lines: [2, 2] }], { title, tests: [{ id: 't1', title: 'T' }] })
const REQUEST = 'r-0123456789abcdef'
const to = { kind: 'chat', chat: 'c' }

/** A store with a request and a review: a comment, a mark and a send. The code has changed since. */
function stored() {
  const store = temp()
  const text = (word: string) => `line 1\n${word}\nline 3\n`
  const repo = new Repo().write('a.txt', text('one'))
  repo.commit()
  repo.write('a.txt', text('two'))
  const ok = (args: string[], input?: unknown) => {
    const done = cli(store, args, input, repo.dir)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  const id = save(store, repo.dir, spec('First'))
  const { diff } = show(store, id)
  const comment = (name: string) => ({
    ...{ do: 'comment-add', id: name, diff, file: 'a.txt', rows: [0, 0], text: `Why ${name}?` },
  })
  ok(['answer', id], comment('c1'))
  ok(['answer', id], { do: 'mark', flow: 'f', step: 's', diff })
  const key = () => JSON.parse(ok(['send', id, '--preview'])).all.key as string
  const send = (name: string) => ({ do: 'start', send: name, scope: 'all', key: key(), to })
  ok(['send', id], send('s-aaaaaaaa'))
  ok(['request'], { do: 'start', id: REQUEST, root: repo.dir, base: 'HEAD', to })
  repo.write('a.txt', `new\n${text('two')}`)
  return { store, repo, id, diff, ok, comment }
}

/** The worker's answers to a page that asks what is new. */
async function polling(store: string) {
  process.env.FLOW_REVIEW_HOME = store
  const worker = await mountWorker(main, { host: mockHost() })
  const poll = async () => {
    const got = await worker.request('review.stamp', { on: 'tab', root: null } as never)
    const { stamp, notes } = got as StampResult
    return { stamp, notes }
  }
  let last = await poll()
  /** Which of the two changed since it was last asked. */
  const news = async () => {
    const now = await poll()
    const out = (['stamp', 'notes'] as const).filter((k) => now[k] !== last[k])
    last = now
    return out.join()
  }
  return { news, stop: () => worker.deactivate() }
}

test("an agent's change reaches the stamp or the notes, each only for its own kind", async () => {
  const t = stored()
  const w = await polling(t.store)
  assert.equal(await w.news(), '')
  const steps: [string[], unknown, string][] = [
    [['answer', t.id], t.comment('c2'), 'notes'],
    [['answer', t.id], t.comment('c2'), ''],
    [['answer', t.id], { do: 'unmark', flow: 'f', step: 's' }, 'notes'],
    [['send', t.id], { do: 'finish', send: 's-aaaaaaaa', outcome: 'delivered' }, 'notes'],
    [['request'], { do: 'end', id: REQUEST }, 'stamp'],
    [['request'], { do: 'dismiss', id: REQUEST }, 'stamp'],
    [['request'], { do: 'dismiss', id: REQUEST }, ''],
    [['save', '-'], spec('Second'), 'stamp'],
    [['seen', t.id], undefined, 'stamp'],
    [['seen', t.id], undefined, ''],
    [['finish', t.id], undefined, 'stamp'],
    [['reopen', t.id], undefined, 'stamp'],
    // The comments move to the new diff.
    [['refresh', t.id], undefined, 'stamp,notes'],
    [['refresh', t.id], undefined, ''],
    [['save', '-', '--update', t.id], spec('Updated'), 'stamp'],
    [['show', t.id, '--json'], undefined, ''],
    [['user-delete', t.id], undefined, 'stamp'],
  ]
  for (const [args, input, expected] of steps) {
    t.ok(args, input)
    assert.equal(await w.news(), expected, args.join(' '))
    assert.equal(await w.news(), '', args.join(' '))
  }
  await w.stop()
})

test('while nothing changes the command is not run, and what was read is not read again', async () => {
  const t = stored()
  let runs: string[] = []
  const was = PROGRAMS.run
  PROGRAMS.run = ((file: string, args: string[], options: never) => {
    runs.push(args[2])
    return was(file, args, options)
  }) as typeof was
  const asked = () => {
    const said = runs
    runs = []
    return said
  }
  process.env.FLOW_REVIEW_HOME = t.store
  const worker = await mountWorker(main, { host: mockHost() })
  const ask = (name: string, input: object) => worker.request(name as never, input as never)
  const poll = () => ask('review.stamp', { on: 'tab', root: null })
  const open = async () => {
    await ask('review.show', { id: t.id, part: 0 })
    await ask('review.rows', { id: t.id, diff: t.diff, rows: 'files/00001.json', part: 0 })
  }
  // On Windows the start of the worker runs Python once.
  asked()
  for (let i = 0; i < 3; i++) await poll()
  assert.ok(asked().length <= 3)
  await open()
  assert.deepEqual(asked(), ['show'], 'the rows come with the review')
  for (let i = 0; i < 3; i++) {
    await poll()
    await open()
  }
  assert.deepEqual(asked(), [])
  // Another review, or feedback, does not make this one be read again.
  t.ok(['answer', t.id], t.comment('c2'))
  save(t.store, t.repo.dir, spec('Second'))
  await poll()
  await open()
  assert.deepEqual([...new Set(asked())], ['state'])
  PROGRAMS.run = was
  await worker.deactivate()
})

test('a change is seen when the count of commits comes back to one that was seen', async () => {
  const store = temp()
  const file = join(store, 'reviews.db')
  const was = PROGRAMS.run
  const said = { stamp: 'a', notes: 'a' }
  PROGRAMS.run = (async (program: string, args: string[], options: never) => {
    // The question which Python this is, on Windows.
    if (args[1] === '-c') return was(program, args, options)
    const state = { database: file, reviews: [], ...said }
    return { stdout: Buffer.from(JSON.stringify(state)), stderr: Buffer.of() }
  }) as never
  mark(store, 7)
  const w = await polling(store)
  const before = readFileSync(file)
  // What a poll sees of a commit that is then cut short: the count is raised, and goes back.
  mark(store, 8)
  said.stamp = 'b'
  assert.equal(await w.news(), 'stamp')
  writeFileSync(file, before)
  mark(store, 8)
  Object.assign(said, { stamp: 'a', notes: 'b' })
  assert.equal(await w.news(), 'stamp,notes')

  // The database is deleted and made again, up to the same count.
  rmSync(file)
  Object.assign(said, { stamp: '', notes: '' })
  assert.equal(await w.news(), 'stamp,notes')
  mark(store, 8)
  said.stamp = 'c'
  assert.equal(await w.news(), 'stamp')
  PROGRAMS.run = was
  await w.stop()
})
