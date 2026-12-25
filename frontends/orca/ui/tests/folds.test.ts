// What is open in the Overview and Tests tabs (frontends/orca/ui/folds.ts).
import { assert, test } from 'orca/testing'
import type { Requirement, RequirementStatus, TestEntry, TestResult } from '../../src/protocol'
import { createFolds, inOrder, nextTest } from '../folds'

const req = (id: string, status: RequirementStatus): Requirement => ({
  id,
  title: id,
  status,
  flows: [],
})
const tests = ['a', 'b', 'c'].map((id) => ({ id }))
const results = (of: Record<string, TestResult>): Record<string, TestEntry> =>
  Object.fromEntries(
    Object.entries(of).map(([id, result]) => [id, { result, note: '', diff: 'd', updated: '' }]),
  )
const on = (id = 'one') => {
  const folds = createFolds()
  folds.show(id)
  return folds
}

test('requirements go missing, partial, then the rest, each in the order of the review', () => {
  const all = [
    req('1', 'covered'),
    req('2', 'partial'),
    req('3', 'later'),
    req('4', 'missing'),
    req('5', 'covered'),
    req('6', 'partial'),
    req('7', 'missing'),
  ]
  assert.equal(
    inOrder(all)
      .map((r) => r.id)
      .join(''),
    '4726135',
  )
})

test('missing and partial requirements start open, and each one opens and folds on its own', () => {
  const folds = on()
  const states = (['missing', 'partial', 'covered', 'later'] as const).map((s) => req(s, s))
  assert.deepEqual(states.map(folds.isOpen), [true, true, false, false])
  assert.equal(folds.toggle(states[0]), false)
  assert.equal(folds.toggle(states[2]), true)
  assert.deepEqual(states.map(folds.isOpen), [false, true, true, false])
})

test('what the reader opened stays through an update, and another review starts fresh', () => {
  const folds = on()
  folds.toggle(req('1', 'covered'))
  folds.toggle(req('2', 'missing'))
  folds.toggleTest('b')
  folds.show('one')
  assert.equal(folds.isOpen(req('1', 'covered')), true)
  assert.equal(folds.isOpen(req('2', 'partial')), false)
  assert.equal(folds.openTest(tests, {}), 'b')
  folds.show('two')
  assert.equal(folds.isOpen(req('1', 'covered')), false)
  assert.equal(folds.isOpen(req('2', 'partial')), true)
  assert.equal(folds.openTest(tests, {}), 'a')
})

test('the first test with no result starts open, and none when each has one', () => {
  assert.equal(on().openTest(tests, results({ a: 'pass' })), 'b')
  // A note without a result is not a result.
  assert.equal(on().openTest(tests, results({ a: null })), 'a')
  assert.equal(on().openTest(tests, results({ a: 'pass', b: 'fail', c: 'pass' })), null)
})

test('a result set elsewhere leaves the open test open', () => {
  const folds = on()
  assert.equal(folds.openTest(tests, {}), 'a')
  assert.equal(folds.openTest(tests, results({ a: 'pass' })), 'a')
})

test('one test is open at a time, and it can be folded', () => {
  const folds = on()
  folds.openTest(tests, {})
  folds.toggleTest('c')
  assert.equal(folds.openTest(tests, {}), 'c')
  folds.toggleTest('c')
  assert.equal(folds.openTest(tests, {}), null)
})

test('a pass opens the next test with no result, from the top again after the last', () => {
  assert.equal(nextTest(tests, {}, 'a'), 'b')
  assert.equal(nextTest(tests, results({ b: 'fail' }), 'a'), 'c')
  assert.equal(nextTest(tests, results({ b: 'pass' }), 'c'), 'a')
  assert.equal(nextTest(tests, results({ a: 'pass', b: 'pass' }), 'c'), null)
  const folds = on()
  folds.openTest(tests, {})
  assert.equal(folds.passed(tests, {}, 'a'), 'b')
  assert.equal(folds.openTest(tests, results({ a: 'pass' })), 'b')
})

test('the last pass leaves its test open', () => {
  const folds = on()
  const rest = results({ a: 'pass', b: 'pass' })
  assert.equal(folds.openTest(tests, rest), 'c')
  assert.equal(folds.passed(tests, rest, 'c'), null)
  assert.equal(folds.openTest(tests, results({ a: 'pass', b: 'pass', c: 'pass' })), 'c')
})

test('an open test stays open when it leaves the review with a result, and folds with none', () => {
  const folds = on()
  folds.openTest(tests, {})
  assert.equal(folds.openTest(tests.slice(1), results({ a: 'fail' })), 'a')
  assert.equal(folds.openTest(tests.slice(1), {}), null)
})
