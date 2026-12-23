// `flow-review refresh`: the steps and marks of a review, the commit it compares with, an update, and a
// refresh that is cut short or overtaken.
import { CLI, Repo, run } from './testenv'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cli, json, reviewOf, rowsOf, save, tree, type Ref } from './testreview'
import { python, review, text, two } from './testrefresh'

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
sys.path.insert(0, ${JSON.stringify(join(CLI, '../..'))})
sys.dont_write_bytecode = True
from store import storage
from cli.main import main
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
sys.path.insert(0, ${JSON.stringify(join(CLI, '../..'))})
sys.dont_write_bytecode = True
from store import answers, refresh
from cli.main import main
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
