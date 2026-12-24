// Lays a flow's steps out in rows, each below the steps that lead to it. An edge that goes back to
// an earlier step (a loop) runs along the right side, and so does one that goes around steps. The
// labels of those lines sit right of them, where they cover no step and no other label. An edge that
// runs between the steps of the rows it passes has its label on it, in the space between two rows.
// Labels of lines between the same two rows sit on the middle of their line, or are spread along the
// lines where they would cover each other.
import type { Edge, Flow } from '../src/protocol'

export const NODE = { width: 160, height: 56, gapX: 20, gapY: 44 }
/** Between the end of a line and the step below, for the arrow's tip. */
const ARROW = 2
/** Room on the right for the edges that go back. */
const LOOP = 36

export type Point = { x: number; y: number }
/** `at` is the middle of the label. A line along the right side has `side`, the size of its label's
 * box, and `at` is then the middle of the box's left edge. `max` is the widest a label on its line
 * gets, where it has less room than usual. */
export type Line = {
  from: string
  to: string
  path: string
  label: string
  at: Point
  side?: Size
  max?: number
}
export type Size = { width: number; height: number }
export type Chart = {
  width: number
  height: number
  node: number
  at: Map<string, Point>
  lines: Line[]
}

/** The widths a step can have. */
const WIDTHS = [200, 180, NODE.width, 144]

/** The widest a label on the right side gets, and the narrowest. */
const LABEL = { max: 100, min: 60 }
/** The lines a label wraps to, and their height, as `.edge-label.is-side` draws them. */
const LINES = 4
const LINE = 14
/** The box of a label centered on its line, on one line of text, as `.edge-label` draws it: the
 * widest it gets, and its height. */
const ON_LINE = { max: 120, height: 18 }
/** Between a label and its line, or what it has to stay clear of. */
const CLEAR = 4
/** The least of that between labels spread along their lines. */
const TIGHT = 2
/** The narrowest a label on its line gets. */
const NARROWEST = 48
/** How labels are spread, in the order tried: the space around them and the widest they get. */
const SPREADS = [
  { gap: CLEAR, max: ON_LINE.max },
  { gap: TIGHT, max: ON_LINE.max },
  ...[96, 72, NARROWEST].map((max) => ({ gap: TIGHT, max })),
]
/** How many of the best ways to place the labels so far are kept for each place of the last one. */
const KEPT = 4
/** Between the places tried for a label along its line, in height. */
const STRIDE = 3

/** A character's width in a label, rounded up from the font's, so that the box estimated from it is
 * never too small. */
function glyph(c: string): number {
  if (c === ' ') return 3.5
  if (/[ijlI.,:;'!|]/.test(c)) return 4
  if (/[frt()[\]{}"`/\\-]/.test(c)) return 5
  if (/[MW@%]/.test(c)) return 11.5
  if (/[mw]/.test(c)) return 10
  if (/[A-Z#&+=<>~^]/.test(c)) return 8.5
  return c > '~' ? 12 : 6.8
}
const widthOf = (text: string) => [...text].reduce((sum, c) => sum + glyph(c), 0)

/** The box of a label wrapped at its words, and inside a word too long for a line, in at most `max`
 * pixels. */
export function labelSize(label: string, max: number): Size {
  const room = max - 2 * CLEAR
  let lines = 1
  let line = 0
  let widest = 0
  for (const word of label.split(/\s+/).filter(Boolean)) {
    const n = widthOf(word)
    if (line && line + glyph(' ') + n <= room) line += glyph(' ') + n
    else {
      if (line) lines++
      line = 0
      if (n <= room) line = n
      else
        for (const c of word) {
          if (line + glyph(c) > room) {
            lines++
            widest = room
            line = 0
          }
          line += glyph(c)
        }
    }
    widest = Math.max(widest, line)
  }
  return {
    width: Math.min(max, Math.ceil(widest) + 2 * CLEAR),
    height: Math.min(LINES, lines) * LINE,
  }
}

/** Points along a path of `M`, `C` and `L` commands, a few pixels apart. */
function pointsOf(path: string): Point[] {
  const points: Point[] = []
  let from = { x: 0, y: 0 }
  for (const [, command, args] of path.matchAll(/([MCL])([^MCL]*)/g)) {
    const n = args.trim().split(/[ ,]+/).map(Number)
    const to = { x: n[n.length - 2], y: n[n.length - 1] }
    if (command !== 'M') {
      const [ax, ay, bx, by] =
        command === 'C'
          ? n
          : [
              from.x + (to.x - from.x) / 3,
              from.y + (to.y - from.y) / 3,
              to.x - (to.x - from.x) / 3,
              to.y - (to.y - from.y) / 3,
            ]
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 3) + 24
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const u = 1 - t
        points.push({
          x: u * u * u * from.x + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * to.x,
          y: u * u * u * from.y + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * to.y,
        })
      }
    }
    from = to
  }
  return points
}

type Box = Point & Size

/** Whether two boxes are less than `gap` apart. */
const meet = (a: Box, b: Box, gap: number) =>
  b.x < a.x + a.width + gap &&
  b.x + b.width + gap > a.x &&
  b.y < a.y + a.height + gap &&
  b.y + b.height + gap > a.y

/** Whether `box`, with the space around a label, meets one of `taken`. */
const covers = (box: Box, taken: readonly Box[], gap = CLEAR) =>
  taken.some((b) => meet(box, b, gap))

/** The height of a band of `Traces`. */
const BAND = 4

/** The points of all lines. They are kept in bands by their height, so that a box is compared only
 * with those near it. */
class Traces {
  readonly of: Point[][]
  /** The points in each band as plain numbers, which are quick to go through: x, y and the line. */
  private readonly bands: number[][] = []
  /** What `free` found. */
  private readonly known = new Map<Point, number>()

  constructor(lines: readonly Line[]) {
    this.of = lines.map((l) => pointsOf(l.path))
    this.of.forEach((points, line) => {
      for (const { x, y } of points) (this.bands[this.band(y)] ??= []).push(x, y, line)
    })
  }

  private band(y: number): number {
    return Math.max(0, Math.floor(y / BAND))
  }

  /** How far from `x` the nearest point of a line other than `own` is, between two heights. One
   * nearer than `enough` ends the search. */
  private nearest(x: number, top: number, bottom: number, own: number, enough: number): number {
    let least = Infinity
    const end = this.band(bottom)
    for (let i = this.band(top); i <= end; i++) {
      const band = this.bands[i] ?? []
      for (let n = 0; n < band.length; n += 3) {
        const off = Math.abs(band[n] - x)
        if (off < least && band[n + 1] >= top && band[n + 1] <= bottom && band[n + 2] !== own) {
          if (off < enough) return off
          least = off
        }
      }
    }
    return least
  }

  /** Whether a line other than `own` runs through the box. */
  cross(box: Box, own: number): boolean {
    const half = box.width / 2
    return this.nearest(box.x + half, box.y, box.y + box.height, own, half) < half
  }

  /** The width past which a label at `at`, a point of its line `own`, has another line through it. It
   * is kept, and only exact from `least` on, the narrowest the label gets. */
  free(at: Point, own: number, least: number): number {
    let free = this.known.get(at)
    if (free === undefined) {
      const half = ON_LINE.height / 2
      free = 2 * this.nearest(at.x, at.y - half, at.y + half, own, least / 2)
      this.known.set(at, free)
    }
    return free
  }
}

/** What a label that another line runs through costs, more than any distance from the middle. */
const CROSSED = 100_000

/** The width of a label centered on its line. */
const widthOn = (label: string) => Math.min(ON_LINE.max, Math.ceil(widthOf(label)) + 2 * CLEAR)

/** The box of a label `width` wide centered on its line at `p`. */
function boxOn(width: number, p: Point): Box {
  const height = ON_LINE.height
  return { x: p.x - width / 2, y: p.y - height / 2, width, height }
}

/** Moves the label of line `k` along it, to the place nearest the middle that is clear of the boxes
 * in `taken`, if it can where no other line runs through it, and adds its box. False when it is
 * clear nowhere. */
function placeOn(line: Line, k: number, traces: Traces, taken: Box[]): boolean {
  const middle = line.at.y
  const width = widthOn(line.label)
  let best: { cost: number; at: Point; box: Box } | null = null
  for (const at of [line.at, ...traces.of[k]]) {
    const off = Math.abs(at.y - middle)
    if (best && off >= best.cost) continue
    const box = boxOn(width, at)
    if (covers(box, taken)) continue
    const cost = off + (traces.cross(box, k) ? CROSSED : 0)
    if (!best || cost < best.cost) best = { cost, at, box }
  }
  if (!best) return false
  line.at = best.at
  taken.push(best.box)
  return true
}

/** A label on the middle of a line between two neighboring rows: its line, the line's place among all
 * of them, and its box. */
type Middle = { line: Line; k: number; box: Box }

/** Moves the labels in `middles` that cover each other along their lines, and leaves the others.
 * `taken` holds the boxes of all labels. */
function spread(middles: readonly Middle[], traces: Traces, taken: readonly Box[]): void {
  const gaps = new Map<number, Middle[]>()
  for (const m of middles) {
    const covered = middles.some((o) => o !== m && meet(m.box, o.box, 0))
    if (covered) gaps.set(m.line.at.y, [...(gaps.get(m.line.at.y) ?? []), m])
  }
  if (!gaps.size) return
  const moved = new Set([...gaps.values()].flat().map((m) => m.box))
  const still = taken.filter((b) => !moved.has(b))
  for (const [y, group] of gaps) {
    group.sort((a, b) => a.line.at.x - b.line.at.x)
    const near = still.filter((b) => Math.abs(b.y + b.height / 2 - y) < b.height / 2 + NODE.gapY)
    for (const { gap, max } of SPREADS) if (spreadIn(group, traces, near, gap, max)) break
  }
}

/** How far a label's middle can be, in height, from the middle between its two rows. */
const reachOf = (gap: number) => (NODE.gapY - ON_LINE.height) / 2 - gap

/** Whether the labels of `group` are too wide for the space their lines have, wherever they go. */
function tooWide(group: readonly Middle[], traces: Traces, gap: number, max: number): boolean {
  const ends = group.flatMap(({ k }) => [traces.of[k][0].x, traces.of[k].at(-1)!.x])
  const room = Math.max(...ends) - Math.min(...ends) + max + gap
  const stacked = 1 + Math.floor((2 * reachOf(gap)) / (ON_LINE.height + gap))
  return group.reduce((sum, m) => sum + Math.min(max, m.box.width) + gap, 0) > stacked * room
}

/** Places the labels of `group`, from left to right, at most `max` wide and `gap` from each other
 * and from `still`, with the fewest other lines through them and then the nearest to the middle of
 * their lines. Where there is room, a label is then wider. False when that needs narrower ones. */
function spreadIn(
  group: readonly Middle[],
  traces: Traces,
  still: readonly Box[],
  gap: number,
  max: number,
): boolean {
  if (max > NARROWEST && tooWide(group, traces, gap, max)) return false
  type Spot = { at: Point; box: Box }
  /** The places of the labels so far: the last one's, and those before it. */
  type Way = { cost: number; spot: Spot; before: Way | null }
  let ways: (Way | null)[] = [null]
  // The middle between the rows is ARROW / 2 below that of a line.
  const reach = reachOf(gap)
  for (const { line, k, box: full } of group) {
    const width = Math.min(max, full.width)
    const least = Math.min(NARROWEST, full.width)
    const clear = [line.at, ...traces.of[k]].filter(
      (at) =>
        Math.abs(at.y - line.at.y - ARROW / 2) <= reach && !covers(boxOn(width, at), still, gap),
    )
    // The middle, the first and the last of the clear places, and some between those.
    let last = -Infinity
    const some = clear.filter((at, i) => {
      if (at === line.at) return true
      if (at.y < last + STRIDE && i < clear.length - 1) return false
      last = at.y
      return true
    })
    const next: Way[] = []
    for (const at of some) {
      const box = boxOn(width, at)
      const off = at.y - line.at.y
      const own = off * off + (traces.free(at, k, least) < width ? CROSSED : 0)
      const spot = { at, box }
      // The ways come cheapest first, so the first that leave the place clear are the best for it.
      let kept = 0
      for (const before of ways) {
        let way = before
        while (way && !meet(box, way.spot.box, gap)) way = way.before
        if (way) continue
        next.push({ cost: own + (before?.cost ?? 0), spot, before })
        if (++kept === KEPT) break
      }
    }
    if (!next.length) {
      if (max > NARROWEST) return false
      // No way has room for it: it stays on the middle, so that the others can still move apart.
      const [before] = ways
      const spot = { at: line.at, box: boxOn(width, line.at) }
      next.push({ cost: before?.cost ?? 0, spot, before })
    }
    ways = next.sort((a, b) => a.cost - b.cost)
  }
  const spots: Spot[] = []
  for (let way = ways[0]; way; way = way.before) spots.unshift(way.spot)
  const boxes = spots.map((s) => s.box)
  group.forEach(({ line, k, box: full }, i) => {
    line.at = spots[i].at
    const others = [...still, ...boxes.filter((_, j) => j !== i)]
    const free = traces.free(line.at, k, Math.min(NARROWEST, full.width))
    const crossed = free < boxes[i].width
    for (let width = max + CLEAR; boxes[i].width < full.width; width += CLEAR) {
      const box = boxOn(Math.min(width, full.width), line.at)
      if (covers(box, others, gap) || (!crossed && free < box.width)) break
      boxes[i] = box
    }
    if (boxes[i].width < full.width) line.max = boxes[i].width
  })
  return true
}

/** Puts each label of a line along the right side just right of its line, clear of the boxes in
 * `taken`, and adds its own. Of the heights along the line, it takes the one nearest the middle
 * where the box starts at the line and no other line runs through it. False as soon as a label
 * ends past `room`. */
function placeBeside(
  lines: readonly Line[],
  sides: ReadonlySet<Line>,
  traces: Traces,
  taken: Box[],
  max: number,
  room: number,
): boolean {
  for (const [k, l] of lines.entries()) {
    if (!sides.has(l) || !l.label) continue
    const size = labelSize(l.label, max)
    const own = traces.of[k]
    const half = size.height / 2
    const low = Math.min(...own.map((p) => p.y)) + half
    const high = Math.max(...own.map((p) => p.y)) - half
    const middle = l.at.y
    const heights = [middle]
    for (let y = low; y <= high; y += CLEAR) heights.push(y)
    heights.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))
    let best = { cost: Infinity, x: 0, y: middle }
    for (const y of heights) {
      const off = Math.abs(y - middle)
      if (off >= best.cost) break
      const top = y - half
      const bottom = y + half
      let beside = l.at.x
      for (const p of own) if (p.y >= top && p.y <= bottom && p.x > beside) beside = p.x
      beside += CLEAR
      const near = taken
        .filter((b) => b.y < bottom && b.y + b.height > top)
        .sort((a, b) => a.x - b.x)
      let x = beside
      for (const b of near)
        if (b.x < x + size.width + CLEAR && b.x + b.width + CLEAR > x) x = b.x + b.width + CLEAR
      let cost = (x - beside) * 1000 + off
      if (cost >= best.cost) continue
      if (traces.cross({ x, y: top, ...size }, k)) cost += CROSSED
      if (cost < best.cost) best = { cost, x, y }
    }
    if (best.x + size.width > room) return false
    l.at = { x: best.x, y: best.y }
    l.side = size
    taken.push({ x: best.x, y: best.y - half, ...size })
  }
  return true
}

/** The layout with the widest steps that fit in `room`, then with narrower labels beside the
 * narrowest steps, or else the usual one, which scrolls. */
export function layoutIn(flow: Pick<Flow, 'steps' | 'edges'>, room: number): Chart {
  const rows = rowsOf(flow)
  for (const width of WIDTHS) {
    const chart = place(rows, width, LABEL.max, room)
    if (chart) return chart
  }
  const least = WIDTHS[WIDTHS.length - 1]
  for (let label = LABEL.max - 4; label >= LABEL.min; label -= 4) {
    const chart = place(rows, least, label, room)
    if (chart) return chart
  }
  return place(rows, NODE.width, LABEL.max)!
}

export function layout(flow: Pick<Flow, 'steps' | 'edges'>): Chart {
  return place(rowsOf(flow), NODE.width, LABEL.max)!
}

/** What the layout of a flow is at any width. */
type Rows = {
  ids: string[]
  edges: Edge[]
  /** The places in `edges` of those that close a loop. */
  back: ReadonlySet<number>
  layers: string[][]
  /** Where a step sits in its row, in steps from the middle. */
  slot: ReadonlyMap<string, number>
}

export function rowsOf(flow: { steps: readonly { id: string }[]; edges: Edge[] }): Rows {
  const ids = flow.steps.map((s) => s.id)
  const order = new Map(ids.map((id, i) => [id, i]))
  const edges: Edge[] = flow.edges.filter((e) => order.has(e[0]) && order.has(e[1]))

  // The edges that close a loop, found depth first in step order, are left out of the ranks.
  const out = new Map<string, number[]>(ids.map((id) => [id, []]))
  edges.forEach((e, k) => out.get(e[0])!.push(k))
  const state = new Map<string, 'open' | 'done'>()
  const back = new Set<number>()
  for (const start of ids) {
    if (state.has(start)) continue
    const stack = [{ id: start, next: 0 }]
    state.set(start, 'open')
    while (stack.length) {
      const top = stack[stack.length - 1]
      const k = out.get(top.id)![top.next++]
      if (k === undefined) {
        state.set(top.id, 'done')
        stack.pop()
        continue
      }
      const to = edges[k][1]
      if (state.get(to) === 'open') back.add(k)
      else if (!state.has(to)) {
        state.set(to, 'open')
        stack.push({ id: to, next: 0 })
      }
    }
  }
  const forward = edges.filter((_, k) => !back.has(k))
  const rank = new Map(ids.map((id) => [id, 0]))
  for (let moved = true; moved;) {
    moved = false
    for (const [a, b] of forward)
      if (rank.get(b)! <= rank.get(a)!) {
        rank.set(b, rank.get(a)! + 1)
        moved = true
      }
  }
  const layers: string[][] = []
  for (const id of ids) (layers[rank.get(id)!] ??= []).push(id)

  // Each row is ordered by where the steps leading to it sit, and centered.
  const slot = new Map<string, number>()
  for (const layer of layers) {
    const middle = new Map(
      layer.map((id) => {
        const from = forward
          .filter((e) => e[1] === id && slot.has(e[0]))
          .map((e) => slot.get(e[0])!)
        return [id, from.length ? from.reduce((a, b) => a + b) / from.length : 0]
      }),
    )
    layer.sort((a, b) => middle.get(a)! - middle.get(b)! || order.get(a)! - order.get(b)!)
    layer.forEach((id, i) => slot.set(id, i - (layer.length - 1) / 2))
  }
  return { ids, edges, back, layers, slot }
}

/** The chart with steps `W` wide and side labels up to `labelMax`, or null when it is wider than
 * `room`. */
function place(
  { ids, edges, back, layers, slot }: Rows,
  W: number,
  labelMax: number,
  room = Infinity,
): Chart | null {
  const { height: H, gapX, gapY } = NODE
  const at = new Map<string, Point>()
  if (!edges.length) {
    const gap = 16
    ids.forEach((id, i) =>
      at.set(id, { x: (i % 2) * (W + gapX), y: Math.floor(i / 2) * (H + gap) }),
    )
    const across = Math.min(2, ids.length)
    const down = Math.ceil(ids.length / 2)
    const width = across * (W + gapX) - gapX
    if (width > room) return null
    return { width, height: down * (H + gap) - gap, node: W, at, lines: [] }
  }

  const most = Math.max(...layers.map((l) => l.length))
  const across = most * W + (most - 1) * gapX
  if (across > room) return null
  layers.forEach((layer, r) => {
    for (const id of layer)
      at.set(id, { x: across / 2 + slot.get(id)! * (W + gapX) - W / 2, y: r * (H + gapY) })
  })

  const placed = [...at]
  const sides = new Set<Line>()
  const beside = (line: Line): Line => (sides.add(line), line)
  // The lines that run between the steps of the rows they pass, each with the one that goes around.
  const through = new Map<Line, () => Line>()
  const lines = edges.map(([from, to, label = ''], k): Line => {
    const a = at.get(from)!
    const b = at.get(to)!
    if (back.has(k)) {
      const [x1, y1, x2, y2] = [a.x + W, a.y + H / 2, b.x + W, b.y + H / 2]
      // A step that leads to itself leaves and enters a little apart.
      const apart = from === to ? 12 : 0
      const bend = Math.max(x1, x2) + LOOP
      return beside({
        from,
        to,
        label,
        path: `M${x1},${y1 - apart} C${bend},${y1 - apart} ${bend},${y2 + apart} ${x2 + 2},${y2 + apart}`,
        at: { x: Math.max(x1, x2), y: (y1 + y2) / 2 },
      })
    }
    const [x1, y1, x2, y2] = [a.x + W / 2, a.y + H, b.x + W / 2, b.y - ARROW]
    // An edge past other rows goes around the steps between its ends.
    const between = placed.filter(([id, p]) => id !== from && id !== to && p.y > a.y && p.y < b.y)
    const straight = (y: number) => x1 + ((x2 - x1) * (y - y1)) / (y2 - y1)
    const blocked = between.some(([, p]) => {
      const x = straight(p.y + H / 2)
      return x > p.x - 8 && x < p.x + W + 8
    })
    const around = (): Line => {
      const side = Math.max(...between.map(([, p]) => p.x + W)) + gapX / 2
      const top = y1 + gapY / 2
      const low = y2 - gapY / 2
      return beside({
        from,
        to,
        label,
        path: `M${x1},${y1} C${x1},${top} ${side},${y1 + 8} ${side},${top + 12} L${side},${low - 12} C${side},${y2 - 8} ${x2},${low} ${x2},${y2}`,
        at: { x: side, y: (y1 + y2) / 2 },
      })
    }
    if (blocked) return around()
    const mid = (y1 + y2) / 2
    const line = {
      from,
      to,
      label,
      path: `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`,
      at: { x: (x1 + x2) / 2, y: mid },
    }
    if (between.length && label) through.set(line, around)
    return line
  })
  // A line without a label keeps some room past it.
  const widthNow = () => {
    const reach = Math.max(
      across,
      ...lines.map((l) => (l.side ? l.at.x + l.side.width : l.at.x + (l.at.x > across ? 12 : 0))),
    )
    return back.size ? Math.max(across + LOOP, reach) : reach
  }
  // A label right of its line never starts further left than this.
  const least = (l: Line) =>
    sides.has(l) && l.label ? l.at.x + CLEAR + labelSize(l.label, labelMax).width : 0
  if (widthNow() > room || lines.some((l) => least(l) > room)) return null

  const taken: Box[] = [...at.values()].map((p) => ({ ...p, width: W, height: H }))
  const middles: Middle[] = []
  lines.forEach((line, k) => {
    if (!line.label || sides.has(line) || through.has(line)) return
    const box = boxOn(widthOn(line.label), line.at)
    middles.push({ line, k, box })
    taken.push(box)
  })
  let traces = new Traces(lines)
  let turned = false
  lines.forEach((l, k) => {
    const around = through.get(l)
    if (!around || placeOn(l, k, traces, taken)) return
    // With no clear place on it for its label, the line goes around the steps too.
    lines[k] = around()
    turned = true
  })
  if (turned) traces = new Traces(lines)
  if (!placeBeside(lines, sides, traces, taken, labelMax, room)) return null
  const width = widthNow()
  if (width > room) return null
  spread(middles, traces, taken.slice(at.size))
  return { width, height: layers.length * (H + gapY) - gapY, node: W, at, lines }
}
