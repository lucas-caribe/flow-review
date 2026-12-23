// `flow-review export`: the standalone HTML page of a stored review, and what is in it.
import { Repo, run, temp, CLI } from './testenv'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { dataOf, exported, open, scriptOf } from './testpage'
import { cli, inStore, reviewOf, rowsOf, save, show } from './testreview'
import { text } from './testrefresh'

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`)

/** A file of 60 lines with its lines 10, 14 and 40 changed, and one of 40 with none. */
function long() {
  const repo = new Repo()
    .write('a.txt', text(...numbered(60)))
    .write('b.txt', text(...numbered(40)))
  repo.commit()
  const lines = numbered(60)
  for (const n of [10, 14, 40]) lines[n - 1] = `changed ${n}`
  return repo.write('a.txt', text(...lines))
}

test('the page holds the review, and the changed code with the lines around it', () => {
  const store = temp()
  const repo = long()
  const tests = [{ id: 't', title: 'Test', flow: 'f' }]
  const overview = {
    source: 'user',
    requirements: [{ id: 'R1', title: 'It works', status: 'covered' }],
  }
  const extra = { summary: 'Lines.', tests, overview }
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [10, 14] }], extra))
  const review = show(store, id)
  const data = dataOf(exported(store, id))
  assert.equal(data.id, id)
  assert.equal(data.diff, review.diff)
  assert.equal(data.title, 'A change')
  assert.equal(data.summary, 'Lines.')
  assert.equal(data.branch, 'main')
  assert.equal(data.prior, null)
  assert.deepEqual(data.overview, review.overview)
  assert.deepEqual(data.tests, review.tests)
  assert.equal(data.flows[0].steps[0].label, 'Step')
  const [file, ...more] = data.files
  assert.deepEqual(more, [])
  assert.deepEqual([file.path, file.status, file.add, file.del], ['a.txt', 'M', 3, 3])
  // Two segments: lines 6 to 18, and 36 to 44, each row with its sign and numbered as it is stored.
  const rows = rowsOf(store, id, 'a.txt')
  assert.deepEqual(
    file.segs.map((s: { r: number; o: number; n: number; l: string[] }) => [
      s.r,
      s.o,
      s.n,
      s.l.length,
    ]),
    [
      [5, 6, 6, 15],
      [37, 36, 36, 10],
    ],
  )
  for (const s of file.segs)
    assert.deepEqual(
      s.l,
      rows.slice(s.r, s.r + s.l.length).map((r) => r[0] + r[3]),
    )
})

test('unchanged code is in the page when a step points at it', () => {
  const store = temp()
  const refs = [
    { file: 'a.txt', lines: [10, 14] },
    { file: 'b.txt', lines: [20, 21] },
  ]
  const id = save(store, long().dir, reviewOf(refs))
  const html = exported(store, id)
  const file = dataOf(html).files.find((f: { path: string }) => f.path === 'b.txt')
  assert.equal(file.segs.length, 1)
  assert.equal(file.segs[0].l[0], ' line 16')
  assert.equal(file.segs[0].l.at(-1), ' line 25')
  assert.deepEqual(open(html).ranges('f/s'), [
    ['a.txt:9\u201314', false],
    ['b.txt:20\u201321', false],
  ])
})

test('changes far apart in the lines of a step are ranges of their own, on the page and in the store', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([{ file: 'a.txt', lines: [1, 60] }]))
  const page = open(exported(store, id))
  assert.deepEqual(
    page.ranges('f/s').map(([label]) => label),
    ['a.txt:6\u201318', 'a.txt:36\u201344'],
  )
  const listed = JSON.parse(cli(store, ['ranges', id]).out)
  assert.equal(JSON.stringify(listed).match(/"rows"/g)?.length, 2)
})

test('changed lines in no flow are a flow of their own on the page', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([{ file: 'a.txt', lines: [10, 14] }]))
  const page = open(exported(store, id))
  assert.deepEqual(Object.keys(page.steps()), ['f/s', 'u:a.txt'])
  assert.deepEqual(page.ranges('u:a.txt').length, 1)
})

test('added, deleted, renamed and binary files, and a commit range', () => {
  const store = temp()
  const repo = new Repo()
    .write('gone.txt', 'gone\n')
    .write('old.txt', text(...numbered(20)))
    .write('pic.bin', new Uint8Array([0, 1, 2]))
  const base = repo.commit()
  repo.git('rm', '-q', 'gone.txt')
  repo.git('mv', 'old.txt', 'new.txt')
  repo.write('new.txt', text(...numbered(20), 'more')).write('added.txt', 'added\n')
  repo.write('pic.bin', new Uint8Array([0, 9, 9]))
  const head = repo.commit()
  repo.write('added.txt', 'not in the range\n')
  const review = reviewOf([{ file: 'added.txt', lines: [1, 1] }])
  const id = save(store, repo.dir, review, '--base', base, '--head', head)
  const html = exported(store, id)
  const data = dataOf(html)
  assert.equal(data.base, base)
  assert.equal(data.head, head)
  assert.deepEqual(
    data.files.map((f: Record<string, unknown>) => [f.path, f.status, f.old, f.binary]),
    [
      ['added.txt', 'A', 'added.txt', false],
      ['gone.txt', 'D', 'gone.txt', false],
      ['new.txt', 'R', 'old.txt', false],
      ['pic.bin', 'M', 'pic.bin', true],
    ],
  )
  assert.deepEqual(data.files[0].segs[0].l, ['+added'])
  assert.ok(open(html).submit().includes(`from \`${base}\` to \`${head}\``))
})

const HOSTILE = '</script><script>window.X=1</script><!-- <img src=x onerror=alert(1)>'

test('text of the code, the review and the reviewer never ends the script or becomes markup', () => {
  const store = temp()
  const path = '<img src=x onerror=alert(2)>&\'"/__proto__'
  const repo = new Repo().write(path, 'old\n').write('constructor', 'old\n')
  repo.commit()
  repo.write(path, `${HOSTILE}\n`).write('constructor', 'new\n')
  const refs = [
    { file: path, lines: [1, 1] },
    { file: 'constructor', lines: [1, 1] },
  ]
  const steps = [{ id: 's', label: HOSTILE, note: HOSTILE, refs }]
  const review = {
    title: HOSTILE,
    summary: HOSTILE,
    flows: [{ id: 'f', name: HOSTILE, why: HOSTILE, emoji: '<i>x', steps }],
    tests: [{ id: 't', title: HOSTILE, steps: [HOSTILE], expect: HOSTILE, flow: 'f' }],
  }
  const id = save(store, repo.dir, review)
  const html = exported(store, id)
  assert.equal(html.match(/<\/script/gi)?.length, 1)
  assert.equal(html.match(/<script/gi)?.length, 1)
  assert.ok(!html.includes('<img src=x'))
  assert.ok(scriptOf(html).trim().length > 1000)
  assert.equal(dataOf(html).title, HOSTILE)
  const page = open(html)
  page.comment(path, 'window.X', HOSTILE)
  page.test('t', 'fail', HOSTILE)
  page.run('renderAllButCode(); renderCode(0); renderOverview(); renderTests(); renderReview()')
  const drawn = ['cards', 'svgw', 'ins', 'ov', 'tests', 'review', 'code', 'files', 'title'].map(
    page.html,
  )
  assert.ok(drawn.join('').includes('&lt;/script'))
  for (const part of drawn) assert.ok(!/<img|<script|<i>x/i.test(part), part.slice(0, 300))
  // The same after it went to the store and came back.
  const done = cli(store, ['paste', '-'], page.submit())
  assert.equal(done.code, 0, done.err)
  const next = exported(store, id)
  assert.equal(next.match(/<\/?script/gi)?.length, 2)
  assert.equal(open(next).answered()[0][1], HOSTILE)
})

test('the script tag keeps out of Rocket Loader', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([]))
  assert.match(exported(store, id), /<script data-cfasync="false">/)
})

test('the emoji of a flow is on the page, and one that is no short text is refused', () => {
  const store = temp()
  const repo = long()
  const review = reviewOf([])
  const having = (emoji: unknown) => ({ ...review, flows: [{ ...review.flows[0], emoji }] })
  const id = save(store, repo.dir, having('💳'))
  assert.equal(dataOf(exported(store, id)).flows[0].emoji, '💳')
  for (const bad of [5, 'far too long for an emoji']) {
    const done = cli(store, ['save', '-', '--repo', repo.dir], having(bad))
    assert.equal(done.code, 1)
    assert.ok(done.err.includes('emoji'), done.err)
  }
})

test('a page goes to a new file in the chat folder, and --out takes any other', () => {
  const store = temp()
  const chat = join(temp(), 'chat')
  const id = save(store, long().dir, reviewOf([]))
  const env = { FLOW_REVIEW_HOME: store, ORCA_CHAT_SCRATCH_DIR: chat }
  const done = run(CLI, ['export', id], { env })
  assert.equal(done.code, 0, done.err)
  const [name, ...more] = readdirSync(chat)
  assert.deepEqual(more, [])
  assert.ok(done.out.startsWith(`wrote ${join(chat, name)} (`), done.out)
  assert.match(name, /^flow-review-[\w-]+-main-[0-9a-f]+\.html$/)
  assert.ok(done.out.includes('changed lines in a flow: 0/6'))
  const out = join(temp(), 'new folder', 'x.html')
  assert.equal(cli(store, ['export', id, '--out', out]).code, 0)
  assert.ok(existsSync(out))
})

test('with no place given, a page goes to a new folder that only the user can open', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([]))
  const env = { FLOW_REVIEW_HOME: store, TMPDIR: temp() }
  const folders = [1, 2].map(() => {
    const done = run(CLI, ['export', id], { env })
    assert.equal(done.code, 0, done.err)
    const folder = dirname(/^wrote (.+) \(\d+ KB\)$/m.exec(done.out)![1])
    assert.equal(statSync(folder).mode & 0o777, 0o700)
    return folder
  })
  assert.deepEqual(folders.map(dirname), [env.TMPDIR, env.TMPDIR])
  assert.notEqual(folders[0], folders[1])
})

test('the class diagram, which runs git, is worked out while others can write', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([]))
  const out = join(temp(), 'x.html')
  const seen = inStore(
    store,
    `
from frontends.html import page
build = page.classes.build
def watched(*args):
    print(storage.connect().in_transaction)
    return build(*args)
page.classes.build = watched
page.write(${JSON.stringify(id)}, ${JSON.stringify(out)}, "flow-review")
`,
  )
  assert.equal(seen.trim(), 'False')
  assert.ok(existsSync(out))
})

test('a review that is not there is refused, and nothing is written', () => {
  const out = join(temp(), 'x.html')
  const done = cli(temp(), ['export', 'nope', '--out', out])
  assert.notEqual(done.code, 0)
  assert.ok(!existsSync(out))
})

test('code that changed since the review was written is named, and its reference is left out', () => {
  const store = temp()
  const repo = long()
  const id = save(store, repo.dir, reviewOf([{ file: 'a.txt', lines: [10, 10] }]))
  repo.write('a.txt', text('all', 'new'))
  assert.equal(cli(store, ['refresh', id]).code, 0)
  const out = join(temp(), 'x.html')
  const done = cli(store, ['export', id, '--out', out])
  assert.ok(done.out.includes('left out, references to code that changed since'), done.out)
  assert.ok(done.out.includes('f/s'))
})
