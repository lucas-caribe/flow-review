// `flow-review refresh`: the comments of a review are found in the present code by their own code, or stay
// as outdated. Real repositories, and the store as the command writes it.
import { Repo } from './testenv'
import { renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli } from './testreview'
import { python, review, text, two } from './testrefresh'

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
