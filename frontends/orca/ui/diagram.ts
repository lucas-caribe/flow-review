// Where the boxes of a diagram go, and the lines between them. Boxes that lines lead between stand in rows,
// each under the ones that lead to it, and the others in a grid under them. A line that passes a row runs
// down a gap between its boxes, so no line runs behind a box. The rows and the order in them do not depend
// on how tall the boxes are: one that opens moves the others down, never aside. Pure arithmetic, so the
// tests run it in Node; frontends/orca/ui/classes.ts says what the boxes hold.
import type { Point } from './layout'

/** `from` stands over `to`, unless lines lead in a circle. `either`: any of the two can be the upper one. */
export type Tie = { from: number; to: number; either: boolean }
export type Placed = Point & { height: number }
/** The path of a tie, from the bottom of its upper box to the top of its lower one. */
export type Line = { upper: number; lower: number; path: string }
export type Diagram = {
  width: number
  height: number
  /** How wide each box is. */
  box: number
  at: Map<number, Placed>
  lines: Line[]
  /** How far down the heading of the boxes with no line goes, when there are others. */
  apart: number | null
}

/** How wide a box is, the space between two in a row, and between two rows. */
const BOX = { least: 116, most: 200, gap: 16, wide: 24, under: 40 }
/** Between a line and a box it passes, and between two lines that pass a row. */
const CLEAR = 8
const LANE = 8
/** Between the ends of two lines on one side of a box, and from its corner to the first. */
const PORT = 14
const CORNER = 14
/** In the grid of the boxes with no line: under each row, and what their heading takes. */
const LOOSE = { under: 12, head: 24 }

/* The rows. */

/** What makes one way to stand worse than another, in pixels of height. */
const COST = { row: 84, cross: 90, pass: 14, upward: 100, slant: 0.06, over: 40 }
/** How many ways are tried, and how many boxes and lines all of them hold together. */
const TRIES = 4000
const WORK = 30_000

/** A box by its number, or a line that passes a row, by a number after those of the boxes. */
type Item = number
/** `links[i]`: the lines between row `i` and the next, each with its item in both. */
type Layers = { rows: Item[][]; links: [upper: Item, lower: Item][][]; cost: number }

/** `rows` with a place for each line that passes one, in an order with few crossings; null when a line
 * would lead along a row. */
function layered(
  rows: readonly (readonly number[])[],
  ties: readonly Tie[],
  n: number,
  room: number,
): Layers | null {
  const rowOf = new Int32Array(n)
  rows.forEach((row, r) => {
    for (const i of row) rowOf[i] = r
  })
  const all: Item[][] = rows.map((row) => [...row])
  const links: Layers['links'] = rows.slice(1).map(() => [])
  let next = n
  let upward = 0
  for (const { from, to, either } of ties) {
    if (rowOf[from] === rowOf[to]) return null
    const down = rowOf[from] < rowOf[to]
    if (!down && !either) upward++
    const [upper, lower] = down ? [from, to] : [to, from]
    let last = upper
    for (let r = rowOf[upper] + 1; r < rowOf[lower]; r++) {
      links[r - 1].push([last, next])
      all[r].push(next)
      last = next++
    }
    links[rowOf[lower] - 1].push([last, lower])
  }
  const crossed = inOrder(all, links, next)
  let over = 0
  let slant = 0
  const x = new Float64Array(next)
  for (const row of all) {
    const wide = wideness(row, n)
    over += Math.max(0, wide - room)
    let at = -wide / 2
    row.forEach((item, i) => {
      if (i) at += between(row[i - 1], item, n)
      const half = item < n ? BOX.least / 2 : 0
      x[item] = at + half
      at += 2 * half
    })
  }
  for (const gap of links) for (const [a, b] of gap) slant += Math.abs(x[a] - x[b])
  const cost =
    rows.length * COST.row +
    crossed * COST.cross +
    (next - n) * COST.pass +
    upward * COST.upward +
    slant * COST.slant +
    over * COST.over
  return { rows: all, links, cost }
}

/** The least space between two items side by side. */
const between = (a: Item, b: Item, n: number): number =>
  a < n && b < n ? BOX.gap : a < n || b < n ? CLEAR : LANE
/** How wide a row is with boxes as narrow as they get. A line at its end keeps clear of the box alone. */
function wideness(row: readonly Item[], n: number): number {
  let wide = 0
  row.forEach((item, i) => {
    if (item < n) wide += BOX.least
    if (i) wide += between(row[i - 1], item, n)
  })
  return wide
}

/** Puts the items of each row in an order that crosses few lines, and counts the crossings left. */
function inOrder(rows: Item[][], links: Layers['links'], n: number): number {
  const up: Item[][] = Array.from({ length: n }, () => [])
  const down: Item[][] = Array.from({ length: n }, () => [])
  for (const gap of links)
    for (const [a, b] of gap) {
      down[a].push(b)
      up[b].push(a)
    }
  const pos = new Float64Array(n)
  const number = (row: Item[]) => row.forEach((item, i) => (pos[item] = i))
  rows.forEach(number)
  const count = () => {
    let crossed = 0
    for (const gap of links)
      for (let i = 1; i < gap.length; i++)
        for (let j = 0; j < i; j++)
          if ((pos[gap[i][0]] - pos[gap[j][0]]) * (pos[gap[i][1]] - pos[gap[j][1]]) < 0) crossed++
    return crossed
  }
  /** By the middle of what each item leads to in the row before it. */
  const sort = (row: Item[], near: Item[][]) => {
    const middle = new Map(
      row.map((item) => {
        const to = near[item]
        return [item, to.length ? to.reduce((sum, t) => sum + pos[t], 0) / to.length : pos[item]]
      }),
    )
    row.sort((a, b) => middle.get(a)! - middle.get(b)!)
    number(row)
  }
  /** What changes places with its neighbor does so where that crosses fewer lines. */
  const swap = () => {
    for (let better = true, round = 0; better && round < 4; round++) {
      better = false
      for (const row of rows)
        for (let i = 1; i < row.length; i++) {
          const [a, b] = [row[i - 1], row[i]]
          let gain = 0
          for (const near of [up, down])
            for (const p of near[a]) for (const q of near[b]) gain += Math.sign(pos[p] - pos[q])
          if (gain <= 0) continue
          row[i - 1] = b
          row[i] = a
          number(row)
          better = true
        }
    }
  }
  swap()
  let least = count()
  let best = rows.map((row) => [...row])
  for (let round = 0; round < 4 && least; round++) {
    for (let r = 1; r < rows.length; r++) sort(rows[r], up)
    if (round % 2) for (let r = rows.length - 2; r >= 0; r--) sort(rows[r], down)
    swap()
    const now = count()
    if (now >= least) continue
    least = now
    best = rows.map((row) => [...row])
  }
  best.forEach((row, r) => (rows[r] = row))
  return least
}

/** Rows to start from: each box as high as the ones over it allow, or as low as those under it do. */
function firstRows(n: number, ties: readonly Tie[], across: number, upside: boolean): number[][] {
  const under: number[][] = Array.from({ length: n }, () => [])
  for (const { from, to } of ties) under[upside ? to : from].push(upside ? from : to)
  // How many rows each box has under it, with the ties that lead back left out.
  const deep = new Int32Array(n).fill(-1)
  const back = new Set<string>()
  const dive = (i: number, path: Set<number>): number => {
    if (deep[i] >= 0) return deep[i]
    path.add(i)
    let most = 0
    for (const j of under[i])
      if (path.has(j)) back.add(`${i} ${j}`)
      else most = Math.max(most, dive(j, path) + 1)
    path.delete(i)
    return (deep[i] = most)
  }
  for (let i = 0; i < n; i++) dive(i, new Set())
  const over = new Int32Array(n)
  for (let i = 0; i < n; i++) for (const j of under[i]) if (!back.has(`${i} ${j}`)) over[j]++
  const rows: number[][] = []
  const left = new Set(Array.from({ length: n }, (_, i) => i))
  while (left.size) {
    const row = [...left]
      .filter((i) => !over[i])
      .sort((a, b) => deep[b] - deep[a] || a - b)
      .slice(0, across)
    for (const i of row) {
      left.delete(i)
      for (const j of under[i]) if (!back.has(`${i} ${j}`)) over[j]--
    }
    rows.push(row)
  }
  return upside ? rows.reverse() : rows
}

/** The best rows found for `n` boxes: from a few first ones, a box moves to another row or changes places
 * with one of another, for as long as that helps. */
function bestRows(n: number, ties: readonly Tie[], room: number): Layers {
  const across = Math.max(1, Math.floor((room + BOX.gap) / (BOX.least + BOX.gap)))
  const turned = ties.map((t) => (t.either ? { ...t, from: t.to, to: t.from } : t))
  let left = Math.min(TRIES, WORK / (n + ties.length))
  let best: Layers | null = null
  const boxesOf = (l: Layers) => l.rows.map((row) => row.filter((i) => i < n))
  const starts = [ties, turned].flatMap((t) =>
    [false, true].map((upside) => firstRows(n, t, across, upside)),
  )
  // One under the other: lines never lead along a row there.
  starts.push(Array.from({ length: n }, (_, i) => [i]))
  const found = starts
    .flatMap((rows) => layered(rows, ties, n, room) ?? [])
    .sort((a, b) => a.cost - b.cost)
  for (let now of found.slice(0, 3)) {
    for (let better = true; better && left > 0;) {
      better = false
      const rows = boxesOf(now)
      const rowOf = new Int32Array(n)
      rows.forEach((row, r) => {
        for (const i of row) rowOf[i] = r
      })
      let top = now
      const attempt = (next: number[][]) => {
        left--
        const l = layered(
          next.filter((row) => row.length),
          ties,
          n,
          room,
        )
        if (l && l.cost < top.cost - 0.01) top = l
      }
      for (let i = 0; i < n && left > 0; i++) {
        const without = rows.map((row) => row.filter((x) => x !== i))
        for (let r = 0; r <= rows.length; r++) {
          if (r < rows.length && r !== rowOf[i])
            attempt(without.map((row, k) => (k === r ? [...row, i] : row)))
          attempt([...without.slice(0, r), [i], ...without.slice(r)])
        }
        for (let j = i + 1; j < n; j++)
          if (rowOf[i] !== rowOf[j])
            attempt(rows.map((row) => row.map((x) => (x === i ? j : x === j ? i : x))))
      }
      if (top !== now) better = true
      now = top
    }
    if (!best || now.cost < best.cost) best = now
  }
  return best!
}

/* Where each stands in its row. */

/** The places closest to `wanted` with at least `apart[i]` between `i - 1` and `i`, from `least` to `most`. */
export function spread(
  wanted: readonly number[],
  apart: readonly number[],
  least: number,
  most: number,
): number[] {
  const off: number[] = []
  wanted.forEach((_, i) => off.push(i ? off[i - 1] + apart[i] : 0))
  // Those that would stand too close share the middle of what they want.
  const groups: { sum: number; size: number }[] = []
  wanted.forEach((x, i) => {
    let group = { sum: x - off[i], size: 1 }
    for (let last = groups.at(-1); last; last = groups.at(-1)) {
      if (last.sum / last.size <= group.sum / group.size) break
      group = { sum: last.sum + group.sum, size: last.size + group.size }
      groups.pop()
    }
    groups.push(group)
  })
  const end = Math.max(least, most - (off.at(-1) ?? 0))
  return groups
    .flatMap(({ sum, size }) => Array<number>(size).fill(sum / size))
    .map((x, i) => Math.min(Math.max(x, least), end) + off[i])
}

/** `x` of each item, and the width of a box. */
function across(l: Layers, n: number, room: number): { x: Float64Array; box: number } {
  let box: number = BOX.most
  for (const row of l.rows) {
    const boxes = row.filter((i) => i < n).length
    if (boxes) box = Math.min(box, BOX.least + (room - wideness(row, n)) / boxes)
  }
  box = Math.floor(Math.max(BOX.least, box))
  // What is left between the boxes of the fullest row, up to what looks right.
  let gap = BOX.wide
  for (const row of l.rows) {
    const gaps = row.filter((i, k) => k && i < n && row[k - 1] < n).length
    const boxes = row.filter((i) => i < n).length
    const spare = room - wideness(row, n) - boxes * (box - BOX.least)
    if (gaps) gap = Math.min(gap, BOX.gap + Math.max(0, spare) / gaps)
  }
  const half = (i: Item) => (i < n ? box / 2 : 0)
  const apart = l.rows.map((row) =>
    row.map((item, i) => {
      if (!i) return 0
      const free = item < n && row[i - 1] < n ? gap : between(row[i - 1], item, n)
      return half(row[i - 1]) + free + half(item)
    }),
  )
  const items = l.rows.reduce((most, row) => Math.max(most, ...row), 0) + 1
  const up: Item[][] = Array.from({ length: items }, () => [])
  const down: Item[][] = Array.from({ length: items }, () => [])
  for (const links of l.links)
    for (const [a, b] of links) {
      down[a].push(b)
      up[b].push(a)
    }
  const x = new Float64Array(items)
  const put = (r: number, near: (i: Item) => Item[]) => {
    const row = l.rows[r]
    const wanted = row.map((item) => {
      const to = near(item)
      return to.length ? to.reduce((sum, t) => sum + x[t], 0) / to.length : x[item]
    })
    const most = Math.max(room, wideness(row, n)) - half(row.at(-1)!)
    spread(wanted, apart[r], half(row[0]), most).forEach((at, i) => (x[row[i]] = at))
  }
  l.rows.forEach((row) => row.forEach((item) => (x[item] = room / 2)))
  l.rows.forEach((_, r) => put(r, (i) => [i]))
  for (let round = 0; round < 12; round++) {
    for (let r = 1; r < l.rows.length; r++) put(r, (i) => up[i])
    for (let r = l.rows.length - 2; r >= 0; r--) put(r, (i) => down[i])
    if (round > 7) l.rows.forEach((_, r) => put(r, (i) => [...up[i], ...down[i]]))
  }
  return { x, box }
}

/** Where the lines start and end on the boxes: `out` at the bottom and `into` at the top, by the other end. */
function portsOf(l: Layers, x: Float64Array, box: number, n: number) {
  const key = (item: Item, other: Item) => `${item} ${other}`
  const ends = new Map<string, number>()
  const at = (item: Item, other: Item) => ends.get(key(item, other)) ?? x[item]
  const order = new Map(l.rows.flatMap((row) => row.map((item, i) => [item, i] as const)))
  const sides: [box: number, others: Item[]][] = []
  for (const links of l.links)
    for (const side of [0, 1] as const) {
      const of = new Map<number, Item[]>()
      for (const link of links)
        if (link[side] < n) of.set(link[side], [...(of.get(link[side]) ?? []), link[1 - side]])
      for (const [i, others] of of)
        sides.push([i, others.sort((a, b) => order.get(a)! - order.get(b)!)])
    }
  for (let round = 0; round < 5; round++)
    for (const [i, others] of sides) {
      const [least, most] = [x[i] - box / 2 + CORNER, x[i] + box / 2 - CORNER]
      const step = Math.min(PORT, (most - least) / Math.max(1, others.length - 1))
      const wanted = others.map((o) => Math.min(Math.max(at(o, i), least), most))
      const put = spread(
        wanted,
        others.map(() => step),
        least,
        most,
      )
      others.forEach((o, k) => ends.set(key(i, o), put[k]))
    }
  return at
}

/* The whole. */

/** Where everything stands across, whatever the heights are. */
type Plan = {
  width: number
  box: number
  rows: { id: number; x: number }[][]
  /** `xs`: where the line leaves its upper box, passes each row between, and ends on the lower one. */
  lines: { upper: number; lower: number; from: number; xs: number[] }[]
  grid: { id: number; x: number }[][]
}

/** The rows found last: a change of the selected step asks for the same ones again, and dragging the
 * panel's edge for those of almost the same width. */
const known = new Map<string, Layers>()
const KNOWN = 24
const NEARLY = 24
function rowsFor(n: number, ties: readonly Tie[], room: number): Layers {
  const pair = 2 * BOX.least + BOX.gap
  const least = Math.floor((room - pair) / NEARLY) * NEARLY + pair
  const key = `${n} ${least} ${ties.map((t) => `${t.from}${t.either ? '=' : '>'}${t.to}`).join()}`
  const have = known.get(key)
  if (have) return have
  const found = bestRows(n, ties, least)
  known.set(key, found)
  for (const old of known.keys()) if (known.size > KNOWN) known.delete(old)
  return found
}

function planOf(ids: readonly number[], ties: readonly Tie[], room: number): Plan {
  const tied = new Set(ties.flatMap((t) => [t.from, t.to]))
  const linked = ids.filter((id) => tied.has(id))
  const loose = ids.filter((id) => !tied.has(id))
  const n = linked.length
  const fit = (width: number) => Math.max(1, Math.floor((room + BOX.gap) / (width + BOX.gap)))
  const plan: Plan = { width: 0, box: 0, rows: [], lines: [], grid: [] }
  if (n) {
    const number = new Map(linked.map((id, i) => [id, i]))
    const l = rowsFor(
      n,
      ties.map((t) => ({ ...t, from: number.get(t.from)!, to: number.get(t.to)! })),
      room,
    )
    const { x, box } = across(l, n, room)
    const port = portsOf(l, x, box, n)
    const all = l.rows.flatMap((row) => row.map((i) => [x[i], i < n ? box / 2 : 0]))
    const left = Math.min(...all.map(([at, half]) => at - half))
    plan.width = Math.max(...all.map(([at, half]) => at + half)) - left
    plan.box = box
    plan.rows = l.rows.map((row) =>
      row.filter((i) => i < n).map((i) => ({ id: linked[i], x: x[i] - box / 2 - left })),
    )
    /** The lines that pass a row, by the item they pass it as. */
    const passing = new Map<Item, Plan['lines'][number]>()
    l.links.forEach((links, r) => {
      for (const [a, b] of links) {
        const line = passing.get(a) ?? { upper: linked[a], lower: -1, from: r, xs: [] }
        if (a < n) line.xs.push(port(a, b) - left)
        line.xs.push((b < n ? port(b, a) : x[b]) - left)
        if (b < n) {
          line.lower = linked[b]
          plan.lines.push(line)
        } else passing.set(b, line)
      }
    })
  } else {
    const most = Math.min(loose.length, fit(BOX.least))
    plan.box = Math.floor(Math.min(BOX.most, (room - (most - 1) * BOX.gap) / Math.max(1, most)))
  }
  const most = fit(plan.box)
  const cols = Math.min(loose.length, most)
  const wide = cols * plan.box + (cols - 1) * BOX.gap
  for (let i = 0; i < loose.length; i += most)
    plan.grid.push(loose.slice(i, i + most).map((id, k) => ({ id, x: k * (plan.box + BOX.gap) })))
  if (!cols) return plan
  // Rows narrower than the grid stand in the middle of it.
  const width = Math.max(plan.width, wide)
  const shift = (width - plan.width) / 2
  for (const row of plan.rows) for (const p of row) p.x += shift
  for (const line of plan.lines) line.xs = line.xs.map((at) => at + shift)
  plan.width = width
  return plan
}

/** Places the boxes `ids`, in the order they come first. `room` is the width they have, and `heightOf` says
 * how tall a box is once its width is known. A diagram that cannot be narrower is wider than `room`. */
export function layDiagram(
  ids: readonly number[],
  ties: readonly Tie[],
  room: number,
  heightOf: (id: number, width: number) => number,
): Diagram {
  const plan = planOf(ids, ties, room)
  const at = new Map<number, Placed>()
  let y = 0
  const add = (row: Plan['rows'][number], gap: number): [top: number, bottom: number] => {
    let tall = 0
    for (const { id, x } of row) {
      const height = heightOf(id, plan.box)
      at.set(id, { x, y, height })
      tall = Math.max(tall, height)
    }
    const top = y
    y += tall + gap
    return [top, top + tall]
  }
  const rows = plan.rows.map((row) => add(row, BOX.under))
  const lines = plan.lines.map(({ upper, lower, from, xs }): Line => {
    const start = at.get(upper)!
    let path = `M${xs[0]},${start.y + start.height}`
    for (let i = 1; i < xs.length; i++) {
      const [y1, y2] = [rows[from + i - 1][1], rows[from + i][0]]
      const middle = (y1 + y2) / 2
      // A tip points along the first part of a path, which has to have a length.
      if (i > 1 || y1 > start.y + start.height) path += ` L${xs[i - 1]},${y1}`
      path += ` C${xs[i - 1]},${middle} ${xs[i]},${middle} ${xs[i]},${y2}`
    }
    return { upper, lower, path }
  })
  let apart: number | null = null
  if (plan.grid.length && rows.length) {
    y -= BOX.under - LOOSE.head
    apart = y
    y += LOOSE.head
  }
  let height = rows.at(-1)?.[1] ?? 0
  for (const row of plan.grid) height = add(row, LOOSE.under)[1]
  return { width: plan.width, height, box: plan.box, at, lines, apart }
}
