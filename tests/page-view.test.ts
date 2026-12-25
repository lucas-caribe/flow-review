// What the standalone HTML page shows of a stored review, and that no text of it becomes markup. What the command
// writes into the page is tested in tests/command/test_export.py.
import { Repo, temp, test, WINDOWS } from './testenv'
import { assert } from 'orca/testing'
import { dataOf, exported, open, scriptOf } from './testpage'
import { cli, reviewOf, save, text } from './testreview'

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

test('a step shows its ranges, and unchanged code it points at is one of them', () => {
  const store = temp()
  const refs = [
    { file: 'a.txt', lines: [10, 14] },
    { file: 'b.txt', lines: [20, 21] },
  ]
  const id = save(store, long().dir, reviewOf(refs))
  assert.deepEqual(open(exported(store, id)).ranges('f/s'), [
    ['a.txt:9\u201314', false],
    ['b.txt:20\u201321', false],
  ])
})

test('changes far apart in the lines of a step are ranges of their own', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([{ file: 'a.txt', lines: [1, 60] }]))
  const page = open(exported(store, id))
  assert.deepEqual(
    page.ranges('f/s').map(([label]) => label),
    ['a.txt:6\u201318', 'a.txt:36\u201344'],
  )
})

test('changed lines in no flow are a flow of their own on the page', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([{ file: 'a.txt', lines: [10, 14] }]))
  const page = open(exported(store, id))
  assert.deepEqual(Object.keys(page.steps()), ['f/s', 'u:a.txt'])
  assert.deepEqual(page.ranges('u:a.txt').length, 1)
})

test('the prompt of a commit range names its ends', () => {
  const store = temp()
  const repo = new Repo().write('a.txt', 'one\n')
  const base = repo.commit()
  const head = repo.write('a.txt', 'two\n').commit()
  const review = reviewOf([{ file: 'a.txt', lines: [1, 1] }])
  const id = save(store, repo.dir, review, '--base', base, '--head', head)
  const prompt = open(exported(store, id)).submit()
  assert.ok(prompt.includes(`from \`${base}\` to \`${head}\``))
})

const NO_NAME = WINDOWS && 'Windows takes no file with such a name'
const HOSTILE = '</script><script>window.X=1</script><!-- <img src=x onerror=alert(1)>'

test(
  'text of the code, the review and the reviewer never ends the script or becomes markup',
  () => {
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
  },
  NO_NAME,
)

test('the script tag keeps out of Rocket Loader', () => {
  const store = temp()
  const id = save(store, long().dir, reviewOf([]))
  assert.match(exported(store, id), /<script data-cfasync="false">/)
})
