// `flow-review save`, `list` and `show`: what is checked, stored and kept.
import { CLI, REAL_HOME, Repo, run, temp, TEST_HOME, TEST_STORE } from './testenv'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import {
  cli,
  contents,
  diffsOf,
  inPython,
  inStore,
  json,
  PACKAGES,
  reviewOf,
  rewrite,
  rowsOf,
  save,
  show,
  type Ref,
} from './testreview'

const EXAMPLE = fileURLToPath(new URL('../example/flows.example.json', import.meta.url))
const MAKE_DEMO = fileURLToPath(new URL('../example/make-demo.sh', import.meta.url))

/** A repository whose `a.txt` has lines 1 to 5, the third of them changed. */
function small(): Repo {
  const r = new Repo()
  r.write('a.txt', '1\n2\n3\n4\n5\n').write('same.txt', 'x\ny\n').commit()
  return r.write('a.txt', '1\n2\nthree\n4\n5\n')
}
const third: Ref = { file: 'a.txt', lines: [3, 3] }

test('the demo is stored, with its coverage and the example without its emoji', () => {
  const dir = join(temp(), 'demo')
  assert.equal(run('bash', [MAKE_DEMO, dir]).code, 0)
  const store = join(temp(), 'store')
  const done = cli(store, ['save', EXAMPLE, '--repo', dir])
  assert.equal(done.code, 0, done.err)
  assert.match(done.out, /changed lines in a flow: 93\/93/)
  assert.ok(!done.out.includes('in no flow'))
  const [listed] = JSON.parse(cli(store, ['list', '--json'], '', join(dir, 'app')).out)
  assert.equal(listed.inFlows, 93)
  const stored = show(store, listed.id)
  const example = json(EXAMPLE)
  assert.deepEqual(stored.overview.built, example.overview.built)
  assert.equal(stored.flows[0].name, example.flows[0].name)
  assert.ok(!('emoji' in stored.flows[0]))
  // An unchanged file a step points at is stored with its text.
  assert.equal(rowsOf(store, listed.id, 'app/orders/service.py').length, 4)
  // The database is all there is.
  assert.deepEqual(readdirSync(store), ['reviews.db'])
})

test('a bad reference refuses the save, with every problem and its flow and step named', () => {
  const r = small()
  r.write('bin', new Uint8Array([0, 1])).write('old.txt', 'o\n')
  const store = join(temp(), 'store')
  const cases: [Ref, RegExp][] = [
    [{ file: 'gone.txt', lines: [1, 1] }, /gone\.txt is neither in the diff nor in the base/],
    [{ file: 'a.txt', lines: [4, 90] }, /a\.txt lines 4-90 are not there: .* ends at line 5/],
    [{ file: 'old.txt', lines: [1, 1], side: 'old' }, /old\.txt has no lines on the old side/],
    [{ file: 'bin', lines: [1, 1] }, /bin is binary/],
    [{ file: '../x', lines: [1, 1] }, /"\.\.\/x" must be a plain path/],
    [{ file: '/etc/passwd', lines: [1, 1] }, /must be a plain path/],
    [{ file: 'b/../../x', lines: [1, 1] }, /must be a plain path/],
    [{ file: 'a.txt', lines: [3] }, /"lines" must be \[first, last\]/],
    [{ file: 'a.txt', lines: 3 }, /"lines" must be/],
    [{ file: 'a.txt', lines: [5, 2] }, /"lines" must be/],
    [{ file: 'a.txt', lines: [0, 2] }, /"lines" must be/],
    [{ file: 'a.txt', lines: [true, 2] }, /"lines" must be/],
    [{ file: 'a.txt', lines: [1, 2], side: 'left' }, /"side" must be one of new, old/],
  ]
  const done = cli(store, ['save', '-', '--repo', r.dir], reviewOf(cases.map(([ref]) => ref)))
  assert.equal(done.code, 1)
  assert.equal(done.out, '')
  assert.match(done.err, new RegExp(`nothing was saved, ${cases.length} problems:`))
  for (const [, message] of cases) assert.match(done.err, message)
  assert.equal(done.err.match(/flow f, step s/g)?.length, cases.length)
  assert.ok(!existsSync(store))
})

test('a malformed review is refused by name, never with a traceback', () => {
  const r = small()
  const step = { id: 's', label: 'Step', refs: [third] }
  const flow = { id: 'f', name: 'Flow', steps: [step] }
  const cases: [unknown, RegExp][] = [
    ['{"flows": [', /is not valid JSON: .*line 1/],
    ['[]', /review: must be an object/],
    ['{}', /review: "flows" must hold at least one/],
    [{ flows: 'x' }, /"flows" must be a list/],
    [{ flows: [null] }, /flow number 1: must be an object/],
    [{ flows: [{ name: 'F', steps: [step] }] }, /flow number 1: "id" is missing/],
    [{ flows: [{ ...flow, id: 'a/b' }] }, /flow a\/b: "id" must be 1 to 64 letters/],
    [{ flows: [flow, flow] }, /flow f: this id is used twice/],
    [{ flows: [{ ...flow, steps: [step, step] }] }, /flow f, step s: this id is used twice/],
    [{ flows: [{ ...flow, steps: [] }] }, /flow f: "steps" must hold at least one/],
    [{ flows: [{ ...flow, steps: [{ ...step, id: 7 }] }] }, /flow f, step number 1: "id" must/],
    [{ flows: [{ ...flow, steps: [{ ...step, kind: ['x'] }] }] }, /"kind" must be one of/],
    [{ flows: [{ ...flow, steps: [{ ...step, ref: [] }] }] }, /unknown field "ref"/],
    [{ flows: [{ ...flow, steps: [{ ...step, note: 5 }] }] }, /"note" must be text/],
    [{ flows: [{ ...flow, name: '\ud800' }] }, /"name" must be text/],
    [{ flows: [{ ...flow, edges: [['s', 'z']] }] }, /flow f, edge .*: unknown step "z"/],
    [{ flows: [{ ...flow, edges: ['s'] }] }, /edge "s" must be/],
    [
      reviewOf([], {
        tests: [
          { id: 't', title: 'T' },
          { id: 't', title: 'T' },
        ],
      }),
      /test t: .*twice/,
    ],
    [reviewOf([], { tests: [{ id: 't', title: 'T', flow: 'z' }] }), /test t: unknown flow "z"/],
    [
      reviewOf([], { tests: [{ id: 't', title: 'T', covers: ['A'] }] }),
      /test t: unknown requirement "A"/,
    ],
    [
      reviewOf([], { overview: { requirements: [{ id: 'A', title: 'T', status: 'no' }] } }),
      /requirement A: "status" must be one of/,
    ],
  ]
  const store = join(temp(), 'store')
  for (const [review, message] of cases) {
    const done = cli(store, ['save', '-', '--repo', r.dir], review)
    assert.equal(done.code, 1, JSON.stringify(review))
    assert.match(done.err, message)
    assert.ok(!done.err.includes('Traceback'), done.err)
  }
  assert.ok(!existsSync(store))
})

test('changed lines in no flow are reported as refs, and do not refuse the save', () => {
  const r = small()
  r.write('new.txt', 'a\nb\n').write('empty.txt', '')
  const store = temp()
  const done = cli(
    store,
    ['save', '-', '--repo', r.dir],
    reviewOf([{ file: 'same.txt', lines: [1, 1] }]),
  )
  assert.equal(done.code, 0, done.err)
  assert.match(done.out, /changed lines in a flow: 0\/4/)
  assert.match(done.out, /in no flow.*\n {2}a\.txt old 3\n {2}a\.txt 3\n {2}new\.txt 1-2\n/)
  assert.match(done.out, /no lines to reference:\n {2}empty\.txt \[added\]/)
  const [{ id }] = JSON.parse(cli(store, ['list', '--all', '--json']).out)
  assert.deepEqual(show(store, id).coverage.leftOut, [
    { file: 'a.txt', side: 'old', lines: [3, 3] },
    { file: 'a.txt', side: 'new', lines: [3, 3] },
    { file: 'new.txt', side: 'new', lines: [1, 2] },
  ])
  // Those refs, given back, cover everything.
  save(store, r.dir, reviewOf(show(store, id).coverage.leftOut), '--update', id)
  assert.equal(show(store, id).coverage.inFlows, 4)
})

test('every range `changes` prints covers its changes', () => {
  const r = new Repo()
  const lines = Array.from({ length: 40 }, (_, i) => `${i + 1}`)
  r.write('a.txt', lines.join('\n') + '\n').commit()
  const edited = lines.filter((_, i) => ![0, 9, 25, 39].includes(i))
  edited.splice(11, 0, 'new')
  r.write('a.txt', edited.join('\n') + '\n')
  const store = temp()
  const out = cli(store, ['changes', '--repo', r.dir]).out
  const refs = /a\.txt \[.*?\] (.*)/
    .exec(out)![1]
    .split(', ')
    .map((text) => {
      const [a, b = a] = text.replace('old ', '').split('-').map(Number)
      return { file: 'a.txt', lines: [a, b], ...(text.startsWith('old') ? { side: 'old' } : {}) }
    })
  assert.ok(refs.length > 2, out)
  const { coverage } = show(store, save(store, r.dir, reviewOf(refs)))
  assert.deepEqual(coverage, { changed: 5, inFlows: 5, leftOut: [] })
})

test("an update replaces the agent's part and keeps the reviewer's", () => {
  const r = small()
  const store = temp()
  const test1 = { tests: [{ id: 't1', title: 'Check it' }] }
  const id = save(store, r.dir, reviewOf([third], test1))
  const first = show(store, id)
  const feedback = {
    format: 1,
    overall: 'Nearly there',
    comments: [
      {
        id: 'c1',
        diff: first.diff,
        file: 'a.txt',
        side: 'new',
        lines: [3, 3],
        code: [['+', null, 3, 'three']],
        text: 'Why?',
      },
    ],
    tests: { t1: { result: 'fail', note: 'broke', title: 'Check it', diff: first.diff } },
    reviewed: { f: { s: { diff: first.diff } } },
  }
  rewrite(store, 'feedback', id, feedback)

  r.write('a.txt', '0\n1\n2\nthree\n4\n5\n')
  const dropped = {
    title: 'Second',
    flows: [{ id: 'g', name: 'G', steps: [{ id: 'x', label: 'X', refs: [third] }] }],
  }
  assert.equal(save(store, r.dir, dropped, '--update', id), id)
  const second = show(store, id)
  // The comment follows its line; the test's result and the step the review dropped stay as they were.
  const was = structuredClone(feedback)
  Object.assign(was.comments[0], {
    diff: second.diff,
    lines: [4, 4],
    code: [['+', null, 4, 'three']],
  })
  assert.deepEqual(second.feedback, { overallUpdated: '', sends: [], ...was })
  assert.equal(second.title, 'Second')
  assert.equal(second.created, first.created)
  assert.ok(second.updated > first.updated)
  assert.notEqual(second.diff, first.diff)
  assert.deepEqual(diffsOf(store, id), [first.diff, second.diff].sort())
  assert.equal(contents(store).reviews.length, 1)

  // The same code is the same diff; one that nothing names any more goes. The one before the update
  // stays for what is being written on it.
  r.write('a.txt', '9\n')
  const nine = reviewOf([{ file: 'a.txt', lines: [1, 1] }])
  save(store, r.dir, nine, '--update', id)
  const ninth = show(store, id).diff
  r.write('a.txt', '8\n')
  save(store, r.dir, nine, '--update', id)
  assert.ok(diffsOf(store, id).includes(ninth))
  r.write('a.txt', '7\n')
  save(store, r.dir, nine, '--update', id)
  assert.ok(!diffsOf(store, id).includes(ninth))
  r.write('a.txt', '1\n2\nthree\n4\n5\n')
  save(store, r.dir, reviewOf([third]), '--update', id)
  assert.equal(show(store, id).diff, first.diff)
})

test('a refused update leaves the review as it was', () => {
  const r = small()
  const store = temp()
  const id = save(store, r.dir, reviewOf([third]))
  const before = contents(store)
  const bad = reviewOf([{ file: 'a.txt', lines: [80, 90] }])
  assert.equal(cli(store, ['save', '-', '--update', id], bad).code, 1)
  assert.deepEqual(contents(store), before)
})

test('an update names its review, and keeps to its workspace and base', () => {
  const r = small()
  r.commit()
  const store = temp()
  const id = save(store, r.dir, reviewOf([third]), '--base', 'HEAD~1')
  const again = cli(store, ['save', '-', '--update', id], reviewOf([third]), temp())
  assert.equal(again.code, 0, again.err)
  assert.equal(show(store, id).base.ref, 'HEAD~1')
  // The same title without --update is another review.
  assert.notEqual(save(store, r.dir, reviewOf([third]), '--base', 'HEAD~1'), id)

  const other = small()
  let done = cli(store, ['save', '-', '--update', id, '--repo', other.dir], reviewOf([third]))
  assert.equal(done.code, 1)
  assert.match(done.err, /is of .*, not of/)
  for (const name of ['20200101-aaaaaa', '../reviews', '']) {
    done = cli(store, ['save', '-', '--update', name], reviewOf([third]))
    assert.equal(done.code, 1)
    assert.match(done.err, /no review "/)
  }
})

test('list answers the reviews of one workspace, last updated first', () => {
  const a = small()
  const b = small()
  const store = join(temp(), 'store')
  const ids = (...args: string[]) =>
    JSON.parse(cli(store, ['list', '--json', ...args]).out).map((r: any) => r.id)
  assert.deepEqual(ids('--repo', a.dir), [])
  assert.ok(!existsSync(store), 'reading makes no store')
  const one = save(store, a.dir, reviewOf([third]))
  const two = save(store, a.dir, reviewOf([third]))
  const three = save(store, b.dir, reviewOf([third]))
  assert.deepEqual(ids('--repo', a.dir), [two, one])
  save(store, a.dir, reviewOf([third]), '--update', one)
  assert.deepEqual(ids('--repo', a.dir), [one, two])
  assert.deepEqual(ids('--all'), [one, three, two])
  assert.deepEqual(ids('--repo', '/no/such/folder'), [])
  assert.match(
    cli(store, ['list', '--repo', a.dir]).out,
    /A change {2}\(0 comments, 0 failed tests\)/,
  )

  // One unreadable review is named, and the others are still listed.
  rewrite(store, 'reviews', one, '{')
  const done = cli(store, ['list', '--json', '--all'])
  assert.equal(done.code, 0)
  assert.equal(JSON.parse(done.out).length, 2)
  assert.match(done.err, new RegExp(`cannot read .*${one}`))
})

test('a save waits for a write under way, and saves at once all land', async () => {
  const r = small()
  const store = join(temp(), 'store')
  // The first saves make the database, all at once.
  const saves = async (n: number) => {
    const codes = await Promise.all(
      Array.from(
        { length: n },
        () =>
          new Promise((resolve) => {
            const p = spawn(CLI, ['save', '-', '--repo', r.dir], {
              env: { ...process.env, FLOW_REVIEW_HOME: store },
            })
            p.on('close', resolve)
            p.stdin.end(JSON.stringify(reviewOf([third])))
          }),
      ),
    )
    assert.deepEqual(
      codes,
      codes.map(() => 0),
    )
  }
  await saves(6)

  const holder = spawn(
    'python3',
    [
      '-I',
      '-c',
      `${PACKAGES}
import time
with storage.writing():
    storage.changed("reviews")
    print("held", flush=True)
    time.sleep(1)
`,
    ],
    { env: { ...process.env, FLOW_REVIEW_HOME: store } },
  )
  await new Promise((resolve) => holder.stdout.once('data', resolve))
  // The files SQLite keeps beside the database are the user's alone too.
  const names = readdirSync(store).sort()
  assert.deepEqual(names, ['reviews.db', 'reviews.db-journal'])
  for (const name of names) assert.equal(statSync(join(store, name)).mode & 0o777, 0o600, name)
  assert.equal(statSync(store).mode & 0o777, 0o700)
  const from = Date.now()
  save(store, r.dir, reviewOf([third]))
  assert.ok(Date.now() - from > 500)
  assert.equal(JSON.parse(cli(store, ['list', '--all', '--json']).out).length, 7)
})

test('a write that waited too long says so, and changes nothing', () => {
  const r = small()
  const store = temp()
  const id = save(store, r.dir, reviewOf([third]))
  const before = contents(store)
  const done = inPython(
    store,
    `
import sqlite3
from cli.main import main
storage.LOCK_WAIT = 0.1
other = sqlite3.connect(storage.database(), isolation_level=None)
other.execute("BEGIN IMMEDIATE")
sys.exit(main(["archive", "${id}"]))
`,
  )
  assert.equal(done.code, 1)
  assert.match(done.err, /another command held the store for 0\.1s; nothing was changed, try again/)
  assert.deepEqual(contents(store), before)
})

test('a file that is no database is named, never with a traceback', () => {
  const store = temp()
  writeFileSync(join(store, 'reviews.db'), 'not a database, but long enough to be read as one')
  const done = cli(store, ['list', '--all'])
  assert.equal(done.code, 1)
  assert.match(done.err, /^flow-review: cannot use \S+reviews\.db: .*not a database/)
})

test('a relative FLOW_REVIEW_HOME and a later format are refused', () => {
  const r = small()
  let done = cli('relative', ['list'])
  assert.equal(done.code, 1)
  assert.match(done.err, /must be an absolute path/)
  const store = temp()
  const id = save(store, r.dir, reviewOf([third]))
  const before = contents(store)
  inStore(store, 'storage.connect().execute("PRAGMA user_version = 2")')
  const review = JSON.stringify(reviewOf([third]))
  for (const [args, input] of [
    [['show', id]],
    [['list', '--all']],
    [['state']],
    [['requests', '--repo', r.dir]],
    [['save', '-', '--repo', r.dir], review],
    [['save', '-', '--update', id], review],
    [['answer', id], '{"do": "overall", "text": "x"}'],
    [['user-delete', id]],
  ] as [string[], string?][]) {
    done = cli(store, args, input)
    assert.equal(done.code, 1, args[0])
    assert.equal(done.out, '')
    assert.match(done.err, /later format \(2\); update the plugin\n$/)
  }
  inStore(
    store,
    'import sqlite3; sqlite3.connect(storage.database()).execute("PRAGMA user_version = 1")',
  )
  assert.deepEqual(contents(store), before)
})

test('the CLI runs from any folder, isolated, and writes nothing in its own', () => {
  const dir = temp()
  mkdirSync(join(dir, 'core'))
  writeFileSync(join(dir, 'json.py'), 'raise SystemExit("planted")')
  const done = run(CLI, ['-h'], { cwd: dir, env: { PYTHONPATH: dir } })
  assert.equal(done.code, 0, done.err)
  for (const word of ['changes', 'save', 'list', 'show', 'feedback', 'guide', '"refs"'])
    assert.ok(done.out.includes(word), word)
  for (const name of ['cli', 'core', 'guide', 'store'])
    assert.ok(!existsSync(join(CLI, '../..', name, '__pycache__')), name)
})

test('the compiled modules go to a private cache, and the CLI runs without one', () => {
  const dir = temp()
  const cache = join(dir, 'cache')
  const first = run(CLI, ['-h'], { env: { XDG_CACHE_HOME: cache } })
  assert.equal(first.code, 0, first.err)
  assert.equal(statSync(join(cache, 'flow-review')).mode & 0o777, 0o700)
  assert.ok(existsSync(join(cache, 'flow-review', 'python')))

  // A file where the cache would be: no folder can be made there.
  writeFileSync(join(dir, 'file'), '')
  const without = run(CLI, ['-h'], { env: { XDG_CACHE_HOME: join(dir, 'file') } })
  assert.equal(without.code, 0, without.err)
  assert.equal(without.out, first.out)
  for (const name of ['cli', 'core', 'guide', 'store'])
    assert.ok(!existsSync(join(CLI, '../..', name, '__pycache__')), name)
})

test("the tests' store and HOME are temporary, and the real store is not touched", () => {
  assert.notEqual(TEST_HOME, REAL_HOME)
  assert.equal(homedir(), TEST_HOME)
  assert.equal(process.env.FLOW_REVIEW_HOME, TEST_STORE)
  const real = join(REAL_HOME ?? '/nonexistent', '.local', 'share', 'flow-review')
  const stamp = () => (existsSync(real) ? statSync(real).mtimeMs : null)
  const before = stamp()
  save(TEST_STORE, small().dir, reviewOf([third]))
  // With no FLOW_REVIEW_HOME the store is under HOME, which is the test's.
  const review = JSON.stringify(reviewOf([third]))
  const env = { FLOW_REVIEW_HOME: '' }
  assert.equal(run(CLI, ['save', '-', '--repo', small().dir], { input: review, env }).code, 0)
  assert.deepEqual(readdirSync(join(TEST_HOME, '.local', 'share', 'flow-review')), ['reviews.db'])
  assert.equal(stamp(), before)
})
