// `flow-review archive` and `restore`, the archive in `list`, what an update and a refresh do to an
// archived review, and the worker's step that deletes one.
import { CLI, Repo, run, temp } from './testenv'
import { assert, test } from 'orca/testing'
import { cli, contents, reviewOf, save, show } from './testreview'

const small = reviewOf([{ file: 'a.txt', lines: [1, 1] }], { tests: [{ id: 't1', title: 'T' }] })

/** Two reviews of one repository; the first has a comment, a test result and a mark. */
function two() {
  const store = temp()
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  repo.write('a.txt', 'two\n')
  const id = save(store, repo.dir, small)
  const other = save(store, repo.dir, { ...small, title: 'Other' })
  const { diff } = show(store, id)
  const ok = (args: string[], input?: unknown) => {
    const done = cli(store, args, input, repo.dir)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  ok(['answer', id], {
    do: 'comment-add',
    id: 'c1',
    diff,
    file: 'a.txt',
    rows: [0, 1],
    text: 'Why?',
  })
  ok(['answer', id], { do: 'test', test: 't1', diff, result: 'fail', note: 'No' })
  ok(['answer', id], { do: 'mark', flow: 'f', step: 's', diff })
  /** What the store holds of the review, and its marks. */
  const stored = () => contents(store, id)
  const marks = () => {
    const [row] = JSON.parse(ok(['list', '--json', '--archived'])).filter(
      (r: { id: string }) => r.id === id,
    )
    return { new: row.new, archived: row.archived ?? false }
  }
  const list = (...args: string[]) =>
    JSON.parse(ok(['list', '--json', ...args])).map((r: { id: string }) => r.id)
  return { store, repo, id, other, ok, stored, marks, list }
}
const DELETE = 'user-delete'

test('an archived review leaves the list, keeps every part, and comes back as it was', () => {
  const t = two()
  t.ok(['seen', t.id])
  const before = t.stored()
  assert.equal(t.ok(['archive', t.id]), `archived review ${t.id}\n`)
  assert.match(t.ok(['archive', t.id]), /archived already/)
  assert.deepEqual(t.marks(), { new: false, archived: true })
  assert.deepEqual({ ...t.stored(), reviews: [] }, { ...before, reviews: [] })
  assert.deepEqual(t.list(), [t.other])
  assert.deepEqual(t.list('--archived').sort(), [t.id, t.other].sort())
  const rows = JSON.parse(t.ok(['list', '--json', '--archived']))
  assert.deepEqual(
    rows.map((r: { id: string; archived?: boolean }) => [r.id === t.id, r.archived]).sort(),
    [
      [false, undefined],
      [true, true],
    ],
  )
  assert.match(t.ok(['list']), /\n1 archived, not listed \(--archived lists them too\)\n$/)
  assert.match(t.ok(['list', '--archived']), /1 failed test, archived\)/)
  assert.equal(t.ok(['restore', t.id]), `restored review ${t.id}\n`)
  assert.match(t.ok(['restore', t.id]), /is not archived/)
  assert.deepEqual(t.stored(), before)
  assert.equal(t.list().length, 2)
  assert.equal(cli(t.store, ['archive', '20200101-000000']).code, 1)
  assert.equal(cli(t.store, ['archive', '../x']).code, 1)
})

test('an update brings an archived review back as new, with its feedback; a refresh does not', () => {
  const t = two()
  t.ok(['seen', t.id])
  t.ok(['archive', t.id])
  t.repo.write('b.txt', 'new\n')
  assert.match(t.ok(['refresh', t.id]), /^refreshed review/)
  assert.deepEqual(t.marks(), { new: false, archived: true })
  const done = t.ok(['save', '-', '--update', t.id], { ...small, title: 'Again' })
  assert.match(done, /it was archived, and is back in the list/)
  assert.deepEqual(t.marks(), { new: true, archived: false })
  const { title, diff, feedback } = show(t.store, t.id)
  assert.equal(title, 'Again')
  assert.equal(feedback.comments[0].text, 'Why?')
  assert.equal(feedback.tests.t1.result, 'fail')
  assert.equal(feedback.reviewed.f.s.diff, diff)
  // An update of one that is not archived does not make it new.
  t.ok(['seen', t.id])
  assert.ok(!/archived/.test(t.ok(['save', '-', '--update', t.id], small)))
  assert.deepEqual(t.marks(), { new: false, archived: false })
})

test('deleting removes only that review, and leaves nothing of it in the store', () => {
  const t = two()
  const word = (n: number) => `SECRET${n}word`
  const secret = { ...small, title: word(1), summary: word(2).repeat(3000) }
  t.repo.write('b.txt', Array.from({ length: 4000 }, (_, i) => `${word(3)} ${i}\n`).join(''))
  t.repo.write('c.txt', `${word(3)}\n`)
  t.ok(['save', '-', '--update', t.id], secret)
  t.ok(['answer', t.id], { do: 'overall', text: word(4) })
  const { key } = JSON.parse(t.ok(['send', t.id, '--preview'])).all
  const to = { kind: 'chat', chat: 'c' }
  t.ok(['send', t.id], { do: 'start', send: 's-aaaaaaaa', scope: 'all', key, to })
  // Written over and removed again before the deletion.
  t.ok(['answer', t.id], { do: 'overall', text: word(5) })
  t.ok(['answer', t.id], { do: 'overall', text: '' })
  t.repo.write('b.txt', 'nothing\n').write('c.txt', 'nothing\n')
  t.ok(['refresh', t.id])
  const stored = () => JSON.stringify(contents(t.store))
  assert.ok(stored().includes('SECRET') && stored().includes(t.id))
  const kept = contents(t.store, t.other)
  assert.equal(t.ok([DELETE, t.id]), '')
  assert.ok(!stored().includes('SECRET') && !stored().includes(t.id))
  assert.deepEqual(contents(t.store, t.other), kept)
  assert.deepEqual(t.list(), [t.other])
  for (const args of [
    [DELETE, t.id],
    ['show', t.id],
    ['archive', t.id],
    ['feedback', t.id],
  ])
    assert.match(cli(t.store, args).err, /no review/)
  const late = cli(t.store, ['save', '-', '--update', t.id], small)
  assert.equal(late.code, 1)
  for (const name of ['..', '.', '', `${t.other}/`, `${t.other}\n`, '%', '--all'])
    assert.match(cli(t.store, [DELETE, name]).err, /no review/)
  assert.deepEqual(t.list(), [t.other])
})

test('no agent can delete, and nothing an agent reads names the step', () => {
  const t = two()
  for (const env of [{ ORCA_AGENT_SESSION_ID: 'a' }, { ORCA_TERMINAL_HANDLE: 't' }] as Record<
    string,
    string
  >[]) {
    const done = run(CLI, [DELETE, t.id], { env: { ...env, FLOW_REVIEW_HOME: t.store } })
    assert.equal(done.code, 1)
    assert.match(done.err, /only the user/)
  }
  assert.equal(show(t.store, t.id).id, t.id)
  const said = [
    ['-h'],
    ['archive', '-h'],
    ['guide'],
    ['delete', t.id],
    [DELETE],
    [DELETE, '-h', 'x'],
  ].map((args) => cli(t.store, args))
  for (const { out, err } of said) {
    // The error repeats what was typed, and lists the commands there are.
    const listed = err.replace(/invalid choice: '[^']*'/, '')
    assert.ok(!`${out}${listed}`.includes(DELETE))
  }
  assert.equal(said[3].code, 2)
  assert.equal(show(t.store, t.id).id, t.id)
})
