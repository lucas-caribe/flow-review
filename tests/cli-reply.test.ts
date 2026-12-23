// `flow-review reply`: what an agent answers to the comments and failed tests, and which one each reply
// reaches.
import { CLI, Repo, temp } from './testenv'
import { spawn } from 'node:child_process'
import { assert, test } from 'orca/testing'
import { cli, reviewOf, rewrite, save, show } from './testreview'

const A = 's-aaaaaaaa'
const B = 's-bbbbbbbb'

function setup() {
  const repo = new Repo()
  repo.write('a.py', 'alpha one\nbeta two\ngamma three\ndelta four\n').commit()
  repo.write('a.py', 'alpha one\nBETA TWO two\ngamma three\nDELTA FOUR four\n')
  const store = temp()
  const spec = reviewOf(
    [
      { file: 'a.py', lines: [2, 2] },
      { file: 'a.py', lines: [4, 4] },
    ],
    {
      tests: [
        { id: 't1', title: 'One' },
        { id: 't2', title: 'Two' },
      ],
    },
  )
  const id = save(store, repo.dir, spec)
  const { diff } = show(store, id)
  const ok = (args: string[], input?: unknown): string => {
    const done = cli(store, args, input)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  const answer = (change: object) => ok(['answer', id], change)
  const feedback = () => show(store, id).feedback
  return {
    ...{ repo, store, spec, id, diff, ok, answer, feedback },
    comment: (name: string, row: number, text = name) =>
      answer({ do: 'comment-add', id: name, diff, file: 'a.py', rows: [row, row], text }),
    fail: (name: string, note = 'Broke') =>
      answer({ do: 'test', test: name, diff, result: 'fail', note }),
    send: (send: string, scope: 'new' | 'all' = 'new') => {
      const { key } = JSON.parse(ok(['send', id, '--preview']))[scope]
      const to = { kind: 'chat', chat: 'one' }
      assert.equal(ok(['send', id], { do: 'start', send, scope, key, to }), 'saved\n')
      ok(['send', id], { do: 'finish', send, outcome: 'delivered' })
    },
    reply: (replies: object[], send?: string) =>
      ok(['reply', id, '-', ...(send ? ['--send', send] : [])], replies),
    refused: (replies: unknown, said: RegExp, send?: string) => {
      const before = feedback()
      const args = ['reply', id, '-', ...(send ? ['--send', send] : [])]
      const done = cli(store, args, replies)
      assert.equal(done.code, 1, done.out)
      assert.match(done.err, said)
      assert.deepEqual(feedback(), before)
    },
    /** The texts of the replies to each comment and test, as `feedback --json` gives them. */
    got: (): Record<string, string[]> => {
      const { comments, failedTests } = JSON.parse(ok(['feedback', id, '--json']))
      return Object.fromEntries(
        [...comments, ...failedTests].map((e) => [e.id, e.replies.map((r: any) => r.text)]),
      )
    },
  }
}
const fixed = (n: number | string, text: string) => ({ n, status: 'fixed', text })

test('replies are saved, read, changed and removed', () => {
  const s = setup()
  s.comment('c2', 4)
  s.comment('c1', 1)
  s.fail('t2')
  s.send(A)
  assert.equal(
    s.reply([fixed(1, 'Done'), fixed('F1', 'Fixed it')], A),
    'saved\nno reply yet to: 2\n',
  )
  // Numbers go by the text, which has the comments in file order.
  assert.deepEqual(s.got(), { c1: ['Done'], c2: [], t2: ['Fixed it'] })
  const [first] = s.feedback().replies
  const { at, ...rest } = first
  const of = s.feedback().comments.find((c: any) => c.id === 'c1').updated
  assert.deepEqual(rest, { comment: 'c1', of, status: 'fixed', text: 'Done', send: A })
  assert.ok(at)
  assert.match(s.reply([fixed(1, 'Done')], A), /^nothing to change\n/)
  s.reply([{ n: '1', status: 'question', text: 'Which one?' }], A)
  assert.deepEqual(s.got().c1, ['Which one?'])
  assert.equal(s.reply([{ n: 1, remove: true }, fixed(2, 'Too')], A), 'saved\nno reply yet to: 1\n')
  assert.deepEqual(s.got(), { c1: [], c2: ['Too'], t2: ['Fixed it'] })
  assert.match(s.reply([{ n: 1, remove: true }], A), /^nothing to change\n/)
})

test('a number belongs to its send: replies to an older one still reach their comment', () => {
  const s = setup()
  s.comment('c1', 1)
  s.comment('c2', 4)
  s.fail('t1')
  s.send(A)
  s.comment('c3', 5)
  s.fail('t2')
  s.send(B)
  // In both sends 1 and F1 are there, and stand for others.
  s.reply([fixed(1, 'to c3'), fixed('F1', 'to t2')], B)
  s.reply([fixed(1, 'to c1'), fixed(2, 'to c2'), fixed('F1', 'to t1')], A)
  assert.deepEqual(s.got(), {
    ...{ c1: ['to c1'], c2: ['to c2'], c3: ['to c3'], t1: ['to t1'], t2: ['to t2'] },
  })
})

test('a reply reaches its comment after that was edited, and after another was removed', () => {
  const s = setup()
  s.comment('c1', 1)
  s.comment('c2', 4)
  s.send(A)
  s.answer({ do: 'comment-remove', id: 'c1' })
  s.answer({ do: 'comment-edit', id: 'c2', text: 'Edited' })
  s.refused([fixed(1, 'x')], /reply number 1 \(to 1\): the review has no comment "c1"/, A)
  // Nothing waits for the comment that is gone.
  assert.equal(s.reply([fixed(2, 'to the first text')], A), 'saved\n')
  const { comments, replies } = s.feedback()
  assert.notEqual(replies[0].of, comments[0].updated)
  // The edited text goes as number 1, and has a reply of its own.
  s.send(B)
  s.reply([fixed(1, 'to the edited one')], B)
  assert.deepEqual(s.got(), { c2: ['to the first text', 'to the edited one'] })
  s.answer({ do: 'comment-remove', id: 'c2' })
  assert.equal(s.feedback().replies, undefined)
})

test('replies stay with a comment through a refresh and an update', () => {
  const s = setup()
  s.comment('c1', 2)
  s.comment('gone', 5)
  s.send(A)
  s.reply([fixed(1, 'one'), fixed(2, 'two')], A)
  const { replies } = s.feedback()
  s.repo.write('a.py', 'top\nalpha one\nBETA TWO two\ngamma three\nother\n')
  s.ok(['refresh', s.id])
  assert.deepEqual(s.got(), { c1: ['one'], gone: ['two'] })
  s.repo.write('a.py', 'top\ntop\nalpha one\nBETA TWO two\ngamma three\nother\n')
  save(s.store, s.repo.dir, reviewOf([{ file: 'a.py', lines: [4, 4] }]), '--update', s.id)
  const { comments, ...now } = s.feedback()
  assert.deepEqual(now.replies, replies)
  assert.deepEqual(comments[0].lines, [4, 4])
})

test('without a send, a comment or a failed test is named by its id', () => {
  const s = setup()
  s.comment('c1', 1)
  s.fail('t1')
  s.reply([
    { comment: 'c1', status: 'replied', text: 'As it should be' },
    { test: 't1', status: 'fixed', text: 'Works' },
  ])
  assert.deepEqual(s.got(), { c1: ['As it should be'], t1: ['Works'] })
  assert.equal(s.feedback().replies[0].send, undefined)
  // A click that clears the result and sets it again keeps the reply.
  s.answer({ do: 'test', test: 't1', diff: s.diff, result: null, note: '' })
  assert.deepEqual(s.feedback().tests, {})
  s.fail('t1')
  assert.deepEqual(s.got().t1, ['Works'])
  s.reply([{ test: 't1', remove: true }])
  assert.deepEqual(s.got().t1, [])
})

test('a reply that names nothing is refused with the reason, and none of the list is saved', () => {
  const s = setup()
  s.comment('c1', 1)
  s.fail('t1')
  s.send(A)
  const good = fixed(1, 'x')
  const by = (key: object) => [{ ...key, status: 'fixed', text: 'x' }]
  s.refused(
    [good, fixed(2, 'x')],
    /reply number 2 \(to 2\): s-aaaaaaaa has no such number \(it has 1, F1\)/,
    A,
  )
  s.refused([fixed('F2', 'x')], /no such number/, A)
  s.refused([good], /a number means nothing without the send it is from/)
  s.refused([good], /has no send s-bbbbbbbb/, B)
  s.refused([good], /must be a send id/, 'x')
  s.refused(by({ comment: 'c9' }), /no comment "c9"/)
  s.refused(by({ test: 't9' }), /no test "t9"/)
  s.refused(by({ test: 't2' }), /the test "t2" has not failed/)
  s.refused(by({ test: 't2' }), /s-aaaaaaaa does not hold the test "t2"/, A)
  s.refused(by({}), /name what it answers with one of: n, comment, test/)
  s.refused(by({ n: 1, comment: 'c1' }), /name what it answers/, A)
  s.refused(
    [good, { comment: 'c1', status: 'fixed', text: 'y' }],
    /second one to the comment c1/,
    A,
  )
  s.refused([{ ...good, status: 'done' }], /"status" must be one of/, A)
  s.refused([{ ...good, text: ' ' }], /needs a "text"/, A)
  s.refused([{ ...good, text: 'a\nb' }], /must be one line/, A)
  s.refused([{ ...good, remove: true }], /"remove" is true, and goes without/, A)
  s.refused([{ ...good, more: 1 }], /unknown field "more"/, A)
  s.refused([1], /must be an object/, A)
  s.refused([], /a list that holds at least one/, A)
  rewrite(s.store, 'feedback', s.id, { format: 1, replies: [{ text: 'x' }] })
  assert.match(cli(s.store, ['feedback', s.id]).err, /reply number 1 is malformed/)
})

test('an agent that replies and a page that marks, at once, lose nothing', async () => {
  const s = setup()
  for (let i = 0; i < 4; i++) s.comment(`c${i}`, 1)
  s.send(A)
  const { ranges } = JSON.parse(s.ok(['ranges', s.id])).flows[0].steps[0]
  assert.equal(ranges.length, 2)
  const run = (args: string[], input: object) =>
    new Promise<number | null>((done) => {
      const child = spawn(CLI, args, {
        env: { ...process.env, FLOW_REVIEW_HOME: s.store },
        stdio: ['pipe', 'ignore', 'inherit'],
      })
      child.on('close', done)
      child.stdin.end(JSON.stringify(input))
    })
  const codes = await Promise.all([
    ...[1, 2, 3, 4].map((n) => run(['reply', s.id, '-', '--send', A], [fixed(n, `r${n}`)])),
    ...ranges.map(({ file, rows }: { file: string; rows: number[] }) =>
      run(['answer', s.id], { do: 'range-mark', diff: s.diff, file, rows }),
    ),
    run(['answer', s.id], {
      do: 'comment-add',
      id: 'late',
      diff: s.diff,
      file: 'a.py',
      rows: [0, 0],
      text: 'x',
    }),
    run(['answer', s.id], { do: 'test', test: 't1', diff: s.diff, result: 'pass' }),
  ])
  assert.deepEqual(
    codes,
    codes.map(() => 0),
  )
  const now = s.feedback()
  assert.deepEqual(now.replies.map((r: any) => r.text).sort(), ['r1', 'r2', 'r3', 'r4'])
  assert.equal(now.ranges.length, 2)
  // Whichever mark came second found the first, and marked the step.
  assert.equal(now.reviewed.f.s.diff, s.diff)
  assert.equal(now.comments.length, 5)
  assert.equal(now.tests.t1.result, 'pass')
})
