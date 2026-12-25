// The requests that read reviews (frontends/orca/src/reviews.ts), through the worker and on what the command
// answers, read back the way the tab does (frontends/orca/ui/session.ts).
import { CLI, Repo, temp, test, WINDOWS } from '../../../../tests/testenv'
import type { ExecFileOptions } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker } from 'orca/testing'
import { readDocument, type Ask } from '../../ui/session'
import type { ClassGraph, Listing, Review, Row } from '../protocol'
import { cli, reviewOf, rewrite, save } from '../../../../tests/testreview'
import { createReads } from '../reviews'
import { PROGRAMS } from '../run'
import * as main from '../worker'

const MIB = 1024 * 1024

/** A worker on a new store, whose answers are measured against Orca's cap. */
async function reading() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const worker = await mountWorker(main, { host: mockHost() })
  const sizes: number[] = []
  const ask: Ask = async (name, input) => {
    const answer = await worker.request(name, input as never)
    sizes.push(Buffer.byteLength(JSON.stringify(answer)))
    assert.ok(sizes[sizes.length - 1] <= MIB, `${name} answered ${sizes[sizes.length - 1]} bytes`)
    return answer
  }
  const read = async (id: string) =>
    (await readDocument(ask, 'review.show', { id })).value as Review
  const rows = async (r: Review, path: string) => {
    const file = r.files.find((f) => f.path === path)!
    const input = { id: r.id, diff: r.diff, rows: file.rows! }
    return (await readDocument(ask, 'review.rows', input)).value as Row[]
  }
  return { store, worker, ask, read, rows, sizes }
}

/** Answers each command with what `on` has for its name, until the test ends. */
function answering(on: Record<string, (args: string[]) => unknown>) {
  const was = PROGRAMS.run
  PROGRAMS.run = (async (_: string, [, , name, ...rest]: string[]) => {
    const said = on[name](rest)
    const stdout = Buffer.from(Buffer.isBuffer(said) ? said : `${JSON.stringify(said)}\n`)
    return { stdout, stderr: Buffer.alloc(0) }
  }) as never
  return () => (PROGRAMS.run = was)
}
const ID = 'fr-12'
const stateOf = (store: string, version = 'v') => ({
  database: join(store, 'reviews.db'),
  stamp: version,
  notes: '',
  reviews: [{ id: ID, version, finished: false }],
})
const lines = (...all: unknown[]) =>
  Buffer.from(all.map((one) => `${JSON.stringify(one)}\n`).join(''))

test('a diff over 1 MiB comes back as stored: many files, a large one and one long line', async () => {
  const { store, worker, read, rows, sizes } = await reading()
  // Quotes, backslashes, tabs and characters of two, three and four bytes, which JSON or UTF-8 make longer.
  const line = 'é "x" \\ \t 漢字 \u{1f600} '
  const added = (texts: string[]): Row[] => texts.map((t, i) => ['+', null, i + 1, t])
  const code: Record<string, Row[]> = {
    'big.txt': added(Array.from({ length: 60_000 }, (_, i) => `${i} ${line}`)),
    'long.txt': added([line.repeat(90_000), 'short']),
  }
  for (let i = 0; i < 12; i++) code[`many/${i}.txt`] = added(Array(1500).fill(line.repeat(5)))
  const nameOf = (path: string) =>
    `files/${String(Object.keys(code).indexOf(path) + 1).padStart(5, '0')}.json`
  const files = Object.keys(code).map((path) => ({ path, rows: nameOf(path) }))
  const review = { id: ID, diff: 'a'.repeat(16), files }
  const byName = new Map(files.map(({ path, rows: name }) => [name, code[path]]))
  // The last ones come with the review, as the command sends what its limit holds.
  const names = files.slice(4).map((f) => f.rows)
  const restore = answering({
    state: () => stateOf(store),
    show: () => lines({ version: 'v', review, rows: names }, ...names.map((n) => byName.get(n))),
    rows: ([id, diff, name]) => (id === ID && diff === review.diff ? byName.get(name) : null),
  })
  const got = await read(ID)
  assert.deepEqual(got, review)
  for (const path of Object.keys(code)) assert.deepEqual(await rows(got, path), code[path], path)
  assert.ok(sizes.filter((n) => n > MIB / 2).length > 5)
  restore()
  await worker.deactivate()
})

test('the classes of a review come in parts, and are worked out once for each diff', async () => {
  const { store, worker, ask, sizes } = await reading()
  let diff = 'a'.repeat(16)
  let version = 'v'
  let runs = 0
  const node = (i: number) => ({ name: `Class${i} ${'x'.repeat(400)}`, file: 'a.py', members: [] })
  const restore = answering({
    state: () => stateOf(store, version),
    show: () => lines({ version, review: { id: ID, diff, files: [] }, rows: [] }),
    classes: ([id]) => {
      runs++
      return id === ID
        ? { diff, nodes: Array.from({ length: 5000 }, (_, i) => node(i)), edges: [] }
        : null
    },
  })
  const classes = async () =>
    (await readDocument(ask, 'review.classes', { id: ID })).value as ClassGraph
  assert.equal((await classes()).nodes.length, 5000)
  assert.ok(sizes.length > 1)
  assert.equal((await classes()).diff, diff)
  assert.equal(runs, 1)
  diff = 'b'.repeat(16)
  version = 'w'
  assert.equal((await classes()).diff, diff)
  assert.equal(runs, 2)
  await assert.rejects(() => ask('review.classes', { id: '../x' }), /Invalid review id/)
  restore()
  await worker.deactivate()
})

test('the feedback is read again only when the store changed', async () => {
  const { store, worker, ask } = await reading()
  let runs = 0
  const restore = answering({
    state: () => stateOf(store),
    show: () => ({ overall: `read ${++runs}` }),
  })
  const feedback = async () => (await readDocument(ask, 'review.feedback', { id: ID })).value
  await ask('review.stamp', { on: 'tab', root: store })
  assert.deepEqual(await feedback(), { overall: 'read 1' })
  assert.deepEqual(await feedback(), { overall: 'read 1' })
  writeFileSync(join(store, 'reviews.db'), 'x'.repeat(100))
  // Both pages ask at once after a change, and share one read.
  assert.deepEqual(await Promise.all([feedback(), feedback()]), [
    { overall: 'read 2' },
    { overall: 'read 2' },
  ])
  assert.deepEqual(await feedback(), { overall: 'read 2' })
  restore()
  await worker.deactivate()
})

test('a review and a list over 1 MiB come in parts', async () => {
  const { store, worker, ask, read, sizes } = await reading()
  const long = 'Ünïcode "text" 漢 '.repeat(60_000)
  const review = { id: ID, root: '/w', title: long, summary: long, files: [] }
  const restore = answering({
    state: () => stateOf(store),
    repos: () => [],
    requests: () => [],
    list: () => [{ id: ID, root: '/w', title: long }],
    show: () => lines({ version: 'v', review, rows: [] }),
  })
  assert.deepEqual(await read(ID), review)
  const list = (await readDocument(ask, 'review.list', { root: '/w' })).value as Listing
  assert.deepEqual(
    list.reviews.map((r) => [r.id, r.title === long]),
    [[ID, true]],
  )
  assert.ok(sizes.length > 4)
  restore()
  await worker.deactivate()
})

test('parts of two versions are never joined: an update midway starts the review again', async () => {
  const { store, worker, ask } = await reading()
  let letter = 'a'
  const review = () => ({ id: ID, summary: letter.repeat(2 * MIB), files: [] })
  const restore = answering({
    state: () => stateOf(store, letter),
    show: () => lines({ version: letter, review: review(), rows: [] }),
  })
  const got = await readDocument(
    async (name, input) => {
      // The parts of the first read are kept, so they still belong together.
      if ((input as { part: number }).part === 1) letter = 'b'
      return ask(name, input)
    },
    'review.show',
    { id: ID },
  )
  assert.ok(/^(a+|b+)$/.test((got.value as Review).summary!))

  // The version is no longer kept: the parts asked for with it are refused, never cut from another.
  await assert.rejects(
    () => worker.request('review.show', { id: ID, part: 1, version: '0'.repeat(32) }),
    /updated while it was being read/,
  )
  restore()
  await worker.deactivate()
})

test('the command runs isolated, with its input, a limit of time and no session of an agent', async () => {
  process.env.ORCA_AGENT_SESSION_ID = 'a chat'
  process.env.FLOW_REVIEW_HOME = '/a store'
  const was = PROGRAMS.run
  const runs: unknown[] = []
  PROGRAMS.run = ((file: string, args: string[], { env, timeout }: ExecFileOptions) => {
    const run = { file, args, store: env!.FLOW_REVIEW_HOME, timeout, given: '' }
    runs.push(run)
    assert.ok(!Object.keys(env!).some((name) => name.startsWith('ORCA_')))
    const said = Promise.resolve({ stdout: Buffer.of(), stderr: Buffer.of() })
    const stdin = { on() {}, end: (text: string) => (run.given = text) }
    return Object.assign(said, { child: { stdin } })
  }) as never
  const change = { do: 'overall', text: 'Fine.' }
  const python = Promise.resolve({ name: 'python3', bin: 'python3' })
  await createReads(CLI, python).answer(ID, change)
  PROGRAMS.run = was
  await assert.rejects(
    createReads(CLI, Promise.resolve(null)).answer(ID, change),
    /needs Python 3\.9 or later/,
  )
  delete process.env.ORCA_AGENT_SESSION_ID
  const args = ['-I', CLI, 'answer', ID]
  const given = JSON.stringify(change)
  assert.deepEqual(runs, [{ file: 'python3', args, store: '/a store', timeout: 45_000, given }])
})

test('what a command that failed says reaches the page, and so does a missing python3', async () => {
  const { worker, ask } = await reading()
  const was = PROGRAMS.run
  for (const [error, said] of [
    [{ code: 1, stderr: Buffer.from('flow-review: no such review\n') }, /^Error: no such review$/],
    [{ code: 'ENOENT' }, WINDOWS ? /needs Python 3\.9 or later on PATH/ : /needs python3 on PATH/],
    [{ killed: true }, /took too long/],
    [{ code: 1 }, /flow-review failed/],
  ] as [object, RegExp][]) {
    PROGRAMS.run = (async () => {
      throw Object.assign(new Error('x'), error)
    }) as never
    await assert.rejects(ask('review.show', { id: ID, part: 0 }), said)
  }
  PROGRAMS.run = was
  await worker.deactivate()
})

test('rows an update removed are what a page had read, and a conflict to a new worker, so the page reads the review again', async () => {
  const { store, worker, read, rows } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]))
  const before = await read(id)
  for (const text of ['three\n', 'four\n']) {
    repo.write('a.txt', text)
    save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]), '--update', id)
  }
  assert.equal((await rows(before, 'a.txt'))[1][3], 'two')
  await worker.deactivate()
  const later = await mountWorker(main, { host: mockHost() })
  await assert.rejects(
    later.request('review.rows', { id, diff: before.diff, rows: before.files[0].rows!, part: 0 }),
    (e) => (e as { code?: string }).code === 'conflict',
  )
  await later.deactivate()
})

test('ids, names and parts from a page are checked, and nothing outside the store is read', async () => {
  const { store, worker, read } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]))
  const { diff, files } = await read(id)
  const good = { id, diff, rows: files[0].rows!, part: 0 }
  const refused = (name: string, input: unknown, why: RegExp) =>
    assert.rejects(() => worker.request(name, input as never), why)
  for (const bad of ['..', `${id}/../${id}`, '', '--help', null, 7, `${id}\n`]) {
    await refused('review.show', { id: bad, part: 0 }, /Invalid review id/)
    await refused('review.rows', { ...good, id: bad }, /Invalid review id/)
    await refused('review.rows', { ...good, diff: bad }, /Invalid diff id/)
    await refused('review.rows', { ...good, rows: bad }, /Invalid rows name/)
  }
  await refused('review.rows', { ...good, rows: 'files/../../../review.json' }, /Invalid rows name/)
  await refused('review.rows', { ...good, rows: '../index.json' }, /Invalid rows name/)
  for (const part of [-1, 0.5, '0', null, 1, 1e30])
    await refused('review.rows', { ...good, part }, /Invalid part/)
  for (const root of ['', 'here', '--all', null, '/a\0b'])
    await refused('review.list', { root, part: 0 }, /Invalid workspace folder/)
  await refused('review.show', undefined, /Invalid review id/)
  await refused('review.show', { id: 'fr-404', part: 0 }, /no review "fr-404"/)
  await worker.deactivate()
})

test('the stamp changes when a review is saved or updated, and reading leaves it', async () => {
  const { store, worker, read } = await reading()
  const stamp = async () =>
    ((await worker.request('review.stamp', { on: 'tab', root: null })) as { stamp: string }).stamp
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const seen = [await stamp()]
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]))
  seen.push(await stamp())
  save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]), '--update', id)
  seen.push(await stamp())
  assert.equal(new Set(seen).size, 3)
  assert.equal(cli(store, ['seen', id]).code, 0)
  const last = await stamp()
  await read(id)
  for (const args of [
    ['show', id],
    ['list'],
    ['state'],
    ['requests'],
    ['seen', id],
    ['refresh', id],
  ])
    assert.equal(cli(store, args, undefined, repo.dir).code, 0)
  assert.equal(await stamp(), last)
  await worker.deactivate()
})

test('a list says which reviews could not be read, and an unknown workspace has none', async () => {
  const { store, worker, ask } = await reading()
  const list = async (root = temp()) =>
    (await readDocument(ask, 'review.list', { root })).value as Listing
  const none = { reviews: [], finished: [], requests: [], problems: [] }
  assert.deepEqual(await list(), none)
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const broken = save(store, repo.dir, reviewOf([]))
  const good = save(store, repo.dir, reviewOf([]))
  rewrite(store, 'reviews', broken, '{')
  const { reviews, problems } = await list(repo.dir)
  assert.deepEqual(
    reviews.map((r) => r.id),
    [good],
  )
  assert.match(problems[0], new RegExp(`^cannot read review ${broken}: `))
  assert.deepEqual(await list(), none)
  await worker.deactivate()
})
