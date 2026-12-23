// The marks on the ranges of a step: `flow-review answer` with "range-mark" and "range-unmark", what
// `flow-review ranges` prints, how they go with the marks on steps, and where a refresh and an update
// take them.
import { Repo } from './testenv'
import { assert, test } from 'orca/testing'
import { cli, diffsOf, reviewOf, rewrite, rowsOf, save, type Ref } from './testreview'
import { review, text } from './testrefresh'

const LINES = Array.from({ length: 12 }, (_, i) => `line ${i + 1} of the file`)
const file = (changed: Record<number, string>) =>
  text(...LINES.map((line, i) => changed[i + 1] ?? line))
const at = (first: number, last = first, name = 'a.txt'): Ref => ({
  file: name,
  lines: [first, last],
})

/** Lines 2, 6 and 10 of a.txt changed. Step `one` has the first two, `two` the second with more code
 * around it, and `three` the last. */
function ranged(steps?: Record<string, Ref[]>) {
  const r = new Repo().write('a.txt', file({}))
  r.commit()
  const code = { 2: 'second changed', 6: 'sixth changed', 10: 'tenth changed' }
  r.write('a.txt', file(code))
  const flows = (refs: Record<string, Ref[]>) => ({
    flows: [
      {
        ...{ id: 'f', name: 'F' },
        steps: Object.entries(refs).map(([id, own]) => ({ id, label: id, refs: own })),
      },
    ],
  })
  const t = review(r, flows(steps ?? { one: [at(2), at(6)], two: [at(5, 7)], three: [at(10)] }))
  const ranges = () => {
    const done = cli(t.store, ['ranges', t.id])
    assert.equal(done.code, 0, done.err)
    return JSON.parse(done.out)
  }
  type Found = { file: string; rows: number[]; lines: number[]; core: number[]; reviewed: boolean }
  const of = (step: string): { reviewed: boolean; ranges: Found[] } =>
    ranges().flows[0].steps.find((s: { id: string }) => s.id === step)
  const change = (what: string, step: string, n = 0, diff: string = t.now().diff) => {
    const { file: name, rows } = of(step).ranges[n]
    t.answer({ do: `range-${what}`, diff, file: name, rows })
  }
  /** Each step with its ranges' marks, and + when it counts as reviewed by them. */
  const state = () =>
    ranges()
      .flows[0].steps.map(
        (s: { id: string; reviewed: boolean; ranges: Found[] }) =>
          `${s.id}${s.reviewed ? '+' : '-'}${s.ranges.map((x) => (x.reviewed ? 'x' : '.')).join('')}`,
      )
      .join(' ')
  /** The steps marked on the present diff, which is what the plugin's pages show. */
  const marked = () => {
    const { diff, feedback } = t.now()
    const steps = feedback.reviewed.f ?? {}
    return Object.keys(steps).filter((s) => steps[s].diff === diff)
  }
  const update = (refs: Record<string, Ref[]>) =>
    save(t.store, r.dir, flows(refs), '--update', t.id)
  return { ...t, code, ranges, of, change, state, marked, update }
}

test('a range is marked and unmarked, and shared by the steps that show the same change', () => {
  const t = ranged()
  assert.equal(t.state(), 'one-.. two-. three-.')
  const [first, second] = t.of('one').ranges
  assert.deepEqual([first.file, first.lines, second.lines], ['a.txt', [2, 2], [6, 6]])
  // The wider range of `two` has other rows and the same core.
  assert.deepEqual(t.of('two').ranges[0].lines, [5, 7])
  assert.deepEqual(t.of('two').ranges[0].core, second.core)
  assert.notDeepEqual(t.of('two').ranges[0].rows, second.rows)

  t.change('mark', 'two')
  assert.equal(t.state(), 'one-.x two+x three-.')
  assert.deepEqual(t.marked(), ['two'])
  // The last range of a step marks the step.
  t.change('mark', 'one')
  assert.equal(t.state(), 'one+xx two+x three-.')
  assert.deepEqual(t.marked().sort(), ['one', 'two'])
  const again = cli(t.store, ['answer', t.id], {
    ...{ do: 'range-mark', diff: t.now().diff, file: 'a.txt', rows: first.rows },
  })
  assert.equal(again.out, 'nothing to change\n')

  // Taken from one step, it is taken from each that has it.
  t.change('unmark', 'one', 1)
  assert.equal(t.state(), 'one-x. two-. three-.')
  assert.deepEqual(t.marked(), [])
  t.change('unmark', 'one', 0)
  assert.deepEqual([t.feedback().ranges, t.feedback().reviewed], [undefined, {}])
})

test('marking a step marks its ranges, and changes no other step', () => {
  const t = ranged()
  const { diff } = t.now()
  t.answer({ do: 'mark', flow: 'f', step: 'one', diff })
  assert.deepEqual(t.marked(), ['one'])
  // `two` has no range left, for a page that counts by ranges.
  assert.equal(t.state(), 'one+xx two+x three-.')
  t.answer({ do: 'mark', flow: 'f', step: 'two', diff })
  // `two` is still marked, so the range it shares stays.
  t.answer({ do: 'unmark', flow: 'f', step: 'one' })
  assert.deepEqual(t.marked(), ['two'])
  assert.equal(t.state(), 'one-.x two+x three-.')
  t.answer({ do: 'unmark', flow: 'f', step: 'two' })
  assert.deepEqual([t.feedback().ranges, t.feedback().reviewed], [undefined, {}])
})

test('a step with no range, or with an outdated one, counts by its own mark', () => {
  const t = ranged({ none: [], both: [at(2), at(6)] })
  assert.equal(t.state(), 'none- both-..')
  t.answer({ do: 'mark', flow: 'f', step: 'none', diff: t.now().diff })
  assert.equal(t.state(), 'none+ both-..')
  t.r.write('a.txt', file({ ...t.code, 6: 'sixth again' }))
  t.refresh()
  assert.equal(t.state(), 'none+ both-.')
  t.change('mark', 'both')
  assert.equal(t.state(), 'none+ both-x')
  assert.deepEqual(t.marked(), ['none'])
})

for (const how of ['refresh', 'update'])
  test(`${how}: a mark follows its code, and one whose code changed does not count`, () => {
    const t = ranged()
    const first = t.now().diff
    t.change('mark', 'one', 0)
    t.change('mark', 'one', 1)
    t.change('mark', 'three')
    assert.equal(t.state(), 'one+xx two+x three+x')
    // A line above, and line 6 edited again.
    const moved = (sixth: string) => `a new first line\n${file({ ...t.code, 6: sixth })}`
    t.r.write('a.txt', moved('sixth again'))
    const now = { one: [at(3), at(7)], two: [at(6, 8)], three: [at(11)] }
    const bring = () => (how === 'refresh' ? t.refresh() : t.update(now))
    bring()
    // An update has the agent's references for the new code; a refresh leaves the old one out.
    const states = {
      refresh: ['one-x two- three+x', 'one+xx two+x three+x'],
      update: ['one-x. two-. three+x', 'one+xx two+x three+x'],
    }[how]!
    assert.equal(t.state(), states[0])
    assert.deepEqual(t.of('one').ranges[0].lines, [3, 3])
    assert.deepEqual(t.marked(), ['three'])
    const { earlier } = t.ranges()
    assert.deepEqual(
      earlier.map((m: any) => [m.diff, m.file, m.side, m.lines]),
      [[first, 'a.txt', 'new', [6, 6]]],
    )
    assert.ok(diffsOf(t.store, t.id).includes(first))
    // Undone, the code is the one that was reviewed.
    t.r.write('a.txt', moved(t.code[6]))
    bring()
    assert.equal(t.state(), states[1])
    assert.deepEqual(t.ranges().earlier, [])
  })

test('new lines inside or at the edge of a range take its mark', () => {
  const edits: Record<number, string | null>[] = [
    { 3: 'third\nand one more' },
    // Deleted right below: the range now takes the deleted line too.
    { 4: null },
  ]
  for (const edited of edits) {
    const r = new Repo().write('b.txt', file({}))
    r.commit()
    const code = { 2: 'second changed', 3: 'third changed' }
    r.write('b.txt', file(code))
    const t = review(r, [at(2, 3, 'b.txt')])
    const state = () => JSON.parse(cli(t.store, ['ranges', t.id]).out).flows[0].steps[0]
    const { rows } = state().ranges[0]
    t.answer({ do: 'range-mark', diff: t.now().diff, file: 'b.txt', rows })
    assert.equal(state().reviewed, true)
    const lines = LINES.flatMap((line, i) => {
      const now = { ...code, ...edited }[i + 1]
      return now === null ? [] : [now ?? line]
    })
    r.write('b.txt', text(...lines))
    t.refresh()
    assert.equal(state().reviewed, false, JSON.stringify(edited))
  }
})

test('the ranges of a step keep their marks when its lines are no changes any more', () => {
  const r = new Repo().write('a.txt', file({})).write('b.txt', 'b\n')
  r.commit()
  r.git('checkout', '-q', '-b', 'work')
  const added = file({ 6: `one line more\n${LINES[5]}` })
  r.write('a.txt', added).write('b.txt', 'mine\n')
  r.commit()
  const t = review(r, [at(5, 7)], '--base', 'main')
  t.answer({ do: 'mark', flow: 'f', step: 's', diff: t.now().diff })
  r.git('checkout', '-q', 'main')
  r.write('a.txt', added).commit()
  r.git('checkout', '-q', 'work')
  r.git('merge', '-q', '-m', 'merge', 'main')
  t.refresh()
  const [step] = JSON.parse(cli(t.store, ['ranges', t.id]).out).flows[0].steps
  assert.deepEqual([step.reviewed, step.ranges[0].lines], [true, [5, 7]])
  assert.equal(t.feedback().reviewed.f.s.diff, t.now().diff)
})

test('a range that an update adds to a marked step is not reviewed, now or after a refresh', () => {
  const t = ranged({ one: [at(2)] })
  t.answer({ do: 'mark', flow: 'f', step: 'one', diff: t.now().diff })
  t.update({ one: [at(2), at(6)] })
  assert.equal(t.state(), 'one-x.')
  t.r.write('a.txt', `top\n${file(t.code)}`)
  t.refresh()
  assert.equal(t.state(), 'one-x.')
  // The mark on the step itself stays, as the plugin's pages show it.
  assert.deepEqual(t.marked(), ['one'])
})

test('a mark made on an earlier diff goes where its code is, or stays on that diff', () => {
  const t = ranged()
  const { diff } = t.now()
  const [first, second] = t.of('one').ranges
  t.r.write('a.txt', `top\n${file({ ...t.code, 6: 'sixth again' })}`)
  t.refresh()
  t.answer({ do: 'range-mark', diff, file: 'a.txt', rows: first.rows })
  t.answer({ do: 'range-mark', diff, file: 'a.txt', rows: second.rows })
  assert.deepEqual(
    t.feedback().ranges.map((m: any) => m.diff),
    [t.now().diff, diff],
  )
  t.answer({ do: 'range-unmark', diff, file: 'a.txt', rows: second.rows })
  t.answer({ do: 'range-unmark', diff, file: 'a.txt', rows: first.rows })
  assert.equal(t.feedback().ranges, undefined)
})

test('marks on earlier code go once all ranges of the file are marked on the present one', () => {
  const t = ranged({ one: [at(2), at(6)] })
  t.answer({ do: 'mark', flow: 'f', step: 'one', diff: t.now().diff })
  t.r.write('a.txt', file({ ...t.code, 2: 'second again' }))
  t.update({ one: [at(2), at(6)] })
  assert.equal(t.feedback().ranges.length, 2)
  assert.equal(t.ranges().earlier.length, 1)
  t.change('mark', 'one', 0)
  assert.equal(t.state(), 'one+xx')
  assert.deepEqual(t.ranges().earlier, [])
})

test('a mark that lost its step brings no file into the diff', () => {
  const r = new Repo().write('a.txt', file({})).write('same.txt', file({}))
  r.commit()
  const t = review(r.write('a.txt', file({ 2: 'x' })), [at(3, 4, 'same.txt')])
  t.answer({ do: 'mark', flow: 'f', step: 's', diff: t.now().diff })
  save(t.store, r.dir, reviewOf([at(2)]), '--update', t.id)
  assert.deepEqual(
    t.now().files.map((f: { path: string }) => f.path),
    ['a.txt'],
  )
  assert.equal(t.feedback().ranges.length, 1)
  save(t.store, r.dir, reviewOf([at(3, 4, 'same.txt')]), '--update', t.id)
  assert.equal(JSON.parse(cli(t.store, ['ranges', t.id]).out).flows[0].steps[0].reviewed, true)
})

test('rows that are no range of a step are refused, and malformed marks are named', () => {
  const t = ranged()
  const { diff } = t.now()
  const rows = rowsOf(t.store, t.id, 'a.txt').length
  const refused = (change: object, said: RegExp) => {
    const before = t.feedback()
    const done = cli(t.store, ['answer', t.id], {
      do: 'range-mark',
      diff,
      file: 'a.txt',
      ...change,
    })
    assert.equal(done.code, 1, done.out)
    assert.match(done.err, said)
    assert.deepEqual(t.feedback(), before)
  }
  refused({ rows: [0, 0] }, /no step has a range at rows \[0, 0\] of a\.txt/)
  refused({ rows: [0, rows] }, /"rows" must be/)
  refused({ rows: [0, 0], file: 'b.txt' }, /no file b\.txt/)
  refused({ rows: [0, 0], diff: '0'.repeat(16) }, /no such diff/)
  refused({ rows: [0, 0], step: 'one' }, /unknown field "step"/)
  rewrite(t.store, 'feedback', t.id, { format: 1, ranges: [{ diff, file: 'a.txt', rows: [1] }] })
  assert.match(cli(t.store, ['ranges', t.id]).err, /range mark number 1 is malformed/)
})
