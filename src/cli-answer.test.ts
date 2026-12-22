// `flow-review answer`: one change at a time to what the reviewer added, checked against the review.
import { Repo, CLI, temp } from './testenv'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, json, reviewOf, save, show } from './testreview'

const spec = () =>
  reviewOf([{ file: 'a.py', lines: [2, 3] }], {
    tests: [
      { id: 't1', title: 'First' },
      { id: 't2', title: 'Second' },
    ],
  })

function reviewed() {
  const r = new Repo().write('a.py', 'one\ntwo\nthree\nfour\n')
  r.commit()
  r.write('a.py', 'one\nTWO\nthree\nfour\nfive\n')
  const store = temp()
  const id = save(store, r.dir, spec())
  const { diff, folder } = show(store, id)
  const feedback = () => json(join(folder, 'feedback.json'))
  const answer = (change: object) => cli(store, ['answer', id], change)
  const ok = (change: object) => {
    const done = answer(change)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  const refused = (change: unknown, said: RegExp) => {
    const before = feedback()
    const done = cli(store, ['answer', id], change)
    assert.equal(done.code, 1, done.out)
    assert.match(done.err, said)
    assert.deepEqual(feedback(), before)
  }
  return { r, store, id, diff, folder, feedback, answer, ok, refused }
}

// The diff of a.py: one, -two, +TWO, three, four, +five.
const comment = (diff: string, id: string, rows: [number, number], text = 'Why?') => ({
  do: 'comment-add',
  id,
  diff,
  file: 'a.py',
  rows,
  text,
})

test('a comment stores the rows it is on, with their side and lines', () => {
  const { diff, ok, feedback } = reviewed()
  ok({ ...comment(diff, 'mixed', [0, 3]), flow: 'f', step: 's' })
  ok(comment(diff, 'added', [5, 5]))
  ok(comment(diff, 'deleted', [1, 1], 'Keep\n\nthe lines.\n'))
  const [mixed, added, deleted] = feedback().comments
  assert.deepEqual(mixed.code, [
    [' ', 1, 1, 'one'],
    ['-', 2, null, 'two'],
    ['+', null, 2, 'TWO'],
    [' ', 3, 3, 'three'],
  ])
  assert.deepEqual([mixed.side, mixed.lines, mixed.context], ['new', [1, 3], 'Flow › Step'])
  assert.deepEqual([added.side, added.lines, added.context], ['new', [5, 5], undefined])
  assert.deepEqual([deleted.side, deleted.lines], ['old', [2, 2]])
  assert.equal(deleted.text, 'Keep\n\nthe lines.')
  assert.equal(deleted.diff, diff)
  assert.equal(deleted.created, deleted.updated)
})

test('a comment sent twice is one comment, which takes the last text', () => {
  const { diff, ok, feedback } = reviewed()
  ok(comment(diff, 'c', [0, 0]))
  assert.equal(ok(comment(diff, 'c', [0, 0])), 'nothing to change\n')
  ok(comment(diff, 'c', [0, 0], 'Why, again?'))
  assert.deepEqual(
    feedback().comments.map((c: any) => c.text),
    ['Why, again?'],
  )
})

test('comments are edited and removed, and a gone one says so', () => {
  const { diff, ok, refused, feedback } = reviewed()
  ok(comment(diff, 'a', [0, 0]))
  ok(comment(diff, 'b', [1, 1]))
  ok({ do: 'comment-edit', id: 'a', text: 'Edited' })
  ok({ do: 'comment-remove', id: 'b' })
  assert.deepEqual(
    feedback().comments.map((c: any) => [c.id, c.text]),
    [['a', 'Edited']],
  )
  refused({ do: 'comment-edit', id: 'b', text: 'x' }, /not in the review any more/)
  refused({ do: 'comment-remove', id: 'b' }, /not in the review any more/)
})

test('the overall note is set, and a blank one removes it', () => {
  const { ok, feedback } = reviewed()
  ok({ do: 'overall', text: 'Good.\n' })
  assert.equal(feedback().overall, 'Good.\n')
  ok({ do: 'overall', text: '  \n' })
  assert.equal(feedback().overall, '')
})

test('a test takes a result and a note, each on its own, and can be removed', () => {
  const { diff, ok, feedback } = reviewed()
  const entry = () => feedback().tests.t1
  ok({ do: 'test', test: 't1', diff, result: 'fail' })
  ok({ do: 'test', test: 't1', note: 'Nothing happened' })
  assert.deepEqual(
    [entry().result, entry().note, entry().title, entry().diff],
    ['fail', 'Nothing happened', 'First', diff],
  )
  ok({ do: 'test', test: 't1', diff, result: null })
  assert.deepEqual([entry().result, entry().note], [null, 'Nothing happened'])
  ok({ do: 'test', test: 't1', diff, result: 'pass' })
  assert.deepEqual([entry().result, entry().note], ['pass', 'Nothing happened'])
  ok({ do: 'test', test: 't2', diff, result: 'pass' })
  ok({ do: 'test', test: 't2', diff, result: null })
  assert.equal(feedback().tests.t2, undefined)
  ok({ do: 'test-remove', test: 't1' })
  assert.deepEqual(feedback().tests, {})
})

test('a result of a test the review dropped keeps its note, and can be removed', () => {
  const { r, store, id, diff, ok, refused, feedback } = reviewed()
  ok({ do: 'test', test: 't2', diff, result: 'fail', note: 'Broke' })
  save(store, r.dir, reviewOf([{ file: 'a.py', lines: [2, 2] }]), '--update', id)
  refused({ do: 'test', test: 't2', diff, result: 'pass' }, /no test "t2"/)
  ok({ do: 'test', test: 't2', note: 'Still broke' })
  assert.deepEqual([feedback().tests.t2.note, feedback().tests.t2.title], ['Still broke', 'Second'])
  ok({ do: 'test-remove', test: 't2' })
  assert.deepEqual(feedback().tests, {})
})

test('a step is marked and unmarked', () => {
  const { diff, ok, feedback } = reviewed()
  ok({ do: 'mark', flow: 'f', step: 's', diff })
  assert.equal(feedback().reviewed.f.s.diff, diff)
  ok({ do: 'unmark', flow: 'f', step: 's' })
  assert.deepEqual(feedback().reviewed, {})
})

test('what the review does not have is refused, and nothing changes', () => {
  const { diff, refused } = reviewed()
  const c = comment(diff, 'c', [0, 0])
  refused({ do: 'mark', flow: 'x', step: 's', diff }, /no flow "x"/)
  refused({ do: 'mark', flow: 'f', step: 'x', diff }, /no step "x"/)
  refused({ do: 'mark', flow: 'f', step: 's', diff: '0'.repeat(16) }, /no such diff/)
  refused({ do: 'test', test: 'x', diff, result: 'pass' }, /no test "x"/)
  refused({ do: 'test', test: 't1', diff, result: 'maybe' }, /"result" must be/)
  refused({ do: 'test', test: 't1', diff: '..', result: 'pass' }, /no such diff/)
  refused({ ...c, diff: '0'.repeat(16) }, /no such diff/)
  refused({ ...c, file: 'b.py' }, /no file b\.py/)
  refused({ ...c, rows: [2, 1] }, /"rows" must be/)
  refused({ ...c, rows: [0, 6] }, /"rows" must be/)
  refused({ ...c, rows: [0, true] }, /"rows" must be/)
  refused({ ...c, id: '../c' }, /"id" must be an id/)
  refused({ ...c, text: ' \n ' }, /needs a text/)
  refused({ ...c, text: 'x'.repeat(100_001) }, /longer than/)
  refused({ ...c, text: '\ud800' }, /"text" must be text/)
  refused({ ...c, flow: 'f' }, /"step" must be an id/)
  refused({ ...c, more: 1 }, /unknown field "more"/)
  refused({ do: 'clear' }, /"do" is one of/)
  refused('[]', /"do" is one of/)
})

test('an update keeps everything the reviewer added', () => {
  const { r, store, id, diff, ok, feedback } = reviewed()
  ok(comment(diff, 'c', [0, 0]))
  ok({ do: 'overall', text: 'Note' })
  ok({ do: 'test', test: 't1', diff, result: 'pass' })
  ok({ do: 'mark', flow: 'f', step: 's', diff })
  const before = feedback()
  r.write('a.py', 'one\nother\nthree\n')
  save(store, r.dir, spec(), '--update', id)
  // The comment's line is still there; the step's code, which changed, keeps its mark as it was made.
  before.comments[0].diff = show(store, id).diff
  assert.deepEqual(feedback(), before)
  // The diff the entries name stays, so a change on it still works.
  ok(comment(diff, 'late', [0, 0]))
})

test('changes made at once all stay', async () => {
  const { store, id, diff, feedback } = reviewed()
  const send = (change: object) =>
    new Promise<number | null>((done) => {
      const child = spawn(CLI, ['answer', id], {
        env: { ...process.env, FLOW_REVIEW_HOME: store },
        stdio: ['pipe', 'ignore', 'inherit'],
      })
      child.on('close', done)
      child.stdin.end(JSON.stringify(change))
    })
  const codes = await Promise.all([
    ...Array.from({ length: 8 }, (_, i) => send(comment(diff, `c${i}`, [0, 0]))),
    send({ do: 'overall', text: 'Note' }),
    send({ do: 'test', test: 't1', diff, result: 'pass' }),
    send({ do: 'mark', flow: 'f', step: 's', diff }),
  ])
  assert.deepEqual(
    codes,
    codes.map(() => 0),
  )
  const got = feedback()
  assert.equal(got.comments.length, 8)
  assert.equal(got.overall, 'Note')
  assert.equal(got.tests.t1.result, 'pass')
  assert.equal(got.reviewed.f.s.diff, diff)
})
