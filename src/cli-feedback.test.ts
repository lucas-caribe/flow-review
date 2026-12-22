// `flow-review feedback`: the reviewer's comments and failed tests, from a feedback.json written in
// the format docs/store.md describes.
import { Repo, temp } from './testenv'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, reviewOf, save, show } from './testreview'

function reviewed() {
  const r = new Repo()
  r.write('a.py', 'one\ntwo\nthree\n').commit()
  r.write('a.py', 'one\nTWO\nthree\n')
  const store = temp()
  const id = save(
    store,
    r.dir,
    reviewOf([{ file: 'a.py', lines: [2, 2] }], {
      overview: { requirements: [{ id: 'AC1', title: 'It works', status: 'covered' }] },
      tests: [
        { id: 't1', title: 'Passes', expect: 'ok' },
        { id: 't2', title: 'Fails', covers: ['AC1'], steps: ['Do it'], expect: 'a result' },
      ],
    }),
  )
  const { folder, diff } = show(store, id)
  const write = (feedback: object) =>
    writeFileSync(join(folder, 'feedback.json'), JSON.stringify({ format: 1, ...feedback }))
  return { r, store, id, diff, write }
}

test('a review with no feedback says so', () => {
  const { store, id } = reviewed()
  const done = cli(store, ['feedback', id])
  assert.equal(done.code, 0)
  assert.equal(done.out, `review ${id} has no comments and no failed tests\n`)
})

test('comments and failed tests print as a prompt, in file order, with their code', () => {
  const { r, store, id, diff, write } = reviewed()
  const comment = { diff, file: 'a.py', side: 'new', lines: [2, 3] }
  write({
    overall: 'Good start.',
    comments: [
      {
        ...comment,
        id: 'c2',
        side: 'old',
        lines: [2, 2],
        code: [['-', 2, null, '```']],
        text: 'B',
      },
      {
        ...comment,
        id: 'c1',
        lines: [1, 2],
        code: [
          [' ', 1, 1, 'one'],
          ['-', 2, null, 'two'],
          ['+', null, 2, 'TWO'],
        ],
        context: 'Flow › Step',
        diff: '0000000000000000',
        text: 'Why upper case?',
      },
    ],
    tests: {
      t1: { result: 'pass', diff },
      t2: { result: 'fail', note: 'Nothing happened', diff },
      gone: { result: 'fail', title: 'An older check', note: '', diff: '0000000000000000' },
      cleared: { result: null, note: 'x', diff },
    },
  })
  const done = cli(store, ['feedback', id])
  assert.equal(done.code, 0, done.err)
  const out = done.out
  assert.match(out, /^Please work through my code review of the uncommitted changes in `/)
  assert.ok(out.includes('**Overall:** Good start.'))
  assert.ok(
    out.includes(
      '### 1. `a.py` L1-2 (with removed lines)\n_Flow: Flow › Step_\n_Written on an earlier diff: find the lines by their code._\n\n```python\n    1   one\n    2 - two\n    2 + TWO\n```\n\n**Comment:** Why upper case?\n',
    ),
    out,
  )
  assert.ok(out.includes('### 2. `a.py` old L2\n\n````python\n    2 - ```\n````\n'), out)
  assert.ok(
    out.includes(
      '**F1. Fails** (AC1)\n1. Do it\n- Expected: a result\n- What happened: Nothing happened\n',
    ),
    out,
  )
  assert.ok(out.includes('**F2. An older check**\n- This check is not in the review any more.\n'))
  assert.ok(!out.includes('F3'))

  const data = JSON.parse(cli(store, ['feedback', id, '--json']).out)
  assert.deepEqual(
    data.comments.map((c: any) => [c.id, c.current]),
    [
      ['c1', false],
      ['c2', true],
    ],
  )
  assert.deepEqual(
    data.failedTests.map((t: any) => [t.id, t.inReview, t.current]),
    [
      ['t2', true, true],
      ['gone', false, false],
    ],
  )
  const [listed] = JSON.parse(cli(store, ['list', '--json', '--repo', r.dir]).out)
  assert.deepEqual([listed.comments, listed.failedTests], [2, 2])
})

test('a comment on many lines arrives whole', () => {
  const { store, id, diff, write } = reviewed()
  const code = Array.from({ length: 400 }, (_, i) => ['+', null, i + 1, `x${i}`])
  write({
    comments: [{ id: 'c', diff, file: 'a.py', side: 'new', lines: [1, 400], code, text: 'T' }],
  })
  const { out } = cli(store, ['feedback', id])
  for (const [, , line, text] of code)
    assert.ok(out.includes(`${String(line).padStart(5)} + ${text}\n`), String(text))
  assert.ok(out.includes('\nBelow: 1 comment.\n'), out)
})

test('a malformed feedback.json is named, and an update still leaves it alone', () => {
  const { r, store, id, write } = reviewed()
  write({ comments: [{ id: 'c' }] })
  let done = cli(store, ['feedback', id])
  assert.equal(done.code, 1)
  assert.match(done.err, /feedback\.json: comment number 1 is malformed/)
  r.write('a.py', 'changed\n')
  save(store, r.dir, reviewOf([{ file: 'a.py', lines: [1, 1] }]), '--update', id)
  done = cli(store, ['feedback', id])
  assert.match(done.err, /comment number 1 is malformed/)
})
