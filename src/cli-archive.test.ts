// `flow-review archive` and `restore`, the archive in `list`, what an update and a refresh do to an
// archived review, and the worker's step that deletes one.
import { CLI, Repo, run, temp } from './testenv'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, reviewOf, save, show, tree } from './testreview'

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
  const at = join(store, 'reviews', id)
  const list = (...args: string[]) =>
    JSON.parse(ok(['list', '--json', ...args])).map((r: { id: string }) => r.id)
  return { store, repo, id, other, ok, at, list }
}
const DELETE = 'user-delete'

test('an archived review leaves the list, keeps every file, and comes back as it was', () => {
  const t = two()
  t.ok(['seen', t.id])
  const before = tree(t.at)
  assert.equal(t.ok(['archive', t.id]), `archived review ${t.id}\n`)
  assert.match(t.ok(['archive', t.id]), /archived already/)
  assert.deepEqual(tree(t.at), { ...before, archived: '600 ' })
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
  assert.deepEqual(tree(t.at), before)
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
  assert.deepEqual(t.list(), [t.other])
  assert.ok(!existsSync(join(t.at, 'unseen')))
  const done = t.ok(['save', '-', '--update', t.id], { ...small, title: 'Again' })
  assert.match(done, /it was archived, and is back in the list/)
  assert.ok(!existsSync(join(t.at, 'archived')))
  assert.ok(existsSync(join(t.at, 'unseen')))
  const { title, diff, feedback } = show(t.store, t.id)
  assert.equal(title, 'Again')
  assert.equal(feedback.comments[0].text, 'Why?')
  assert.equal(feedback.tests.t1.result, 'fail')
  assert.equal(feedback.reviewed.f.s.diff, diff)
  // An update of one that is not archived does not make it new.
  t.ok(['seen', t.id])
  assert.ok(!/archived/.test(t.ok(['save', '-', '--update', t.id], small)))
  assert.ok(!existsSync(join(t.at, 'unseen')))
})

test('deleting removes only that review, and what an interrupted one left goes with the next', () => {
  const t = two()
  const outside = temp()
  writeFileSync(join(outside, 'keep'), 'keep')
  symlinkSync(outside, join(t.at, 'link'))
  symlinkSync(join(outside, 'keep'), join(t.at, 'sends'))
  const reviews = join(t.store, 'reviews')
  const kept = tree(join(reviews, t.other))
  const cut = join(reviews, `.new-${t.id}-abcdef`)
  mkdirSync(cut)
  writeFileSync(join(cut, 'review.json'), '{}')
  assert.deepEqual(t.list().sort(), [t.id, t.other].sort())
  assert.equal(t.ok([DELETE, t.id]), '')
  assert.deepEqual(readdirSync(reviews), [t.other])
  assert.deepEqual(tree(join(reviews, t.other)), kept)
  assert.equal(readFileSync(join(outside, 'keep'), 'utf8'), 'keep')
  for (const args of [
    [DELETE, t.id],
    ['show', t.id],
    ['archive', t.id],
    ['feedback', t.id],
  ])
    assert.match(cli(t.store, args).err, /no review/)
  const late = cli(t.store, ['save', '-', '--update', t.id], small)
  assert.equal(late.code, 1)
  assert.deepEqual(readdirSync(reviews), [t.other])
})

test('deleting refuses a symlink in place of a review or of the reviews, and a name that is no id', () => {
  const t = two()
  const reviews = join(t.store, 'reviews')
  const away = join(temp(), 'away')
  renameSync(t.at, away)
  symlinkSync(away, t.at)
  assert.match(cli(t.store, [DELETE, t.id]).err, /is a symlink; nothing was deleted/)
  assert.ok(lstatSync(t.at).isSymbolicLink())
  assert.ok(existsSync(join(away, 'review.json')))
  for (const name of ['..', '.', '', t.other + '/', `../reviews/${t.other}`, '.new-x'])
    assert.match(cli(t.store, [DELETE, name]).err, /no review/)

  const moved = join(temp(), 'moved')
  renameSync(reviews, moved)
  symlinkSync(moved, reviews)
  assert.match(cli(t.store, [DELETE, t.other]).err, /is a symlink; nothing was deleted/)
  assert.ok(existsSync(join(moved, t.other, 'review.json')))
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
  assert.ok(existsSync(t.at))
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
  assert.ok(existsSync(t.at))
})
