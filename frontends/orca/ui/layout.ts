// Lays a flow's steps out in rows, each below the steps that lead to it. An edge that goes back to
// an earlier step (a loop) runs along the right side, and so does one that goes around steps. The
// labels of those lines sit right of them, where they cover no step and no other label. An edge that
// runs between the steps of the rows it passes has its label on it, in the space between two rows.
import type { Edge, Flow } from '../src/protocol'

export const NODE = { width: 160, height: 56, gapX: 20, gapY: 44 }
/** Room on the right for the edges that go back. */
const LOOP = 36

export type Point = { x: number; y: number }
/** `at` is the middle of the label. A line along the right side has `side`, the size of its label's
 * box, and `at` is then the middle of the box's left edge. */
export type Line = {
  from: string
  to: string
  path: string
  label: string
  at: Point
  side?: Size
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

/** Whether `box`, with the space around a label, meets one of `taken`. */
const covers = (box: Box, taken: readonly Box[]) =>
  taken.some(
    (b) =>
      b.x < box.x + box.width + CLEAR &&
      b.x + b.width + CLEAR > box.x &&
      b.y < box.y + box.height + CLEAR &&
      b.y + b.height + CLEAR > box.y,
  )

/** The height of a band of `Traces`. */
const BAND = 16

/** The points of all lines. They are kept in bands by their height, so that a box is compared only
 * with those near it. */
class Traces {
  readonly of: Point[][]
  private readonly bands: (Point & { line: number })[][] = []

  constructor(lines: readonly Line[]) {
    this.of = lines.map((l) => pointsOf(l.path))
    this.of.forEach((points, line) => {
      for (const { x, y } of points) (this.bands[this.band(y)] ??= []).push({ x, y, line })
    })
  }

  private band(y: number): number {
    return Math.max(0, Math.floor(y / BAND))
  }

  /** Whether a line other than `own` runs through the box. */
  cross(box: Box, own: number): boolean {
    const right = box.x + box.width
    const bottom = box.y + box.height
    for (let i = this.band(box.y); i <= this.band(bottom); i++)
      for (const p of this.bands[i] ?? [])
        if (p.line !== own && p.y >= box.y && p.y <= bottom && p.x > box.x && p.x < right)
          return true
    return false
  }
}

/** What a label that another line runs through costs, more than any distance from the middle. */
const CROSSED = 100_000

/** The box of a label centered on its line at `p`. */
function boxOn(label: string, p: Point): Box {
  const width = Math.min(ON_LINE.max, Math.ceil(widthOf(label)) + 2 * CLEAR)
  const height = ON_LINE.height
  return { x: p.x - width / 2, y: p.y - height / 2, width, height }
}

/** Moves the label of line `k` along it, to the place nearest the middle that is clear of the boxes
 * in `taken`, if it can where no other line runs through it, and adds its box. False when it is
 * clear nowhere. */
function placeOn(line: Line, k: number, traces: Traces, taken: Box[]): boolean {
  const middle = line.at.y
  let best: { cost: number; at: Point; box: Box } | null = null
  for (const at of [line.at, ...traces.of[k]]) {
    const off = Math.abs(at.y - middle)
    if (best && off >= best.cost) continue
    const box = boxOn(line.label, at)
    if (covers(box, taken)) continue
    const cost = off + (traces.cross(box, k) ? CROSSED : 0)
    if (!best || cost < best.cost) best = { cost, at, box }
  }
  if (!best) return false
  line.at = best.at
  taken.push(best.box)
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

function rowsOf(flow: Pick<Flow, 'steps' | 'edges'>): Rows {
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
    const [x1, y1, x2, y2] = [a.x + W / 2, a.y + H, b.x + W / 2, b.y - 2]
    // An edge past other rows goes around the steps between its ends.
    const between = [...at.entries()].filter(
      ([id, p]) => id !== from && id !== to && p.y > a.y && p.y < b.y,
    )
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
  for (const l of lines)
    if (l.label && !sides.has(l) && !through.has(l)) taken.push(boxOn(l.label, l.at))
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
  return { width, height: layers.length * (H + gapY) - gapY, node: W, at, lines }
}
