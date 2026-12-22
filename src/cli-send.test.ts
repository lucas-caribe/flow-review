// `flow-review send` and `feedback --send`: what a send holds, what it is kept as, and what counts as
// sent. And the session `save` records, by which the chat that wrote a review is found.
import { CLI, Repo, run, temp } from './testenv'
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, json, reviewOf, save, show } from './testreview'

type View = { key: string; text: string; comments: number; tests: number; note: boolean }
type Preview = { new: View; all: View }

function setup() {
  const repo = new Repo()
  repo.write('a.py', 'alpha one\nbeta two\ngamma three\ndelta four\n').commit()
  repo.write('a.py', 'alpha one\nBETA TWO two\ngamma three\nDELTA FOUR four\n')
  const store = temp()
  const id = save(
    store,
    repo.dir,
    reviewOf([{ file: 'a.py', lines: [2, 2] }], {
      tests: [
        { id: 't1', title: 'Fails', steps: ['Do it'], expect: 'a result' },
        { id: 't2', title: 'Passes' },
      ],
    }),
  )
  const { folder, diff } = show(store, id)
  const ok = (args: string[], input?: unknown): string => {
    const done = cli(store, args, input)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  const answer = (change: object) => ok(['answer', id], change)
  return {
    repo,
    store,
    id,
    folder,
    ok,
    answer,
    comment: (name: string, rows: [number, number], text: string) =>
      answer({ do: 'comment-add', id: name, diff, file: 'a.py', rows, text }),
    fail: (note: string) => answer({ do: 'test', test: 't1', diff, result: 'fail', note }),
    preview: (): Preview => JSON.parse(ok(['send', id, '--preview'])),
    start: (send: string, scope: 'new' | 'all', key: string) =>
      ok(['send', id], { do: 'start', send, scope, key, to: { kind: 'chat', chat: 'one' } }),
    finish: (send: string, outcome: string, to?: object) =>
      ok(['send', id], { do: 'finish', send, outcome, ...(to ? { to } : {}) }),
    sends: () => json(join(folder, 'feedback.json')).sends,
  }
}

const A = 's-aaaaaaaa'
const B = 's-bbbbbbbb'

test('a send prints what its preview held, after edits, removals, additions and a refresh', () => {
  const s = setup()
  s.comment('c1', [1, 2], 'Why upper case?')
  s.comment('c2', [4, 5], 'And here?')
  s.fail('Nothing happened')
  s.answer({ do: 'overall', text: 'Good start.' })
  const seen = s.preview()
  assert.deepEqual([seen.all.comments, seen.all.tests, seen.all.note], [2, 1, true])
  assert.deepEqual(seen.new, seen.all)
  assert.equal(seen.all.text, s.ok(['feedback', s.id]))
  assert.equal(s.start(A, 'new', seen.new.key), 'saved\n')
  s.finish(A, 'delivered')

  s.answer({ do: 'comment-edit', id: 'c1', text: 'Edited' })
  s.answer({ do: 'comment-remove', id: 'c2' })
  s.answer({ do: 'test-remove', test: 't1' })
  s.repo.write('a.py', 'zero new line\nalpha one\nBETA TWO two\ngamma three\nother\n')
  s.ok(['refresh', s.id])
  const now = s.preview()
  assert.notEqual(now.all.text, seen.all.text)
  assert.equal(s.ok(['feedback', s.id, '--send', A]), seen.all.text)
})

test('new holds what no send that went has as it is now, and all holds everything', () => {
  const s = setup()
  s.comment('c1', [1, 2], 'First')
  s.comment('c2', [4, 5], 'Second')
  s.fail('It broke')
  s.answer({ do: 'overall', text: 'Note' })
  s.start(A, 'all', s.preview().all.key)
  s.finish(A, 'pending')
  assert.deepEqual(s.preview().new, { key: '', text: '', comments: 0, tests: 0, note: false })

  s.answer({ do: 'comment-edit', id: 'c2', text: 'Second, again' })
  s.comment('c3', [1, 1], 'Third')
  let got = s.preview()
  assert.deepEqual([got.new.comments, got.new.tests, got.new.note], [2, 0, false])
  assert.ok(got.new.text.includes('Second, again') && got.new.text.includes('Third'))
  assert.ok(!got.new.text.includes('First'))
  assert.deepEqual([got.all.comments, got.all.tests, got.all.note], [3, 1, true])

  // Moving a comment is no edit of it.
  s.start(B, 'new', got.new.key)
  s.finish(B, 'delivered')
  s.repo.write('a.py', 'zero new line\nalpha one\nBETA TWO two\ngamma three\nDELTA FOUR four\n')
  s.ok(['refresh', s.id])
  assert.equal(s.preview().new.comments, 0)

  s.fail('It broke again')
  s.answer({ do: 'overall', text: 'Another note' })
  got = s.preview()
  assert.deepEqual([got.new.comments, got.new.tests, got.new.note], [0, 1, true])
})

test('a send that failed leaves nothing, and one of unknown outcome marks nothing as sent', () => {
  const s = setup()
  s.comment('c1', [1, 2], 'First')
  const { key } = s.preview().new
  s.start(A, 'new', key)
  assert.equal(s.sends()[0].outcome, 'sending')
  assert.equal(s.preview().new.comments, 1)
  s.finish(A, 'failed')
  assert.deepEqual(s.sends(), [])
  assert.deepEqual(readdirSync(join(s.folder, 'sends')), [])
  assert.equal(cli(s.store, ['feedback', s.id, '--send', A]).code, 1)

  for (const outcome of ['unknown', 'unconfirmed']) {
    const send = outcome === 'unknown' ? A : B
    s.start(send, 'new', key)
    s.finish(send, outcome, { kind: 'terminal', terminal: 't', started: true })
    assert.equal(s.preview().new.comments, 1, outcome)
  }
  assert.deepEqual(s.sends()[0].to, { kind: 'terminal', terminal: 't', started: true })
  assert.equal(statSync(join(s.folder, 'sends', `${A}.md`)).mode & 0o777, 0o600)
  // The agent may have it: its text stays readable.
  assert.ok(s.ok(['feedback', s.id, '--send', A]).includes('First'))
})

test('a send of another preview stores nothing', () => {
  const s = setup()
  assert.equal(s.start(A, 'all', ''), 'changed\n')
  s.comment('c1', [1, 2], 'First')
  const { key } = s.preview().new
  s.answer({ do: 'comment-edit', id: 'c1', text: 'Edited' })
  assert.equal(s.start(A, 'new', key), 'changed\n')
  assert.deepEqual(s.sends(), [])
  assert.ok(!existsSync(join(s.folder, 'sends')))
})

test('malformed steps and sends are refused, and name what is wrong', () => {
  const s = setup()
  s.comment('c1', [1, 2], 'First')
  const { key } = s.preview().new
  const to = { kind: 'chat', chat: 'x' }
  const start = { do: 'start', send: A, scope: 'new', key, to }
  const cases: [unknown, RegExp][] = [
    [{ do: 'go' }, /"do" is one of: start, finish/],
    [{ ...start, send: '../x' }, /"send" must be a send id/],
    [{ ...start, scope: 'some' }, /"scope" must be/],
    [{ ...start, to: { kind: 'mail' } }, /"kind" is "chat" or "terminal"/],
    [{ ...start, to: { ...to, other: 'x' } }, /"other" in "to"/],
    [{ ...start, extra: 1 }, /unknown field "extra"/],
    [{ do: 'finish', send: A, outcome: 'lost' }, /"outcome" must be one of/],
    [{ do: 'finish', send: A, outcome: 'delivered' }, /has no send s-aaaaaaaa/],
  ]
  for (const [step, why] of cases) {
    const done = cli(s.store, ['send', s.id], step)
    assert.equal(done.code, 1)
    assert.match(done.err, why)
  }
  s.start(A, 'new', key)
  assert.match(cli(s.store, ['send', s.id], start).err, /was sent already/)
  assert.match(cli(s.store, ['feedback', s.id, '--send', '../../x']).err, /must be a send id/)
  writeFileSync(join(s.folder, 'feedback.json'), '{"format":1,"sends":[{}]}')
  assert.match(cli(s.store, ['feedback', s.id]).err, /send number 1 is malformed/)
})

test('save records the Orca session it runs in, and an update outside one keeps it', () => {
  const s = setup()
  const source = JSON.parse(s.ok(['show', s.id, '--source']))
  assert.equal(show(s.store, s.id).session, undefined)
  const update = (env: Record<string, string>) => {
    const done = run(CLI, ['save', '-', '--update', s.id], {
      cwd: s.repo.dir,
      input: JSON.stringify(source),
      env: { FLOW_REVIEW_HOME: s.store, ...env },
    })
    assert.equal(done.code, 0, done.err)
    return show(s.store, s.id).session
  }
  const chat = { kind: 'chat', chat: 'session-1' }
  assert.deepEqual(update({ ORCA_AGENT_SESSION_ID: 'session-1' }), chat)
  assert.deepEqual(update({}), chat)
  s.repo.write('a.py', 'alpha one\nBETA TWO two\nother\n')
  s.ok(['refresh', s.id])
  assert.deepEqual(show(s.store, s.id).session, chat)
  assert.ok(!('session' in JSON.parse(s.ok(['show', s.id, '--source']))))
  assert.deepEqual(
    update({
      ORCA_TERMINAL_HANDLE: 'term-1',
      ORCA_PANE_KEY: 'pane',
      ORCA_WORKSPACE_ID: 'w1',
      ORCA_AGENT_SESSION_ID: 'x',
    }),
    { kind: 'terminal', terminal: 'term-1', pane: 'pane', worktree: 'w1' },
  )
})
