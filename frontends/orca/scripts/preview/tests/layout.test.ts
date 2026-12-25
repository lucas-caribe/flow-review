// The preview's layout rules (frontends/orca/scripts/preview/layout.ts), on hand-made measurements.
import { assert, test } from 'orca/testing'
import {
  iconProblems,
  layoutProblems,
  OFF_CENTER,
  type Box,
  type IconBeside,
  type Measurements,
} from '../layout'

const box = (over: Partial<Box> = {}): Box => ({
  name: 'div.x',
  left: 10,
  right: 100,
  width: 90,
  height: 20,
  visibility: 'visible',
  overflowX: 'visible',
  overflowY: 'visible',
  scrollWidth: 90,
  clientWidth: 90,
  offsetWidth: 90,
  borderLeft: 0,
  borderRight: 0,
  paddingLeft: 0,
  paddingRight: 0,
  scroller: false,
  inScroller: false,
  fullWidth: false,
  ...over,
})

const page = (boxes: Box[], scrollWidth = 400): Measurements => ({
  viewportWidth: 400,
  page: { scrollWidth, clientWidth: 400 },
  boxes,
})

test('a page that fits has no problems', () => {
  assert.deepEqual(layoutProblems(page([box()])), [])
})

test('a page that scrolls sideways is reported, a pixel of rounding is not', () => {
  assert.deepEqual(layoutProblems(page([], 401)), [])
  assert.deepEqual(layoutProblems(page([], 450)), [
    'page: scrolls sideways, 50px wider than the window',
  ])
})

test('an element that scrolls sideways is reported unless it is a scroller by design', () => {
  const wide = { overflowX: 'auto', scrollWidth: 300 }
  assert.deepEqual(layoutProblems(page([box({ name: 'div.list', ...wide })])), [
    'div.list: scrolls sideways, content 210px wider than its box',
  ])
  assert.deepEqual(layoutProblems(page([box({ ...wide, scroller: true })])), [])
  assert.deepEqual(layoutProblems(page([box({ ...wide, inScroller: true })])), [])
})

test('an element past either edge is reported, unless hidden, empty or in a scroller', () => {
  assert.deepEqual(layoutProblems(page([box({ name: 'span.a', left: -20 })])), [
    'span.a: reaches 20px past the left edge',
  ])
  assert.deepEqual(layoutProblems(page([box({ name: 'span.b', right: 460 })])), [
    'span.b: reaches 60px past the right edge',
  ])
  assert.deepEqual(layoutProblems(page([box({ right: 460, visibility: 'hidden' })])), [])
  assert.deepEqual(layoutProblems(page([box({ right: 460, width: 0 })])), [])
  assert.deepEqual(layoutProblems(page([box({ right: 460, inScroller: true })])), [])
})

test('a vertical scroller with uneven insets is reported', () => {
  const body = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
    paddingLeft: 20,
    paddingRight: 20,
  }
  assert.deepEqual(layoutProblems(page([box({ name: 'div.dlg-body', ...body })])), [
    'div.dlg-body: content 20px from the left edge, 30px from the right',
  ])
})

test('even insets, no gutter or a border-only difference are fine', () => {
  const even = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
    paddingLeft: 20,
    paddingRight: 10,
  }
  assert.deepEqual(layoutProblems(page([box(even)])), [])
  const none = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 400,
    paddingLeft: 20,
    paddingRight: 0,
  }
  assert.deepEqual(layoutProblems(page([box(none)])), [])
  const bordered = { ...none, offsetWidth: 402, borderLeft: 1, borderRight: 1 }
  assert.deepEqual(layoutProblems(page([box(bordered)])), [])
})

test('a sideways scroller by design is not checked for even insets', () => {
  const both = {
    name: 'main#body',
    overflowX: 'auto',
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
  }
  assert.deepEqual(layoutProblems(page([box(both)])), [
    'main#body: content 0px from the left edge, 10px from the right',
  ])
  assert.deepEqual(layoutProblems(page([box({ ...both, scroller: true })])), [])
  assert.deepEqual(layoutProblems(page([box({ ...both, fullWidth: true })])), [])
})

const icon = (over: Partial<IconBeside> = {}): IconBeside => ({
  name: 'button.btn > svg.i',
  text: 'Send',
  offset: 0,
  wraps: false,
  alone: false,
  matches: [],
  ...over,
})

test('an icon within half a pixel of the middle of the capitals is fine', () => {
  assert.deepEqual(iconProblems([icon(), icon({ offset: 0.5 }), icon({ offset: -0.5 })]), [])
})

test('an icon further off is reported, with its side and distance', () => {
  assert.deepEqual(iconProblems([icon({ offset: 0.923 }), icon({ offset: -1.31 })]), [
    'button.btn > svg.i: 0.92px below the middle of the capitals of \u201cSend\u201d',
    'button.btn > svg.i: 1.31px above the middle of the capitals of \u201cSend\u201d',
  ])
})

test('an exception excuses only an icon it matches, while its condition holds', () => {
  for (const { selector, when } of OFF_CENTER) {
    const off = { offset: 8, matches: [selector] }
    const holds = when ? { [when]: true } : {}
    assert.deepEqual(iconProblems([icon({ ...off, ...holds })]), [])
    assert.equal(iconProblems([icon(off)]).length, when ? 1 : 0)
    assert.equal(iconProblems([icon({ offset: 8, ...holds })]).length, 1)
  }
})

test('an icon with no text beside it is reported against the middle of its control', () => {
  const lone = { name: 'button.icon-btn > svg.i', text: '', alone: true }
  assert.deepEqual(iconProblems([icon({ ...lone, offset: 0.5 })]), [])
  assert.deepEqual(iconProblems([icon({ ...lone, offset: -1.04 })]), [
    'button.icon-btn > svg.i: 1.04px above the middle of its control',
  ])
})
