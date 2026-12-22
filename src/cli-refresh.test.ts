// `flow-review refresh`: the present code comes in, and the comments, references and marks are found
// in it by their code or stay as outdated. Real repositories, and the store as the command writes it.
import { CLI, Repo, run, temp } from './testenv'
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, json, reviewOf, rowsOf, save, show, tree, type Ref, type Row } from './testreview'

type Comment = {
  id: string
  diff: string
  file: string
  side: string
  lines: [number, number]
  code: Row[]
}

/** A review of `r`'s uncommitted changes, and what the tests ask of it. */
function review(r: Repo, refs: Ref[] | object = [], ...args: string[]) {
  const store = temp()
  const spec = Array.isArray(refs) ? reviewOf(refs) : refs
  const id = save(store, r.dir, spec, ...args)
  const { folder } = show(store, id)
  const feedback = () => json(join(folder, 'feedback.json'))
  const now = () => show(store, id)
  const answer = (change: object) => {
    const done = cli(store, ['answer', id], change)
    assert.equal(done.code, 0, done.err)
  }
  const refresh = () => {
    const done = cli(store, ['refresh', id])
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  let made = 0
  /** Comments on the rows whose text is `texts`, the `nth` time (from 0) they are in the file. */
  function comment(file: string, texts: string[], nth = 0): string {
    const rows = rowsOf(store, id, file)
    const at = rows.flatMap((_, i) =>
      texts.every((t, n) => rows[i + n] && rows[i + n][0] + rows[i + n][3] === t) ? [i] : [],
    )[nth]
    assert.ok(at !== undefined, `${texts} is not in ${file}`)
    const name = `c${made++}`
    const { diff } = now()
    answer({
      do: 'comment-add',
      id: name,
      diff,
      file,
      rows: [at, at + texts.length - 1],
      text: name,
    })
    return name
  }
  const get = (name: string): Comment =>
    feedback().comments.find((c: Comment) => c.id === name) as Comment
  /** Where a comment is, as `file:first-last`, or `outdated`. */
  const at = (name: string) => {
    const c = get(name)
    return c.diff === now().diff ? `${c.file}:${c.lines.join('-')}` : 'outdated'
  }
  const check = () => cli(store, ['refresh', id, '--check']).out.trim()
  return { r, store, id, folder, feedback, now, answer, refresh, comment, get, at, check }
}
const text = (...lines: string[]) => lines.map((l) => `${l}\n`).join('')
const two = (f = 'x = 1', g = 'y = 2') =>
  text('def f():', `    ${f}`, '    return None', '', 'def g():', `    ${g}`, '    return None')

function python(): Repo {
  const r = new Repo().write('a.py', two()).write('other.py', 'other\n')
  r.commit()
  return r.write('a.py', two('x = 3')).write('other.py', 'changed\n')
}

test('a comment follows its code when lines come and go around it', () => {
  const t = review(python())
  const changed = t.comment('a.py', ['+    x = 3'])
  const mixed = t.comment('a.py', ['-    x = 1', '+    x = 3', '     return None'])
  const deleted = t.comment('a.py', ['-    x = 1'])
  const first = t.comment('a.py', ['     return None'])
  const second = t.comment('a.py', ['     return None'], 1)
  t.r.write('a.py', `import os\n\n${two('x = 3', 'y = 5')}`)
  assert.equal(t.check(), 'changed')
  t.refresh()
  assert.equal(t.at(changed), 'a.py:4-4')
  assert.equal(t.at(mixed), 'a.py:4-5')
  assert.deepEqual(
    t.get(mixed).code.map((r) => r[0] + r[3].trim()),
    ['-x = 1', '+x = 3', ' return None'],
  )
  assert.equal(t.at(deleted), 'a.py:2-2')
  assert.equal(t.get(deleted).side, 'old')
  assert.equal(t.at(first), 'a.py:5-5')
  assert.equal(t.at(second), 'a.py:9-9')
  assert.equal(t.check(), 'same')
})

test('lines put right above and right below a comment do not matter', () => {
  const r = new Repo().write('n.txt', text('1', '2', '3', '4', '5'))
  r.commit()
  const t = review(r.write('n.txt', text('1', '2', 'three', '4', '5')))
  const c = t.comment('n.txt', ['+three'])
  r.write('n.txt', text('1', '2', 'above', 'three', 'below', '4', '5'))
  t.refresh()
  assert.equal(t.at(c), 'n.txt:4-4')
})

test('removed or ambiguous code makes a comment outdated, with its original lines', () => {
  const t = review(python())
  const names = [
    t.comment('a.py', ['     return None']),
    t.comment('a.py', ['+    x = 3']),
    t.comment('a.py', ['-    x = 1', '+    x = 3']),
    t.comment('a.py', [' ']),
  ]
  const kept = t.feedback().comments
  // The first `return None`, `x = 3` and the blank line go; `g` still has a `return None`.
  t.r.write('a.py', text('def f():', '    pass', 'def g():', '    y = 2', '    return None'))
  t.refresh()
  for (const name of names) assert.equal(t.at(name), 'outdated')
  assert.deepEqual(t.feedback().comments, kept)
  assert.deepEqual(t.get(names[0]).lines, [3, 3])
  const { comments } = JSON.parse(cli(t.store, ['feedback', t.id, '--json']).out)
  assert.deepEqual(new Set(comments.map((c: { current: boolean }) => c.current)), new Set([false]))
})

test('a copy of the commented line in new code is not taken for it', () => {
  const r = new Repo().write('a.py', 'start\n')
  r.commit()
  const f = (x: string, ...rest: string[]) => ['def f():', `    x = ${x}`, ...rest]
  const g = ['', 'def g():', '    y = 2']
  r.write('a.py', text(...f('1', '    return None'), ...g))
  const t = review(r)
  const c = t.comment('a.py', ['+    return None'])
  for (const x of ['1', '9']) {
    const h = ['', 'def h():', '    z = 3', '    return None']
    r.write('a.py', text(...f(x), ...h, ...g))
    t.refresh()
    assert.equal(t.at(c), 'outdated')
  }
})

test('equal lines side by side, one of them gone, tie: a brace, a blank line', () => {
  const r = new Repo().write('a.js', 'start\n')
  r.commit()
  const t = review(r.write('a.js', text('one();', '}', '}', 'two();', '', '', 'three();')))
  const brace = t.comment('a.js', ['+}'])
  const blank = t.comment('a.js', ['+'], 1)
  r.write('a.js', text('one();', '}', 'two();', '', 'three();'))
  t.refresh()
  assert.deepEqual([t.at(brace), t.at(blank)], ['outdated', 'outdated'])
  // Both again, lower down: each is known by its neighbors.
  r.write('a.js', text('zero();', 'one();', '}', '}', 'two();', '', '', 'three();'))
  t.refresh()
  assert.deepEqual([t.at(brace), t.at(blank)], ['a.js:3-3', 'a.js:7-7'])
})

test('a line that is now both after its former upper neighbor and before its lower one ties', () => {
  const r = new Repo().write('a.js', 'start\n')
  r.commit()
  const t = review(r.write('a.js', text('one();', 'call();', 'two();')))
  const c = t.comment('a.js', ['+call();'])
  r.write('a.js', text('one();', 'call();', 'three();', 'call();', 'two();'))
  t.refresh()
  assert.equal(t.at(c), 'outdated')
})

test('deleted lines are looked for among the deleted ones only', () => {
  const t = review(python())
  const c = t.comment('a.py', ['-    x = 1'])
  const both = t.comment('a.py', ['-    x = 1', '+    x = 3'])
  // The old line is back, beside the new one.
  t.r.write('a.py', two('x = 1\n    x = 3'))
  t.refresh()
  assert.deepEqual([t.at(c), t.at(both)], ['outdated', 'outdated'])
})

const BODY = Array.from({ length: 12 }, (_, i) => `line number ${i}`)
const withLine = (line: string, ...more: string[]) =>
  text(...more, ...BODY.slice(0, 6), line, ...BODY.slice(6))

test('a comment follows a file git reports as renamed, also when it is renamed again', () => {
  const r = new Repo().write('a.txt', withLine('old'))
  r.commit()
  const t = review(r.write('a.txt', withLine('new')), [{ file: 'a.txt', lines: [7, 7] }])
  const c = t.comment('a.txt', ['+new'])
  const old = t.comment('a.txt', ['-old'])
  r.git('mv', 'a.txt', 'b.txt')
  r.write('b.txt', withLine('new', 'top'))
  // A new file takes the old path, with the commented line in it.
  t.refresh()
  assert.deepEqual([t.at(c), t.at(old)], ['b.txt:8-8', 'b.txt:7-7'])
  assert.deepEqual(t.now().flows[0].steps[0].refs, [{ file: 'b.txt', side: 'new', lines: [8, 8] }])
  r.git('mv', 'b.txt', 'c.txt')
  t.refresh()
  assert.deepEqual([t.at(c), t.at(old)], ['c.txt:8-8', 'c.txt:7-7'])
  r.git('mv', 'c.txt', 'a.txt')
  t.refresh()
  assert.equal(t.at(c), 'a.txt:8-8')
})

test('a new file at the old path does not take the comments', () => {
  for (const tracked of [true, false]) {
    const r = new Repo().write('a.txt', tracked ? withLine('old') : 'x\n')
    r.commit()
    const from = tracked ? 'a.txt' : 'n.txt'
    const t = review(r.write(from, withLine('new line of code')))
    const c = t.comment(from, ['+new line of code'])
    renameSync(join(r.dir, from), join(r.dir, 'moved.txt'))
    r.write(from, text('another', 'file', 'altogether', 'new line of code', 'the', 'end'))
    t.refresh()
    assert.equal(t.at(c), 'moved.txt:7-7')
  }
})

test('an untracked file is followed by its content, and two copies tie', () => {
  const r = new Repo().write('x', 'x\n')
  r.commit()
  const t = review(r.write('new.txt', withLine('mine')))
  const c = t.comment('new.txt', ['+mine'])
  renameSync(join(r.dir, 'new.txt'), join(r.dir, 'one.txt'))
  r.write('unlike.txt', 'mine\n')
  t.refresh()
  assert.equal(t.at(c), 'one.txt:7-7')
  renameSync(join(r.dir, 'one.txt'), join(r.dir, 'two.txt'))
  r.write('three.txt', withLine('mine'))
  t.refresh()
  assert.equal(t.at(c), 'outdated')
  rmSync(join(r.dir, 'three.txt'))
  t.refresh()
  assert.equal(t.at(c), 'two.txt:7-7')
})

test('a file the change no longer touches is read at the base, and one that is gone keeps its comments', () => {
  const t = review(python(), [{ file: 'a.py', lines: [4, 5] }])
  const stays = t.comment('a.py', ['     return None'])
  const gone = t.comment('a.py', ['+    x = 3'])
  const other = t.comment('other.py', ['+changed'])
  t.r.git('checkout', 'a.py')
  rmSync(join(t.r.dir, 'other.py'))
  t.refresh()
  assert.deepEqual([t.at(stays), t.at(gone), t.at(other)], ['a.py:3-3', 'outdated', 'outdated'])
  const file = t.now().files.find((f: { path: string }) => f.path === 'a.py')
  assert.equal(file.status, 'unchanged')
  assert.equal(t.now().flows[0].steps[0].refs[0].diff, undefined)
  // Nothing of the code changed since, also once no comment is in the unchanged file.
  t.answer({ do: 'comment-remove', id: stays })
  assert.equal(t.check(), 'same')
  // With every change undone the review has an empty diff, and is still there.
  t.r.git('checkout', '.')
  t.refresh()
  assert.equal(t.now().coverage.changed, 0)
  assert.equal(t.at(gone), 'outdated')
})

test('the steps whose code changed are outdated or lose their mark, and the others keep it', () => {
  const step = (id: string, ...refs: Ref[]) => ({ id, label: id, refs })
  const flow = {
    id: 'f',
    name: 'F',
    steps: [
      step('edited', { file: 'a.py', lines: [5, 6] }, { file: 'a.py', lines: [2, 2] }),
      step('moved', { file: 'a.py', lines: [5, 7] }),
      step('deleted', { file: 'a.py', lines: [2, 2], side: 'old' }),
      step('beside', { file: 'a.py', lines: [7, 7] }),
      step('none'),
    ],
  }
  const t = review(python(), { flows: [flow] })
  for (const { id } of flow.steps) t.answer({ do: 'mark', flow: 'f', step: id, diff: t.now().diff })
  const first = t.now()
  t.r.write('a.py', `import os\n${two('x = 4')}end\n`)
  const said = t.refresh()
  assert.match(said, /1 step outdated\n {2}flow f, step edited\n/)
  const now = t.now()
  const [edited, moved, deleted] = now.flows[0].steps
  assert.deepEqual(edited.refs, [
    { file: 'a.py', side: 'new', lines: [6, 7] },
    { file: 'a.py', side: 'new', lines: [2, 2], diff: first.diff },
  ])
  assert.deepEqual(moved.refs[0].lines, [6, 8])
  assert.deepEqual(deleted.refs[0], { file: 'a.py', side: 'old', lines: [2, 2] })
  const marks = (id: string) => t.feedback().reviewed.f[id].diff
  assert.equal(marks('edited'), first.diff)
  for (const id of ['moved', 'deleted', 'beside', 'none']) assert.equal(marks(id), now.diff, id)
  // The outdated reference takes no line into its flow.
  assert.deepEqual(now.coverage.leftOut, [
    { file: 'a.py', side: 'new', lines: [1, 1] },
    { file: 'a.py', side: 'new', lines: [3, 3] },
    { file: 'a.py', side: 'new', lines: [9, 9] },
    { file: 'other.py', side: 'old', lines: [1, 1] },
    { file: 'other.py', side: 'new', lines: [1, 1] },
  ])
  // Its diff stays while only the reference names it, and an update clears it.
  t.answer({ do: 'unmark', flow: 'f', step: 'edited' })
  t.r.write('a.py', two('x = 5'))
  t.refresh()
  t.r.write('a.py', two('x = 6'))
  t.refresh()
  assert.ok(existsSync(join(t.folder, 'diffs', first.diff)))
  const again = t.now().flows.map(({ id, name, steps }: any) => ({ id, name, steps }))
  save(t.store, t.r.dir, { flows: again }, '--update', t.id)
  assert.ok(!JSON.stringify(t.now().flows).includes('"diff"'))
})

test('a line deleted inside a step takes its mark, though its lines are all found', () => {
  const r = new Repo().write('a.txt', text('1', '2', '3', '4'))
  r.commit()
  const t = review(r.write('a.txt', text('1', '2', '3', '4', '5')), [
    { file: 'a.txt', lines: [1, 1] },
  ])
  const { diff } = t.now()
  t.answer({ do: 'mark', flow: 'f', step: 's', diff })
  r.write('a.txt', text('1', '3', '4', '5'))
  t.refresh()
  assert.deepEqual(t.now().flows[0].steps[0].refs, [{ file: 'a.txt', side: 'new', lines: [1, 1] }])
  assert.equal(t.feedback().reviewed.f.s.diff, diff)
})

test('a second refresh changes nothing, and undoing an edit brings everything back', () => {
  const t = review(python(), [{ file: 'a.py', lines: [2, 2] }])
  const c = t.comment('a.py', ['+    x = 3'])
  const blank = t.comment('a.py', [' '])
  t.answer({ do: 'mark', flow: 'f', step: 's', diff: t.now().diff })
  const before = [t.feedback(), t.now().flows, t.now().diff]
  t.r.write('a.py', two('x = 4').replace('\n\n', '\n'))
  t.refresh()
  assert.deepEqual([t.at(c), t.at(blank)], ['outdated', 'outdated'])
  const files = tree(t.folder)
  assert.match(t.refresh(), /^nothing changed in review/)
  assert.deepEqual(tree(t.folder), files)
  // Undone beside another edit, so that the diff is a third one.
  t.r.write('a.py', two('x = 3')).write('other.py', 'more\n')
  t.refresh()
  assert.deepEqual([t.at(c), t.at(blank)], ['a.py:2-2', 'a.py:4-4'])
  assert.equal(t.now().flows[0].steps[0].refs[0].diff, undefined)
  t.r.write('other.py', 'changed\n')
  t.refresh()
  assert.deepEqual(
    [t.feedback().comments, t.now().flows, t.now().diff],
    [before[0].comments, before[1], before[2]],
  )
})

test('uncommitted changes keep their commit after the user commits, also in an update', () => {
  const t = review(python(), [{ file: 'a.py', lines: [2, 2] }])
  const c = t.comment('a.py', ['+    x = 3'])
  const { base, diff } = t.now()
  t.r.commit('the work')
  assert.equal(t.check(), 'same')
  t.refresh()
  assert.deepEqual([t.now().base, t.now().diff, t.at(c)], [base, diff, 'a.py:2-2'])
  t.r.write('a.py', `import os\n${two('x = 3')}`)
  t.refresh()
  assert.deepEqual([t.now().base, t.at(c)], [base, 'a.py:3-3'])
  t.r.write('a.py', `import os\nimport sys\n${two('x = 3')}`)
  save(t.store, t.r.dir, reviewOf([{ file: 'a.py', lines: [4, 4] }]), '--update', t.id)
  assert.deepEqual([t.now().base, t.at(c)], [base, 'a.py:4-4'])
  // Asked for, the base is HEAD as it is now.
  save(t.store, t.r.dir, reviewOf([]), '--update', t.id, '--base', 'HEAD')
  assert.equal(t.now().base.commit, t.r.git('rev-parse', 'HEAD').trim())
  assert.equal(t.at(c), 'a.py:4-4')
})

test('a review against a branch works out where it left it again', () => {
  const r = new Repo().write('a.txt', text('1', '2', '3')).write('b.txt', 'b\n')
  r.commit()
  r.git('checkout', '-q', '-b', 'work')
  r.write('a.txt', text('1', '2', '3', 'mine')).commit()
  const t = review(r, [{ file: 'a.txt', lines: [4, 4] }], '--base', 'main')
  const c = t.comment('a.txt', ['+mine'])
  r.git('checkout', '-q', 'main')
  const main = r.write('a.txt', text('0', '1', '2', '3')).commit()
  r.git('checkout', '-q', 'work')
  r.git('merge', '-q', 'main')
  t.refresh()
  assert.equal(t.now().base.commit, main)
  assert.equal(t.at(c), 'a.txt:5-5')
  assert.equal(t.now().coverage.changed, 1)
})

test('a missing commit or repository refuses the refresh and changes nothing', () => {
  const t = review(python())
  t.comment('a.py', ['+    x = 3'])
  const file = join(t.folder, 'review.json')
  const good = json(file)
  const refused = (said: RegExp) => {
    const before = tree(t.folder)
    for (const args of [[], ['--check']]) {
      const done = cli(t.store, ['refresh', t.id, ...args])
      assert.equal(done.code, 1)
      assert.match(done.err, said)
    }
    assert.deepEqual(tree(t.folder), before)
  }
  writeFileSync(file, JSON.stringify({ ...good, base: { ref: 'HEAD', commit: '1'.repeat(40) } }))
  refused(/the commit review .* compares with, 111111111111, is not in .* any more/)
  writeFileSync(file, JSON.stringify(good))
  renameSync(join(t.r.dir, '.git'), join(t.r.dir, 'git'))
  refused(/is not a repository any more/)
})

test('a comment made on the diff before a refresh is placed as it is added', () => {
  const t = review(python())
  const { diff } = t.now()
  const rows = rowsOf(t.store, t.id, 'a.py')
  const at = (line: string) => rows.findIndex((r) => r[0] + r[3] === line)
  const add = (id: string, line: string) =>
    t.answer({ do: 'comment-add', id, diff, file: 'a.py', rows: [at(line), at(line)], text: id })
  t.r.write('a.py', `import os\n${two('x = 3').replace('def g', 'def k')}`)
  t.refresh()
  add('found', '+    x = 3')
  add('lost', ' def g():')
  assert.deepEqual([t.at('found'), t.at('lost')], ['a.py:3-3', 'outdated'])
  assert.deepEqual(t.get('lost').lines, [5, 5])

  const place = (line: string) =>
    JSON.parse(
      cli(t.store, ['place', t.id], { diff, file: 'a.py', rows: [at(line), at(line)] }).out,
    )
  assert.equal(place(' def g():'), null)
  const found = place('+    x = 3')
  assert.deepEqual(rowsOf(t.store, t.id, 'a.py')[found.rows[0]], ['+', null, 3, '    x = 3'])
  assert.deepEqual([found.diff, found.file], [t.now().diff, 'a.py'])
})

test('save --update moves comments and marks as a refresh does', () => {
  const t = review(python(), [{ file: 'a.py', lines: [2, 2] }])
  const c = t.comment('a.py', ['+    x = 3'])
  const lost = t.comment('other.py', ['+changed'])
  const first = t.now().diff
  t.answer({ do: 'mark', flow: 'f', step: 's', diff: first })
  t.r.write('a.py', `import os\n${two('x = 3')}`).write('other.py', 'again\n')
  save(t.store, t.r.dir, reviewOf([{ file: 'a.py', lines: [3, 3] }]), '--update', t.id)
  assert.deepEqual([t.at(c), t.at(lost)], ['a.py:3-3', 'outdated'])
  assert.equal(t.feedback().reviewed.f.s.diff, t.now().diff)
  // The same step on other code was not reviewed.
  const second = t.now().diff
  t.r.write('a.py', `import os\n\n${two('x = 3')}`)
  save(t.store, t.r.dir, reviewOf([{ file: 'a.py', lines: [3, 3] }]), '--update', t.id)
  assert.equal(t.feedback().reviewed.f.s.diff, second)
})

test('a refresh stopped between two writes is finished by the next one', () => {
  for (const at of ['feedback.json', 'review.json', 'drop']) {
    const t = review(python(), [{ file: 'a.py', lines: [2, 2] }])
    const c = t.comment('a.py', ['+    x = 3'])
    const lost = t.comment('other.py', ['+changed'])
    t.answer({ do: 'mark', flow: 'f', step: 's', diff: t.now().diff })
    t.r.write('a.py', `import os\n${two('x = 3')}`).write('other.py', 'again\n')
    const script = `
import os, sys
sys.path.insert(0, ${JSON.stringify(join(CLI, '..'))})
sys.dont_write_bytecode = True
from flow_review_cli import storage
from flow_review_cli.cli import main
real = os.replace
def stop(a, b):
    if b.endswith("${at}"):
        os._exit(9)
    real(a, b)
os.replace = stop
if "${at}" == "drop":
    storage.drop_diffs = lambda *_: os._exit(9)
main(["refresh", "${t.id}"])
`
    const env = { FLOW_REVIEW_HOME: t.store }
    assert.equal(run('python3', ['-I', '-c', script], { env }).code, 9)
    assert.equal(t.feedback().comments.length, 2)
    assert.equal(t.check(), at === 'drop' ? 'same' : 'changed')
    t.refresh()
    assert.deepEqual([t.at(c), t.at(lost)], ['a.py:3-3', 'outdated'], at)
    assert.equal(t.feedback().reviewed.f.s.diff, t.now().diff, at)
    const left = Object.keys(tree(t.store)).filter((p) => /\.new-|\.tmp-/.test(p))
    assert.deepEqual(left, [])
  }
})

for (const updated of [false, true])
  test(`a review that changes while git is read is read again${updated ? ', also after an update' : ''}`, () => {
    const t = review(python())
    t.comment('a.py', ['+    x = 3'])
    t.r.write('a.py', `import os\n${two('x = 3')}`)
    // After git was read, a comment comes in that git was not asked about, or an agent's update first.
    const update = JSON.stringify(reviewOf([], { title: 'Updated meanwhile' }))
    const script = `
import io, json, os, sys
sys.path.insert(0, ${JSON.stringify(join(CLI, '..'))})
sys.dont_write_bytecode = True
from flow_review_cli import answers, refresh
from flow_review_cli.cli import main
real, done = refresh.read_code, []
def slow(folder, review):
    got = real(folder, review)
    if not done:
        done.append(1)
        if ${updated ? 'True' : 'False'}:
            sys.stdin = io.TextIOWrapper(io.BytesIO(${JSON.stringify(update)}.encode()))
            main(["save", "-", "--update", "${t.id}", "--repo", review["root"]])
        answers.apply("${t.id}", {"do": "comment-add", "id": "late", "diff": review["diff"],
            "file": "a.py", "rows": [3, 3], "text": "late"})
    return got
refresh.read_code = slow
sys.exit(main(["refresh", "${t.id}"]))
`
    const env = { FLOW_REVIEW_HOME: t.store }
    const ran = run('python3', ['-I', '-c', script], { env })
    assert.equal(ran.code, 0, ran.err)
    assert.deepEqual([t.at('c0'), t.at('late')], ['a.py:3-3', 'a.py:4-4'])
    if (updated) assert.equal(t.now().title, 'Updated meanwhile')
  })

/** Repeatable random numbers. */
function dice(seed: number) {
  let n = seed
  return (below: number) => {
    n = (n * 1103515245 + 12345) % 2147483648
    return Math.floor((n / 2147483648) * below)
  }
}

test('through many random edits no comment is lost, and each one placed has its text there', () => {
  let placed = 0
  let outdated = 0
  for (const seed of [1, 2, 3, 4]) {
    const roll = dice(seed)
    const line = () => ['', '}', 'return None', `x = ${roll(6)}`, `call_${roll(500)}()`][roll(5)]
    const file = () => Array.from({ length: 30 }, line)
    const r = new Repo()
    let files: Record<string, string[]> = { 'a.txt': file(), 'b.txt': file() }
    const write = () => {
      for (const name of readdirSync(r.dir)) if (name !== '.git') rmSync(join(r.dir, name))
      for (const [name, lines] of Object.entries(files)) r.write(name, text(...lines))
    }
    const edit = () => {
      for (const lines of Object.values(files))
        for (let n = roll(4); n > 0; n--)
          lines.splice(roll(lines.length + 1), roll(3), ...Array.from({ length: roll(3) }, line))
    }
    write()
    r.commit()
    edit()
    files['new.txt'] = file()
    write()
    const t = review(r)
    // Every selection of one to three rows that a comment can have.
    const { diff } = t.now()
    const comments = t.now().files.flatMap(({ path }: { path: string }) => {
      const rows = rowsOf(t.store, t.id, path)
      return rows.flatMap((_, i) =>
        [1, 2, 3].flatMap((n) => {
          const code = rows.slice(i, i + n)
          if (code.length < n) return []
          const now = code.flatMap((c) => c[2] ?? [])
          const on = now.length ? now : code.map((c) => c[1]!)
          return {
            ...{ id: `${path}-${i}-${n}`, diff, file: path, text: 't', code },
            ...{ side: now.length ? 'new' : 'old', lines: [on[0], on[on.length - 1]] },
          }
        }),
      )
    })
    writeFileSync(join(t.folder, 'feedback.json'), JSON.stringify({ format: 1, comments }))
    const sides = (code: Row[]) => [
      code.filter((c) => c[2] !== null).map((c) => c[3]),
      code.filter((c) => c[2] === null).map((c) => c[3]),
    ]
    for (let round = 0; round < 8; round++) {
      edit()
      if (round === 2) {
        const { 'new.txt': moved, ...rest } = files
        files = { ...rest, 'moved.txt': moved }
      }
      if (round === 5) r.commit()
      write()
      const before = new Map(t.feedback().comments.map((c: Comment) => [c.id, c]))
      t.refresh()
      const now = t.now()
      const got: Comment[] = now.feedback.comments
      assert.equal(got.length, comments.length)
      const rows = new Map<string, Row[]>()
      got.forEach((c, i) => {
        const original = comments[i]
        assert.equal(c.id, original.id)
        assert.deepEqual(sides(c.code), sides(original.code))
        if (c.diff !== now.diff) {
          assert.deepEqual(c, before.get(c.id))
          outdated++
          return
        }
        placed++
        if (!rows.has(c.file)) rows.set(c.file, rowsOf(t.store, t.id, c.file))
        const there = new Set(rows.get(c.file)!.map((x) => JSON.stringify(x)))
        assert.ok(c.code.every((x) => there.has(JSON.stringify(x))))
        const lines = files[c.file] ?? []
        if (c.side === 'new')
          assert.deepEqual(lines.slice(c.lines[0] - 1, c.lines[1]), sides(original.code)[0])
      })
    }
  }
  // Both happen often, or the test shows nothing.
  assert.ok(placed > 1000 && outdated > 1000, `${placed} placed, ${outdated} outdated`)
})

test('a long file with many comments is placed in little time', () => {
  const lines = Array.from({ length: 50_000 }, (_, i) => ['', '}', 'return None', `x${i}`][i % 4])
  const r = new Repo().write('big.txt', 'start\n')
  r.commit()
  const t = review(r.write('big.txt', text(...lines)))
  const rows = rowsOf(t.store, t.id, 'big.txt').filter((x) => x[2] !== null)
  const { diff } = t.now()
  const comments = Array.from({ length: 1000 }, (_, i) => {
    const code = rows.slice(i * 50, i * 50 + 2)
    const on = [code[0][2]!, code[1][2]!]
    return { id: `c${i}`, diff, file: 'big.txt', side: 'new', lines: on, code, text: 't' }
  })
  writeFileSync(join(t.folder, 'feedback.json'), JSON.stringify({ format: 1, comments }))
  r.write('big.txt', text('top', ...lines))
  const from = Date.now()
  t.refresh()
  assert.ok(Date.now() - from < 15_000, `${Date.now() - from} ms`)
  assert.deepEqual(t.get('c999').lines, [49_952, 49_953])
})
