// Where a chart sits in its box and how large: moving it, zooming about a point, fitting it, and
// bringing a step into view. Pure arithmetic, so the tests run it in Node; frontends/orca/ui/chart.ts
// puts it on the page.
import type { Point, Size } from './layout'

/** The chart's top left corner in its box, and its scale. */
export type Place = { x: number; y: number; scale: number }
/** `chart` is its size at scale 1. `corner` is the part of the box, at its bottom right, that the
 * floating buttons take. */
export type Frame = { box: Size; chart: Size; corner: Size }
export type Rect = Point & Size

/** Between the chart and the edges of its box. A chart is laid out for the width this leaves. */
export const EDGE = { x: 12, y: 16 }
/** Around a step in view: its badges reach out of it. */
const AROUND = 8
/** How much of the chart stays in the box, however far it is dragged. */
const HELD = 48
/** What the buttons zoom to. Fit can go below the first one. */
const STOPS = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 2]
/** Of the scale: what rounding can leave between two that are the same. */
const SAME = 0.001

type Range = [least: number, most: number]
const clamp = (n: number, [least, most]: Range) => Math.min(Math.max(n, least), most)
const scaled = ({ chart }: Frame, scale: number): Size => ({
  width: chart.width * scale,
  height: chart.height * scale,
})

/** The scale that shows the whole chart clear of the buttons, never larger than it is laid out, and
 * the part of the box it then takes. */
function fitting({ box, chart, corner }: Frame): { scale: number; area: Size } {
  const areas: Size[] = [
    { width: box.width, height: box.height - corner.height },
    { width: box.width - corner.width, height: box.height },
  ]
  const [over, beside] = areas.map((area) => ({
    area,
    scale: Math.min(
      1,
      Math.max(area.width - 2 * EDGE.x, 1) / (chart.width || 1),
      Math.max(area.height - 2 * EDGE.y, 1) / (chart.height || 1),
    ),
  }))
  return beside.scale > over.scale ? beside : over
}

/** The scales a chart can have: a long one goes as small as it takes to fit. */
export const limits = (f: Frame): Range => [
  Math.min(STOPS[0], fitting(f).scale),
  STOPS[STOPS.length - 1],
]

/** Where scrolling stops: at the chart's ends. A chart that fits stays in the middle, at the top. */
function scrollRange(f: Frame, scale: number): { x: Range; y: Range } {
  const { width, height } = scaled(f, scale)
  const middle = (f.box.width - width) / 2
  return {
    x: middle >= EDGE.x ? [middle, middle] : [f.box.width - EDGE.x - width, EDGE.x],
    y: [Math.min(EDGE.y, f.box.height - f.corner.height - EDGE.y - height), EDGE.y],
  }
}

/** `p` with some of the chart still in the box. */
function held(f: Frame, p: Place): Place {
  const { width, height } = scaled(f, p.scale)
  const x = Math.min(HELD, width)
  const y = Math.min(HELD, height)
  return {
    x: clamp(p.x, [x - width, f.box.width - x]),
    y: clamp(p.y, [y - height, f.box.height - y]),
    scale: p.scale,
  }
}

/** Where a flow starts: at the size it is laid out for, from its top. */
export const home = (f: Frame): Place => ({
  x: scrollRange(f, 1).x[1],
  y: EDGE.y,
  scale: 1,
})

/** Dragged: past the chart's ends too, so any step can be moved clear of the buttons. */
export const moveBy = (f: Frame, p: Place, dx: number, dy: number): Place =>
  held(f, { ...p, x: p.x + dx, y: p.y + dy })

/** Scrolled: up to the chart's ends. One that was dragged past them only comes back. */
export function scrollBy(f: Frame, p: Place, dx: number, dy: number): Place {
  const { x, y } = scrollRange(f, p.scale)
  const reach = ([least, most]: Range, now: number): Range => [
    Math.min(least, now),
    Math.max(most, now),
  ]
  return { x: clamp(p.x + dx, reach(x, p.x)), y: clamp(p.y + dy, reach(y, p.y)), scale: p.scale }
}

/** Zooms with what is under `at` staying there. */
export function zoomTo(f: Frame, p: Place, scale: number, at: Point): Place {
  const [least, most] = limits(f)
  // A box that shrank or grew can leave the scale outside the limits: zooming only brings it back.
  const next = clamp(scale, [Math.min(least, p.scale), Math.max(most, p.scale)])
  const by = next / p.scale
  return held(f, { x: at.x - (at.x - p.x) * by, y: at.y - (at.y - p.y) * by, scale: next })
}

/** The next scale up or down, or null at the limit. */
export function stop(f: Frame, scale: number, way: 1 | -1): number | null {
  const [least, most] = limits(f)
  if (way > 0 ? scale >= most - SAME : scale <= least + SAME) return null
  return way > 0
    ? (STOPS.find((s) => s > scale + SAME) ?? most)
    : (STOPS.filter((s) => s < scale - SAME && s >= least).pop() ?? least)
}

/** The whole chart in view, clear of the buttons. */
export function fit(f: Frame): Place {
  const { scale, area } = fitting(f)
  const { width, height } = scaled(f, scale)
  return {
    x: Math.min((f.box.width - width) / 2, area.width - EDGE.x - width),
    y: Math.min((f.box.height - height) / 2, area.height - EDGE.y - height),
    scale,
  }
}

/** The same place after the box or the chart changed its size. The chart keeps its scale and its top,
 * and what was in the middle of the box from side to side; one that was not dragged past its ends is
 * not left past the new ones. */
export function carry(was: Frame, now: Frame, p: Place): Place {
  const before = scrollRange(was, p.scale)
  const after = scrollRange(now, p.scale)
  const within = (n: number, [least, most]: Range) => n >= least - 1 && n <= most + 1
  const part = (was.box.width / 2 - p.x) / (was.chart.width || 1)
  const x = now.box.width / 2 - part * now.chart.width
  return held(now, {
    x: within(p.x, before.x) ? clamp(x, after.x) : x,
    y: within(p.y, before.y) ? clamp(p.y, after.y) : p.y,
    scale: p.scale,
  })
}

/** Moves the chart so that `step`, given at scale 1, is in view and clear of the buttons. It does not
 * move when the step already is. */
export function bring(f: Frame, p: Place, step: Rect): Place {
  const { box, corner } = f
  const width = step.width * p.scale + 2 * AROUND
  const height = step.height * p.scale + 2 * AROUND
  const at = (q: Place) => ({
    x: q.x + step.x * p.scale - AROUND,
    y: q.y + step.y * p.scale - AROUND,
  })
  const inside = (start: number, size: number, room: number) =>
    start >= -0.5 && start + size <= room + 0.5
  const clear = (q: Place) => {
    const { x, y } = at(q)
    const beside = x + width <= box.width - corner.width + 0.5
    const over = y + height <= box.height - corner.height + 0.5
    return inside(x, width, box.width) && inside(y, height, box.height) && (beside || over)
  }
  /** To the middle of `area`, on each axis the step is out of it. One that does not fit shows its start. */
  const into = (area: Size): Place => {
    const { x, y } = at(p)
    const by = (start: number, size: number, room: number) =>
      inside(start, size, room) ? 0 : Math.max((room - size) / 2, 0) - start
    return {
      ...p,
      x: p.x + by(x, width, area.width),
      y: p.y + by(y, height, area.height),
    }
  }
  const scrolled = (q: Place) => scrollBy(f, p, q.x - p.x, q.y - p.y)
  const over = into({ width: box.width, height: box.height - corner.height })
  const beside = into({ width: box.width - corner.width, height: box.height })
  const tries = [p, scrolled(into(box)), scrolled(over), over, beside]
  return tries.find(clear) ?? over
}

/** The smallest part of the chart that holds all of `rects`, of which there is one at least. */
export function around(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  }
}

/** Brings into view as much of `rects` as fits: all of them, or the first, or, when that does not fit
 * either, `part` of it. */
export function bringMost(f: Frame, p: Place, rects: readonly Rect[], part?: Rect): Place {
  const { box, corner } = f
  const fits = (r: Rect) => {
    const width = r.width * p.scale + 2 * AROUND
    const height = r.height * p.scale + 2 * AROUND
    return (
      (width <= box.width && height <= box.height - corner.height) ||
      (width <= box.width - corner.width && height <= box.height)
    )
  }
  const [first] = rects
  return bring(f, p, [around(rects), first].find(fits) ?? part ?? first)
}
