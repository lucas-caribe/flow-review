// How the flow-review CLI reads a change from git: `changes`, and the diff `save` stores.
import { Repo, run, temp } from './testenv'
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, reviewOf, rowsOf, save, show } from './testreview'

const numbered = (n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => `line ${i + from}\n`).join('')
const changes = (repo: string, ...args: string[]) => {
  const done = cli(join(temp(), 'store'), ['changes', '--repo', repo, ...args])
  assert.equal(done.code, 0, done.err)
  return done.out
}
const withLine = (out: string, line: string) =>
  assert.ok(out.split('\n').includes(line), `no line "${line}" in:\n${out}`)

test('added, deleted, renamed, binary, untracked, empty and mode-only files are all there', () => {
  const r = new Repo()
  r.write('edited.txt', numbered(20)).write('deleted.txt', 'a\nb\n').write('moved.txt', numbered(9))
  r.write('mode.sh', 'x\n')
    .write('image.bin', new Uint8Array([0, 1, 2]))
    .commit()
  r.write('edited.txt', numbered(20).replace('line 4\n', '').replace('line 12\n', 'new\n'))
  rmSync(join(r.dir, 'deleted.txt'))
  renameSync(join(r.dir, 'moved.txt'), join(r.dir, 'to.txt'))
  chmodSync(join(r.dir, 'mode.sh'), 0o755)
  r.write('image.bin', new Uint8Array([0, 9]))
    .write('staged.txt', 's\n')
    .git('add', 'staged.txt')
  r.write('untracked.txt', 'one\ntwo\n').write('empty.txt', '')
  const before = r.git('status', '--porcelain')

  const out = changes(r.dir)
  withLine(out, 'edited.txt [modified, +1 -2] old 4, 11')
  withLine(out, 'deleted.txt [deleted, +0 -2] old 1-2')
  withLine(out, 'to.txt [renamed from moved.txt, no changed lines]')
  withLine(out, 'mode.sh [modified, mode 100644 to 100755, no changed lines]')
  withLine(out, 'image.bin [modified, binary, no changed lines]')
  withLine(out, 'staged.txt [added, +1 -0] 1')
  withLine(out, 'untracked.txt [added, +2 -0] 1-2')
  withLine(out, 'empty.txt [added, no changed lines]')
  withLine(out, '8 files, +4 -4')
  assert.equal(r.git('status', '--porcelain'), before, 'the index is as it was')

  const store = temp()
  const id = save(
    store,
    r.dir,
    reviewOf([
      { file: 'edited.txt', lines: [11, 11] },
      { file: 'edited.txt', lines: [4, 4], side: 'old' },
      { file: 'deleted.txt', lines: [1, 2], side: 'old' },
      { file: 'to.txt', lines: [2, 3] },
      { file: 'untracked.txt', lines: [1, 2] },
      { file: 'staged.txt', lines: [1, 1] },
    ]),
  )
  const stored = show(store, id)
  assert.deepEqual(stored.coverage, { changed: 8, inFlows: 8, leftOut: [] })
  const files = Object.fromEntries(stored.files.map((f: any) => [f.path, f]))
  assert.equal(files['to.txt'].old, 'moved.txt')
  assert.equal(files['image.bin'].binary, true)
  assert.equal(files['empty.txt'].rows, null)
  assert.equal(rowsOf(store, id, 'to.txt').length, 9, 'a referenced rename keeps its text')
  assert.deepEqual(rowsOf(store, id, 'edited.txt').slice(2, 5), [
    [' ', 3, 3, 'line 3'],
    ['-', 4, null, 'line 4'],
    [' ', 5, 4, 'line 5'],
  ])
})

test('code that looks like a diff header is read as code, and later lines keep their numbers', () => {
  const r = new Repo()
  r.write('q.sql', '-- old comment\nselect 1;\n-- b/x\nend\n').commit()
  r.write('q.sql', '++ added\nselect 1;\n@@ -1 +1 @@\ndiff --git a/x b/x\nend\n')
  const store = temp()
  const id = save(store, r.dir, reviewOf([{ file: 'q.sql', lines: [1, 5] }]))
  assert.deepEqual(rowsOf(store, id, 'q.sql'), [
    ['-', 1, null, '-- old comment'],
    ['+', null, 1, '++ added'],
    [' ', 2, 2, 'select 1;'],
    ['-', 3, null, '-- b/x'],
    ['+', null, 3, '@@ -1 +1 @@'],
    ['+', null, 4, 'diff --git a/x b/x'],
    [' ', 4, 5, 'end'],
  ])
  assert.equal(show(store, id).files.length, 1)
})

test("odd names and the user's diff settings do not change what is read", () => {
  const r = new Repo()
  r.write('dir b/é "q".txt', 'a\n\nb\n').write('x b/y.txt', numbered(5)).commit()
  r.write('dir b/é "q".txt', 'a\n\nc\n').write('new b/ñ.txt', 'n\n').write('tab\there', 't\n')
  rmSync(join(r.dir, 'x b/y.txt'))
  r.write('z b/y.txt', numbered(5) + 'more\n')
  const plain = changes(r.dir)
  withLine(plain, '"dir b/é \\"q\\".txt" [modified, +1 -1] 3')
  withLine(plain, 'new b/ñ.txt [added, +1 -0] 1')
  withLine(plain, '"tab\\there" [added, +1 -0] 1')
  withLine(plain, 'z b/y.txt [renamed from x b/y.txt, +1 -0] 6')
  for (const [key, value] of [
    ['diff.noprefix', 'true'],
    ['diff.mnemonicPrefix', 'true'],
    ['diff.suppressBlankEmpty', 'true'],
    ['diff.renames', 'false'],
    ['diff.relative', 'true'],
    ['diff.context', '0'],
    ['diff.external', 'false'],
    ['color.ui', 'always'],
    ['core.quotePath', 'false'],
    ['core.splitIndex', 'true'],
  ])
    r.git('config', key, value)
  assert.equal(changes(r.dir), plain)
  assert.equal(changes(join(r.dir, 'dir b')), plain, 'a subfolder stands for the whole repository')
  // A git hook runs with these set to its own repository, and GIT_DIFF_OPTS changes the context.
  const env = { GIT_DIR: '/nowhere', GIT_INDEX_FILE: '/nowhere/index', GIT_DIFF_OPTS: '-u0' }
  const file = new URL('../cli/flow-review', import.meta.url).pathname
  assert.equal(run(file, ['changes', '--repo', r.dir], { env }).out, plain)
})

test('a symlink is stored as its target, and nothing outside the repository is read', () => {
  const r = new Repo()
  const outside = join(temp(), 'secret.txt')
  writeFileSync(outside, 'secret\n')
  r.write('was-file', 'text\n').write('.gitignore', 'ignored.env\n').commit()
  symlinkSync(outside, join(r.dir, 'link'))
  rmSync(join(r.dir, 'was-file'))
  symlinkSync(outside, join(r.dir, 'was-file'))
  r.write('ignored.env', 'TOKEN\n')
  const store = temp()
  const id = save(store, r.dir, reviewOf([{ file: 'link', lines: [1, 1] }]))
  assert.deepEqual(rowsOf(store, id, 'link'), [['+', null, 1, outside]])
  assert.deepEqual(rowsOf(store, id, 'was-file'), [
    ['-', 1, null, 'text'],
    ['+', null, 1, outside],
  ])
  const file = { file: 'ignored.env', lines: [1, 1] }
  const refused = cli(store, ['save', '-', '--repo', r.dir], reviewOf([file]))
  assert.equal(refused.code, 1)
  assert.match(refused.err, /ignored\.env is neither in the diff nor in the base commit/)
})

test('a file of any length is stored whole, and line endings are kept', () => {
  const r = new Repo()
  r.write('long.txt', numbered(7000)).write('crlf.txt', 'a\r\nb\rc\r\n').commit()
  r.write('long.txt', numbered(7000) + 'last').write('crlf.txt', 'a\nb\rc\r\n')
  r.write('big-new.txt', numbered(6500))
  const store = temp()
  const id = save(store, r.dir, reviewOf([{ file: 'long.txt', lines: [7001, 7001] }]))
  const rows = rowsOf(store, id, 'long.txt')
  assert.equal(rows.length, 7001)
  assert.deepEqual(rows[7000], ['+', null, 7001, 'last'])
  assert.equal(rowsOf(store, id, 'big-new.txt').length, 6500)
  assert.deepEqual(rowsOf(store, id, 'crlf.txt'), [
    ['-', 1, null, 'a\r'],
    ['+', null, 1, 'a'],
    [' ', 2, 2, 'b\rc\r'],
  ])
  const long = show(store, id).files.find((f: any) => f.path === 'long.txt')
  assert.deepEqual(long.noFinalNewline, ['new'])
})

test('--base compares with the merge base, and includes uncommitted changes', () => {
  const r = new Repo()
  const start = r.write('a.txt', 'a\n').commit()
  r.git('checkout', '-q', '-b', 'work')
  const head = r.write('b.txt', 'b\n').commit()
  r.git('checkout', '-q', 'main')
  r.write('gained.txt', 'g\n').commit()
  r.git('checkout', '-q', 'work')
  r.write('c.txt', 'c\n')
  const out = changes(r.dir, '--base', 'main')
  withLine(out, '2 files, +2 -0')
  assert.ok(!out.includes('gained.txt'), out)

  const store = temp()
  const id = save(store, r.dir, reviewOf([{ file: 'b.txt', lines: [1, 1] }]), '--base', 'main')
  const stored = show(store, id)
  assert.deepEqual(stored.base, { ref: 'main', commit: start })
  assert.equal(stored.head, head)
  assert.equal(stored.branch, 'work')
  assert.equal(stored.root, r.dir)

  for (const bad of ['nope', '--all']) {
    const done = cli(store, ['changes', '--repo', r.dir, `--base=${bad}`])
    assert.equal(done.code, 1)
    assert.match(done.err, /no such branch, tag or commit/)
  }
})

test('a repository with no commits, and a detached HEAD, are read', () => {
  const r = new Repo()
  r.write('staged.txt', 's\n').git('add', '.')
  r.write('new.txt', 'n\n')
  const store = temp()
  const id = save(store, r.dir, reviewOf([{ file: 'new.txt', lines: [1, 1] }]))
  const stored = show(store, id)
  assert.deepEqual(stored.base, { ref: 'HEAD', commit: null })
  assert.equal(stored.head, null)
  assert.equal(stored.branch, 'main')
  assert.equal(stored.files.length, 2)

  r.commit()
  r.git('checkout', '-q', '--detach')
  r.write('new.txt', 'changed\n')
  const later = save(store, r.dir, reviewOf([{ file: 'new.txt', lines: [1, 1] }]))
  assert.equal(show(store, later).branch, null)
})

test('a file in the middle of a merge, one out of the index and a nested repository are read', () => {
  const r = new Repo()
  r.write('f.txt', '1\n').write('kept.txt', 'k\n').commit()
  r.git('checkout', '-q', '-b', 'x')
  r.write('f.txt', '2\n').commit()
  r.git('checkout', '-q', 'main')
  r.write('f.txt', '3\n').commit()
  assert.equal(run('git', ['merge', 'x'], { cwd: r.dir }).code, 1)
  mkdirSync(join(r.dir, 'nested'))
  run('git', ['init', '-q'], { cwd: join(r.dir, 'nested') })
  r.git('rm', '-q', '--cached', 'kept.txt')
  r.write('kept.txt', 'k\nmore\n')
  const out = changes(r.dir)
  withLine(out, 'f.txt [modified, +4 -0] 1-5')
  withLine(out, 'kept.txt [modified, +1 -0] 2')
  withLine(out, 'left out, a repository of its own: nested/')
})

test('nothing to review, and a folder that is no repository, are refused', () => {
  const r = new Repo()
  r.write('a.txt', 'a\n').commit()
  let done = cli(temp(), ['changes', '--repo', r.dir])
  assert.equal(done.code, 1)
  assert.match(done.err, /no changes in .* against HEAD \(a committed change needs --base/)
  done = cli(temp(), ['changes', '--repo', temp()])
  assert.equal(done.code, 1)
  assert.match(done.err, /not a git repository/)
})
