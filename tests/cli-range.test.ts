// `--head`: a review of a range of commits, read from git alone.
import { Repo, temp } from './testenv'
import { assert, test } from 'orca/testing'
import { cli, reviewOf, rowsOf, save, show } from './testreview'

/** `main` went on after `feature` left it; `main` is checked out, with an edit and a new file. */
function forked() {
  const r = new Repo().write('a.txt', '1\n2\n').write('same.txt', 'base\n')
  const base = r.commit()
  r.git('switch', '-q', '-c', 'feature')
  r.write('a.txt', '1\ntwo\n')
  const head = r.commit()
  r.git('switch', '-q', 'main')
  r.write('main.txt', 'main only\n').commit()
  r.write('a.txt', 'edited\n').write('untracked.txt', 'x\n')
  return { r, base, head }
}
const two = { file: 'a.txt', lines: [2, 2] as [number, number] }

test('a range holds the commits of its end since it left the base, and nothing of the working tree', () => {
  const { r, base, head } = forked()
  const store = temp()
  const listed = cli(store, ['changes', '--repo', r.dir, '--base', 'main', '--head', 'feature'])
  assert.equal(listed.code, 0, listed.err)
  assert.match(listed.out, /^a\.txt \[modified, \+1 -1\] 2$/m)
  assert.match(listed.out, /^1 file, /m)
  const spec = reviewOf([two, { file: 'same.txt', lines: [1, 1] }])
  const id = save(store, r.dir, spec, '--base', 'main', '--head', 'feature')
  const now = show(store, id)
  assert.deepEqual(
    [now.branch, now.head, now.headRef, now.base],
    ['feature', head, 'feature', { ref: 'main', commit: base }],
  )
  assert.deepEqual(
    now.files.map((f: { path: string }) => f.path),
    ['a.txt', 'same.txt'],
  )
  assert.deepEqual(rowsOf(store, id, 'a.txt')[2], ['+', null, 2, 'two'])
})

test('a refresh and an update of a range follow its end, whatever is checked out', () => {
  const { r } = forked()
  const store = temp()
  const id = save(store, r.dir, reviewOf([two]), '--base', 'main', '--head', 'feature')
  const check = () => cli(store, ['refresh', id, '--check']).out.trim()
  assert.equal(check(), 'same')
  r.write('a.txt', 'edited again\n')
  assert.equal(check(), 'same')
  r.git('stash', '-q', '-u')
  r.git('switch', '-q', 'feature')
  r.write('a.txt', '0\n1\ntwo\n').commit()
  r.git('switch', '-q', 'main')
  assert.equal(check(), 'changed')
  assert.equal(cli(store, ['refresh', id]).code, 0)
  assert.deepEqual(show(store, id).flows[0].steps[0].refs[0].lines, [3, 3])
  save(store, r.dir, reviewOf([{ file: 'a.txt', lines: [3, 3] }]), '--update', id)
  assert.equal(show(store, id).headRef, 'feature')
  assert.equal(check(), 'same')
})

test('the prompt of a range says what it is of, and gives its commands the same range', () => {
  const { r, base } = forked()
  const store = temp()
  const id = save(store, r.dir, reviewOf([two]), '--base', 'main', '--head', 'feature')
  cli(store, ['answer', id], { do: 'overall', text: 'Fine.' })
  const { out } = cli(store, ['feedback', id])
  assert.ok(out.includes('the commits of `feature` against `main`'), out)
  assert.ok(out.includes(`--base ${base} --head feature`), out)
})

test('a range needs a base, and refs that exist', () => {
  const { r } = forked()
  const why = (...args: string[]) => {
    const done = cli(temp(), ['changes', '--repo', r.dir, ...args])
    assert.equal(done.code, 1)
    return done.err
  }
  assert.match(why('--head', 'feature'), /--head needs --base/)
  assert.match(why('--base', 'main', '--head', 'gone'), /--head gone: no such/)
  assert.match(why('--base', 'gone', '--head', 'feature'), /--base gone: no such/)
  assert.match(why('--base', 'main', '--head=--all'), /--head --all: no such/)
  assert.match(why('--base', 'feature', '--head', 'feature'), /no changes in .* up to feature/)
})
