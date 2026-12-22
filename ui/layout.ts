// Lays a flow's steps out in rows, each below the steps that lead to it. An edge that goes back to
// an earlier step (a loop) runs along the right side.
import type { Edge, Flow } from '../src/protocol'

export const NODE = { width: 160, height: 56, gapX: 20, gapY: 44 }
/** Room on the right for the edges that go back. */
const LOOP = 36

export type Point = { x: number; y: number }
export type Line = { from: string; to: string; path: string; label: string; at: Point }
export type Chart = {
  width: number
  height: number
  node: number
  at: Map<string, Point>
  lines: Line[]
}

/** The widths a step can have. */
const WIDTHS = [200, 180, NODE.width, 144]

/** The layout with the widest steps that fit in `room`, or the usual one, which then scrolls. */
export function layoutIn(flow: Pick<Flow, 'steps' | 'edges'>, room: number): Chart {
  for (const width of WIDTHS) {
    const chart = layout(flow, width)
    if (chart.width <= room) return chart
  }
  return layout(flow)
}

export function layout(flow: Pick<Flow, 'steps' | 'edges'>, W: number = NODE.width): Chart {
  const { height: H, gapX, gapY } = NODE
  const ids = flow.steps.map((s) => s.id)
  const order = new Map(ids.map((id, i) => [id, i]))
  const edges: Edge[] = flow.edges.filter((e) => order.has(e[0]) && order.has(e[1]))
  const at = new Map<string, Point>()
  if (!edges.length) {
    const gap = 16
    ids.forEach((id, i) =>
      at.set(id, { x: (i % 2) * (W + gapX), y: Math.floor(i / 2) * (H + gap) }),
    )
    const across = Math.min(2, ids.length)
    const down = Math.ceil(ids.length / 2)
    return {
      width: across * (W + gapX) - gapX,
      height: down * (H + gap) - gap,
      node: W,
      at,
      lines: [],
    }
  }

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
  const most = Math.max(...layers.map((l) => l.length))
  const across = most * W + (most - 1) * gapX
  layers.forEach((layer, r) => {
    for (const id of layer)
      at.set(id, { x: across / 2 + slot.get(id)! * (W + gapX) - W / 2, y: r * (H + gapY) })
  })

  const lines = edges.map(([from, to, label = ''], k): Line => {
    const a = at.get(from)!
    const b = at.get(to)!
    if (back.has(k)) {
      const [x1, y1, x2, y2] = [a.x + W, a.y + H / 2, b.x + W, b.y + H / 2]
      // A step that leads to itself leaves and enters a little apart.
      const apart = from === to ? 12 : 0
      const bend = Math.max(x1, x2) + LOOP
      return {
        from,
        to,
        label,
        path: `M${x1},${y1 - apart} C${bend},${y1 - apart} ${bend},${y2 + apart} ${x2 + 2},${y2 + apart}`,
        at: { x: Math.max(x1, x2) + LOOP * 0.7, y: (y1 + y2) / 2 },
      }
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
    if (blocked) {
      const side = Math.max(...between.map(([, p]) => p.x + W)) + gapX / 2
      const top = y1 + gapY / 2
      const low = y2 - gapY / 2
      return {
        from,
        to,
        label,
        path: `M${x1},${y1} C${x1},${top} ${side},${y1 + 8} ${side},${top + 12} L${side},${low - 12} C${side},${y2 - 8} ${x2},${low} ${x2},${y2}`,
        at: { x: side, y: (y1 + y2) / 2 },
      }
    }
    const mid = (y1 + y2) / 2
    return {
      from,
      to,
      label,
      path: `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`,
      at: { x: (x1 + x2) / 2, y: mid },
    }
  })
  const reach = Math.max(across, ...lines.map((l) => l.at.x + (l.at.x > across ? 12 : 0)))
  return {
    width: back.size ? Math.max(across + LOOP, reach) : reach,
    height: layers.length * (H + gapY) - gapY,
    node: W,
    at,
    lines,
  }
}
