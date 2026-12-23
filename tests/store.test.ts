// The store under trouble: commands killed at any point, writers at once, and what tells the worker that
// something changed.
import { CLI, Repo, temp } from './testenv'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { StampResult } from '../frontends/orca/src/protocol'
import { cli, contents, inStore, PACKAGES, reviewOf, save, show } from './testreview'
import * as main from '../frontends/orca/src/worker'

const spec = (title: string) =>
  reviewOf([{ file: 'a.txt', lines: [2, 2] }], { title, tests: [{ id: 't1', title: 'T' }] })
const REQUEST = 'r-0123456789abcdef'
const to = { kind: 'chat', chat: 'c' }

/** A store with a request and a review: a comment, a mark and a send. The code has changed since. */
function stored(lines = 3) {
  const store = temp()
  const text = (word: string) =>
    Array.from({ length: lines }, (_, i) => (i === 1 ? `${word}\n` : `line number ${i}\n`)).join('')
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
  const request = (name: string) => ({ do: 'start', id: name, root: repo.dir, base: 'HEAD', to })
  ok(['request'], request(REQUEST))
  repo.write('a.txt', `new\n${text('two')}`)
  return { store, repo, id, diff, ok, comment, send, request }
}

type End = { code: number | null; signal: string | null; err: string }
const ran = (args: string[], store: string, cwd: string, input: unknown): Promise<End> =>
  new Promise((done) => {
    const child = spawn(args[0], args.slice(1), {
      cwd,
      env: { ...process.env, FLOW_REVIEW_HOME: store },
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    let err = ''
    child.stderr.on('data', (d) => (err += d))
    child.stdin.on('error', () => {})
    child.on('close', (code, signal) => done({ code, signal, err }))
    child.stdin.end(input === undefined ? '' : JSON.stringify(input))
  })

/** Runs a command that kills itself as its statement number `at` (from 1) starts, or `ms` after that
 * while SQLite runs it. With 0 it runs to its end, and prints its statements. */
const killed = (args: string[], at: number, ms = 0) => [
  'python3',
  '-I',
  '-c',
  `${PACKAGES}
import signal, sqlite3, threading, time
from cli.main import main
# A send names the command as it was run.
sys.argv[0] = ${JSON.stringify(CLI)}
said, connect = [], sqlite3.connect
def die():
    time.sleep(${ms / 1000})
    os.kill(os.getpid(), signal.SIGKILL)
def started(sql):
    said.append(sql.split("(")[0][:40])
    if len(said) == ${at}:
        threading.Thread(target=die).start() if ${ms} else die()
def watched(*args, **more):
    db = connect(*args, **more)
    # So little is kept in memory that SQLite writes to the database before the commit.
    db.execute("PRAGMA cache_size = 5")
    db.set_trace_callback(started)
    return db
sqlite3.connect = watched
code = main(${JSON.stringify(args)})
if not ${at}:
    print("\\n".join(said), file=sys.stderr)
sys.exit(code)
`,
]

/** What the store holds, without the times and the values made at random. */
function settled(store: string): string {
  const { changes: _changes, ...tables } = contents(store)
  tables.reviews = tables.reviews.map((row) => row.filter((_, column) => column !== 3))
  const text = (row: unknown[]) =>
    JSON.stringify(row)
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME')
      .replace(/\d{8}-[0-9a-f]{6}/g, 'ID')
  return JSON.stringify(Object.entries(tables).map(([name, rows]) => [name, rows.map(text).sort()]))
}

test('a command killed at any point leaves the review as it was or fully changed', async () => {
  const t = stored(10_000)
  const cases: [string[], unknown?][] = [
    [['save', '-', '--request', REQUEST], spec('Second')],
    [['save', '-', '--update', t.id], spec('Updated')],
    [['refresh', t.id]],
    [['answer', t.id], t.comment('c2')],
    [['send', t.id], t.send('s-bbbbbbbb')],
    [['user-delete', t.id]],
  ]
  const before = settled(t.store)
  let journals = 0
  const ends = { before: 0, after: 0 }
  await Promise.all(
    cases.map(async ([args, input]) => {
      const copy = () => {
        const store = join(temp(), 'store')
        cpSync(t.store, store, { recursive: true })
        return store
      }
      const whole = copy()
      const done = await ran(killed(args, 0), whole, t.repo.dir, input)
      assert.equal(done.code, 0, done.err)
      const after = settled(whole)
      assert.notEqual(after, before)
      const said = done.err.trim().split('\n')
      const from = said.indexOf('BEGIN IMMEDIATE') + 1
      const commit = said.indexOf('COMMIT', from) + 1
      assert.ok(from && commit > from, done.err)
      const middle = [1, 2, 3].map((n) => from + Math.round(((commit - from) * n) / 4))
      const points: [number, number][] = [...middle, commit].map((at) => [at, 0])
      for (const ms of [0.05, 0.5, 2, 8]) points.push([commit, ms])
      for (const [at, ms] of points) {
        const store = copy()
        const end = await ran(killed(args, at, ms), store, t.repo.dir, input)
        if (!ms) assert.equal(end.signal, 'SIGKILL', end.err)
        if (existsSync(join(store, 'reviews.db-journal'))) journals++
        const got = settled(store)
        const where = `${args[0]} killed at ${said[at - 1]}, ${ms} ms`
        assert.ok(got === after || (got === before && end.code !== 0), where)
        if (!ms) assert.equal(got, before, where)
        ends[got === after ? 'after' : 'before']++
        // Nothing is left to repair: the same command does its work now.
        if (got === before) {
          const [file, ...rest] = [CLI, ...args]
          const again = await ran([file, ...rest], store, t.repo.dir, input)
          assert.equal(again.code, 0, again.err)
          assert.equal(settled(store), after, where)
        }
        rmSync(store, { recursive: true })
      }
    }),
  )
  assert.ok(journals >= cases.length, `${journals} runs were killed inside a write`)
  assert.ok(ends.before >= cases.length * 4, JSON.stringify(ends))
})

test('changes of every kind made at once all stay', async () => {
  const t = stored()
  const other = save(t.store, t.repo.dir, spec('Other'))
  const { diff } = show(t.store, t.id)
  const one = (args: string[], input?: unknown) => ran([CLI, ...args], t.store, t.repo.dir, input)
  const ends = await Promise.all([
    ...['c2', 'c3', 'c4', 'c5'].map((name) => one(['answer', t.id], t.comment(name))),
    one(['answer', t.id], { do: 'test', test: 't1', diff, result: 'fail' }),
    one(['send', t.id], { do: 'finish', send: 's-aaaaaaaa', outcome: 'delivered' }),
    one(['refresh', t.id]),
    one(['save', '-', '--request', REQUEST], spec('Asked for')),
    one(['save', '-', '--update', other], spec('Updated')),
    one(['archive', t.id]),
    one(['request'], t.request('r-1111111111111111')),
  ])
  for (const { code, err } of ends) assert.equal(code, 0, err)
  const now = show(t.store, t.id)
  assert.notEqual(now.diff, diff)
  assert.deepEqual(now.feedback.comments.map((c: { id: string }) => c.id).sort(), [
    ...['c1', 'c2', 'c3', 'c4', 'c5'],
  ])
  for (const c of now.feedback.comments) assert.deepEqual([c.diff, c.lines], [now.diff, [2, 2]])
  assert.equal(now.feedback.tests.t1.result, 'fail')
  assert.equal(now.feedback.sends[0].outcome, 'delivered')
  assert.equal(show(t.store, other).title, 'Updated')
  const listed = JSON.parse(t.ok(['list', '--json', '--archived']))
  assert.equal(listed.length, 3)
  assert.equal(listed.find((r: { id: string }) => r.id === t.id).archived, true)
  const waiting = JSON.parse(t.ok(['requests', '--json']))
  assert.deepEqual(
    waiting.map((r: { id: string }) => r.id),
    ['r-1111111111111111'],
  )
})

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
    [['archive', t.id], undefined, 'stamp'],
    [['restore', t.id], undefined, 'stamp'],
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
  // The command, after it has noted what it was asked.
  const [log, noting] = [join(temp(), 'log'), join(temp(), 'noting')]
  writeFileSync(
    noting,
    `import runpy, sys
open(${JSON.stringify(log)}, "a").write(sys.argv[1] + "\\n")
sys.argv[0] = ${JSON.stringify(CLI)}
runpy.run_path(sys.argv[0], run_name="__main__")
`,
  )
  const asked = () => {
    const said = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
    writeFileSync(log, '')
    return said.filter(Boolean)
  }
  process.env.FLOW_REVIEW_HOME = t.store
  const worker = await mountWorker(
    { default: (api) => main.default(api, noting) },
    { host: mockHost() },
  )
  const ask = (name: string, input: object) => worker.request(name as never, input as never)
  const poll = () => ask('review.stamp', { on: 'tab', root: null })
  const open = async () => {
    await ask('review.show', { id: t.id, part: 0 })
    await ask('review.rows', { id: t.id, diff: t.diff, rows: 'files/00001.json', part: 0 })
  }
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
  await worker.deactivate()
})

test('a change is seen when the count of commits comes back to one that was seen', async () => {
  const t = stored()
  const w = await polling(t.store)
  const file = join(t.store, 'reviews.db')
  const count = () => readFileSync(file).readUInt32BE(24)
  const before = readFileSync(file)
  // What a poll sees of a commit that is then cut short: the count is raised, and goes back.
  t.ok(['archive', t.id])
  const raised = count()
  assert.equal(await w.news(), 'stamp')
  writeFileSync(file, before)
  t.ok(['answer', t.id], t.comment('c2'))
  assert.equal(count(), raised)
  assert.equal(await w.news(), 'stamp,notes')

  // The database is deleted and made again, up to the same count.
  rmSync(file)
  assert.equal(await w.news(), 'stamp,notes')
  const id = save(t.store, t.repo.dir, spec('New'))
  inStore(
    t.store,
    `
while int.from_bytes(open(storage.database(), "rb").read(28)[24:], "big") < ${raised}:
    storage.set_archived("${id}", not storage.is_archived("${id}"))
`,
  )
  assert.equal(count(), raised)
  assert.equal(await w.news(), 'stamp')
  await w.stop()
})
