// The requests that read reviews (src/reviews.ts), through the worker and on stores the command
// wrote, read back the way the tab does (ui/session.ts).
import { Repo, temp } from './testenv'
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readDocument, type Ask } from '../ui/session'
import type { Listing, Review, Row } from './protocol'
import { reviewOf, rowsOf, save, show, tree } from './testreview'
import * as main from './worker'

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

test('a diff over 1 MiB comes back as stored: many files, a large one and one long line', async () => {
  const { store, worker, read, rows, sizes } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  // Quotes, backslashes, tabs and characters of two, three and four bytes, which JSON or UTF-8 make longer.
  const line = 'é "x" \\ \t 漢字 \u{1f600} '
  repo.write('big.txt', Array.from({ length: 60_000 }, (_, i) => `${i} ${line}\n`).join(''))
  repo.write('long.txt', `${line.repeat(90_000)}\nshort\n`)
  for (let i = 0; i < 12; i++) repo.write(`many/${i}.txt`, `${line.repeat(5)}\n`.repeat(1500))
  const id = save(store, repo.dir, reviewOf([{ file: 'long.txt', lines: [1, 1] }]))
  const review = await read(id)
  assert.equal(review.files.length, 14)
  for (const { path } of review.files)
    assert.deepEqual(await rows(review, path), rowsOf(store, id, path) as Row[], path)
  assert.equal((await rows(review, 'long.txt'))[0][3].length, line.length * 90_000)
  assert.ok(sizes.filter((n) => n > MIB / 2).length > 5)
  await worker.deactivate()
})

test('a review and a list over 1 MiB come in parts, without the feedback', async () => {
  const { store, worker, ask, read, sizes } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const long = 'Ünïcode "text" 漢 '.repeat(60_000)
  const id = save(
    store,
    repo.dir,
    reviewOf([{ file: 'a.txt', lines: [1, 1] }], { summary: long, title: long }),
  )
  const { feedback: _f, folder: _d, ...stored } = show(store, id)
  assert.deepEqual(await read(id), stored)
  const list = (await readDocument(ask, 'review.list', { root: repo.dir })).value as Listing
  assert.deepEqual(
    list.reviews.map((r) => [r.id, r.title === long]),
    [[id, true]],
  )
  assert.ok(sizes.length > 4)
  await worker.deactivate()
})

test('parts of two versions are never joined: an update midway starts the review again', async () => {
  const { store, worker, ask } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const review = (letter: string) =>
    reviewOf([{ file: 'a.txt', lines: [1, 1] }], { summary: letter.repeat(2 * MIB) })
  const id = save(store, repo.dir, review('a'))
  let updated = false
  const got = await readDocument(
    async (name, input) => {
      if ((input as { part: number }).part === 1 && !updated) {
        updated = true
        save(store, repo.dir, review('b'), '--update', id)
        // The parts of the first read are kept, so they still belong together.
      }
      return ask(name, input)
    },
    'review.show',
    { id },
  )
  assert.ok(/^(a+|b+)$/.test((got.value as Review).summary!))

  // The version is no longer kept: the parts asked for with it are refused, never cut from another.
  await assert.rejects(
    () => worker.request('review.show', { id, part: 1, version: '0'.repeat(32) }),
    /updated while it was being read/,
  )
  await worker.deactivate()
})

test('the rows of a diff an update removed are a conflict, so the page reads the review again', async () => {
  const { store, worker, read } = await reading()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]))
  const before = await read(id)
  for (const text of ['three\n', 'four\n']) {
    repo.write('a.txt', text)
    save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [1, 1] }]), '--update', id)
  }
  await assert.rejects(
    worker.request('review.rows', { id, diff: before.diff, rows: before.files[0].rows!, part: 0 }),
    (e) => (e as { code?: string }).code === 'conflict',
  )
  await worker.deactivate()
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
    await refused('review.rows', { ...good, rows: bad }, /Invalid rows file/)
  }
  await refused('review.rows', { ...good, rows: 'files/../../../review.json' }, /Invalid rows file/)
  await refused('review.rows', { ...good, rows: '../index.json' }, /Invalid rows file/)
  for (const part of [-1, 0.5, '0', null, 1, 1e30])
    await refused('review.rows', { ...good, part }, /Invalid part/)
  for (const root of ['', 'here', '--all', null, '/a\0b'])
    await refused('review.list', { root, part: 0 }, /Invalid workspace folder/)
  await refused('review.show', undefined, /Invalid review id/)
  await refused('review.show', { id: '20260101-000000', part: 0 }, /no review "20260101-000000"/)

  // A rows file that is a link out of the store.
  const rows = join(store, 'reviews', id, 'diffs', diff, good.rows)
  const outside = join(temp(), 'secret.json')
  renameSync(rows, outside)
  symlinkSync(outside, rows)
  await refused('review.rows', good, /not a file of the store/)
  await worker.deactivate()
})

test('the stamp changes when a review is saved or updated, and reading changes nothing', async () => {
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
  const reviews = join(store, 'reviews')
  const before = tree(reviews)
  await read(id)
  assert.deepEqual(tree(reviews), before)
  assert.equal(await stamp(), seen[2])
  await worker.deactivate()
})

test('a list says which reviews could not be read, and an unknown workspace has none', async () => {
  const { store, worker, ask } = await reading()
  const list = async () =>
    (await readDocument(ask, 'review.list', { root: temp() })).value as Listing
  assert.deepEqual(await list(), { reviews: [], archived: [], requests: [], problems: [] })
  const broken = join(store, 'reviews', '20260101-abcdef')
  mkdirSync(broken, { recursive: true })
  writeFileSync(join(broken, 'review.json'), '{')
  const { reviews, problems } = await list()
  assert.deepEqual(reviews, [])
  assert.match(problems[0], /^cannot read .*review\.json/)
  await worker.deactivate()
})
