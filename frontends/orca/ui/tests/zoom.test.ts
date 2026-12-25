import { assert, test } from 'orca/testing'
import {
  bring,
  bringMost,
  carry,
  fit,
  home,
  limits,
  moveBy,
  scrollBy,
  stop,
  zoomTo,
  type Frame,
  type Place,
  type Rect,
} from '../zoom'

const corner = { width: 106, height: 40 }
/** A chart longer than its box, and one that fits. */
const tall: Frame = { box: { width: 440, height: 300 }, chart: { width: 200, height: 800 }, corner }
const small: Frame = { ...tall, chart: { width: 200, height: 100 } }
const wide: Frame = { ...tall, chart: { width: 600, height: 800 } }
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)

/** Where `r` is in the box, and whether that is in view and clear of the buttons. */
function shown(f: Frame, p: Place, r: Rect): boolean {
  const left = p.x + r.x * p.scale
  const top = p.y + r.y * p.scale
  const right = left + r.width * p.scale
  const bottom = top + r.height * p.scale
  const { width, height } = f.box
  return (
    left >= 0 &&
    top >= 0 &&
    right <= width &&
    bottom <= height &&
    (right <= width - corner.width || bottom <= height - corner.height)
  )
}

test('a flow starts at the size it is laid out for, from its top', () => {
  assert.deepEqual(home(tall), { x: 120, y: 16, scale: 1 })
  assert.deepEqual(home(wide), { x: 12, y: 16, scale: 1 })
})

test('the wheel stops at the ends of the chart, clear of the buttons', () => {
  const end = scrollBy(tall, home(tall), 50, -9999)
  assert.deepEqual(end, { x: 120, y: 300 - 40 - 16 - 800, scale: 1 })
  assert.equal(scrollBy(tall, end, 0, 9999).y, 16)
  assert.equal(scrollBy(wide, home(wide), -9999, 0).x, 440 - 12 - 600)
  assert.deepEqual(scrollBy(small, home(small), 30, 30), home(small))
})

test('a chart dragged past its ends only scrolls back', () => {
  const off = moveBy(small, home(small), 60, 90)
  assert.deepEqual(off, { x: 180, y: 106, scale: 1 })
  assert.deepEqual(scrollBy(small, off, 10, 10), off)
  assert.equal(scrollBy(small, off, 0, -9999).y, 16)
})

test('some of the chart stays in the box, however far it is dragged', () => {
  for (const f of [tall, small, wide])
    for (const way of [1, -1]) {
      const p = moveBy(f, home(f), way * 1e5, way * 1e5)
      assert.ok(p.x < f.box.width && p.x + f.chart.width > 0)
      assert.ok(p.y < f.box.height && p.y + f.chart.height > 0)
    }
})

test('zooming leaves what is under the pointer in its place', () => {
  const p = scrollBy(wide, home(wide), -40, -200)
  const at = { x: 130, y: 90 }
  const next = zoomTo(wide, p, 1.4, at)
  near((at.x - next.x) / next.scale, (at.x - p.x) / p.scale)
  near((at.y - next.y) / next.scale, (at.y - p.y) / p.scale)
  assert.equal(next.scale, 1.4)
})

test('the scale has limits, and the smallest one still fits the chart', () => {
  const at = { x: 0, y: 0 }
  assert.deepEqual(limits(small), [0.5, 2])
  assert.equal(limits(tall)[0], fit(tall).scale)
  assert.equal(zoomTo(small, home(small), 99, at).scale, 2)
  assert.equal(zoomTo(small, home(small), 0.01, at).scale, 0.5)
})

test('the buttons go from stop to stop, and to no more at a limit', () => {
  const walk = (f: Frame, way: 1 | -1) => {
    const all: number[] = []
    for (let s: number | null = 1; (s = stop(f, s, way)) !== null;) all.push(s)
    return all
  }
  assert.deepEqual(walk(small, 1), [1.25, 1.5, 2])
  assert.deepEqual(walk(small, -1), [0.8, 0.65, 0.5])
  assert.deepEqual(walk(tall, -1), [0.8, 0.65, 0.5, fit(tall).scale])
  assert.equal(stop(small, 1.1, -1), 1)
})

test('fit shows the whole chart clear of the buttons, and never enlarges it', () => {
  for (const f of [tall, small, wide, { ...wide, chart: { width: 600, height: 90 } }]) {
    const p = fit(f)
    assert.ok(p.scale <= 1)
    assert.ok(shown(f, p, { x: 0, y: 0, ...f.chart }), JSON.stringify(p))
  }
  assert.deepEqual(fit(small), { x: 120, y: 100, scale: 1 })
})

test('a step in view stays where it is, and another one is brought clear of the buttons', () => {
  const step = (y: number, x = 20): Rect => ({ x, y, width: 160, height: 56 })
  assert.deepEqual(bring(tall, home(tall), step(100)), home(tall))
  for (const box of [tall.box, { width: 280, height: 112 }, { width: 600, height: 120 }])
    for (const f of [tall, wide].map((x) => ({ ...x, box })))
      for (const scale of [0.5, 1])
        for (const y of [0, 100, 400, 744])
          for (const x of [20, f.chart.width - 160]) {
            const p = bring(f, { ...home(f), scale }, step(y, x))
            assert.ok(shown(f, p, step(y, x)), JSON.stringify({ box, scale, x, y, p }))
            assert.deepEqual(bring(f, p, step(y, x)), p)
          }
})

test('a step larger than the box shows its start', () => {
  const f = { ...tall, box: { width: 280, height: 112 } }
  const p = bring(f, { ...home(f), scale: 2 }, { x: 20, y: 400, width: 160, height: 56 })
  assert.deepEqual([p.x + 40, p.y + 800], [8, 8])
})

test('of several boxes as many come into view as fit: all, the first, or a part of it', () => {
  const box = (y: number, height = 100): Rect => ({ x: 20, y, width: 120, height })
  const both = bringMost(tall, home(tall), [box(400), box(520)])
  assert.ok(shown(tall, both, box(400)) && shown(tall, both, box(520)))
  assert.deepEqual(bringMost(tall, both, [box(400), box(520)]), both)
  const first = bringMost(tall, home(tall), [box(300), box(700)])
  assert.ok(shown(tall, first, box(300)) && !shown(tall, first, box(700)))
  const line = { x: 20, y: 640, width: 120, height: 20 }
  const part = bringMost(tall, home(tall), [box(300, 400)], line)
  assert.ok(shown(tall, part, line))
  assert.deepEqual(bringMost(tall, part, [box(300, 400)], line), part)
  assert.equal(bringMost(tall, home(tall), [box(300, 400)]).y, 8 - 300)
})

test('a new width keeps the chart in the middle, or what was there', () => {
  const box = { width: 300, height: 300 }
  assert.deepEqual(carry(tall, { ...tall, box }, home(tall)), { x: 50, y: 16, scale: 1 })
  // Dragged 60 to the right, it stays 60 right of the middle.
  assert.equal(carry(small, { ...small, box }, moveBy(small, home(small), 60, 0)).x, 110)
  // One that did not fit is in the middle once it does.
  const roomy = { ...wide, box: { width: 800, height: 300 } }
  assert.equal(carry(wide, roomy, home(wide)).x, 100)
})

test('a new height keeps the top of what is in view and the scale', () => {
  const p = zoomTo(tall, scrollBy(tall, home(tall), 0, -300), 1.5, { x: 220, y: 100 })
  const next = carry(tall, { ...tall, box: { width: 440, height: 200 } }, p)
  near(next.x, p.x)
  assert.deepEqual([next.y, next.scale], [p.y, 1.5])
})
