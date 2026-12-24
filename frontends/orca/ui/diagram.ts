// Where the boxes of a diagram go, and the lines between them. Boxes that lines lead between stand in rows,
// each under the ones that lead to it, and the others in columns under them all. Each box stands as high as
// what is over it allows, so one under a short box does not wait for the tall one beside it. A line bends
// only where no box is, and passes a row down a gap between its boxes, so none runs behind a box. Pure
// arithmetic, so the tests run it in Node; frontends/orca/ui/classes.ts says what the boxes hold.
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

/** How wide a box is, the space between two in a row, what a line has to bend in, and the space over a box
 * that no line leads to. */
const BOX = { least: 116, most: 200, gap: 16, wide: 24, under: 40, over: 24 }
/** Between a line and a box it passes, and between two lines that pass a row. */
const CLEAR = 8
const LANE = 8
/** Between the ends of two lines on one side of a box, and from its corner to the first. */
const PORT = 14
const CORNER = 14
/** Under each of the boxes with no line, and what their heading takes. */
const LOOSE = { under: 12, head: 24 }

/* The rows. */

/** What makes one way to stand worse than another, in pixels of height. */
const COST = { cross: 160, pass: 14, upward: 100, slant: 0.06, over: 40 }
/** How many ways are tried, and how many boxes and lines all of them hold together. */
const TRIES = 4000
const WORK = 30_000

/** A box by its number, or a line that passes a row, by a number after those of the boxes. */
type Item = number
/** `links[i]`: the lines between row `i` and the next, each with its item in both. `cost` leaves out `high`,
 * how high the rows are with each as high as its tallest box. */
type Layers = { rows: Item[][]; links: [upper: Item, lower: Item][][]; cost: number; high: number }

/** `rows` with a place for each line that passes one, in an order with few crossings; null when a line
 * would lead along a row. */
function layered(
  rows: readonly (readonly number[])[],
  ties: readonly Tie[],
  tall: readonly number[],
  room: number,
): Layers | null {
  const n = tall.length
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
  const high = rows.reduce(
    (sum, row) => sum + BOX.under + row.reduce((most, i) => Math.max(most, tall[i]), 0),
    0,
  )
  const cost =
    crossed * COST.cross +
    (next - n) * COST.pass +
    upward * COST.upward +
    slant * COST.slant +
    over * COST.over
  return { rows: all, links, cost, high }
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

/** The best rows found for boxes as tall as `tall` says: from each of a few first ones, a box moves to another
 * row or changes places with one of another, for as long as that helps. */
function bestRows(tall: readonly number[], ties: readonly Tie[], room: number): Layers[] {
  const n = tall.length
  const across = Math.max(1, Math.floor((room + BOX.gap) / (BOX.least + BOX.gap)))
  const turned = ties.map((t) => (t.either ? { ...t, from: t.to, to: t.from } : t))
  let left = Math.min(TRIES, WORK / (n + ties.length))
  const boxesOf = (l: Layers) => l.rows.map((row) => row.filter((i) => i < n))
  const total = (l: Layers) => l.cost + l.high
  const starts = [ties, turned].flatMap((t) =>
    [false, true].map((upside) => firstRows(n, t, across, upside)),
  )
  // One under the other: lines never lead along a row there.
  starts.push(Array.from({ length: n }, (_, i) => [i]))
  const found = starts
    .flatMap((rows) => layered(rows, ties, tall, room) ?? [])
    .sort((a, b) => total(a) - total(b))
  return found.slice(0, 5).map((start) => {
    let now = start
    for (let better = true; better && left > 0;) {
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
          tall,
          room,
        )
        if (l && total(l) < total(top) - 0.01) top = l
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
      better = top !== now
      now = top
    }
    return now
  })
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

/* How far down each stands. */

/** The linked boxes and the lines between them, across: each row from the left. */
type Plan = {
  width: number
  box: number
  rows: { id: number; x: number }[][]
  /** `xs`: where the line leaves its upper box, passes each row between, and ends on the lower one. */
  lines: { upper: number; lower: number; from: number; xs: number[] }[]
}
type Span = { left: number; right: number; bottom: number }

/** The lowest end of what `spans` have over a part of the width, or 0. */
const lowest = (spans: readonly Span[], left: number, right: number): number =>
  spans.reduce((low, s) => (s.left < right && s.right > left ? Math.max(low, s.bottom) : low), 0)

/** Stands the boxes of a plan under each other, and draws its lines. Lines that share a part of the width bend
 * at the same height, so they cross no more often than the order of the rows has them cross. */
function stand(plan: Plan, heightOf: (id: number) => number) {
  const at = new Map<number, Placed>()
  const boxes: Span[] = []
  const bends: Span[] = []
  const bent: [top: number, end: number][][] = plan.lines.map(() => [])
  plan.rows.forEach((row, r) => {
    const placed = row.map(({ id, x }): Span => {
      const [left, right] = [x, x + plan.box]
      const over = lowest(boxes, left - BOX.gap, right + BOX.gap)
      const y = Math.max(over && over + BOX.over, lowest(bends, left - CLEAR, right + CLEAR))
      const height = heightOf(id)
      at.set(id, { x, y, height })
      return { left, right, bottom: y + height }
    })
    boxes.push(...placed)
    const parts = plan.lines
      .flatMap(({ from, xs }, line) => {
        const [a, b] = [xs[r - from], xs[r - from + 1]]
        return a === undefined || b === undefined
          ? []
          : [{ line, left: Math.min(a, b), right: Math.max(a, b) }]
      })
      .sort((a, b) => a.left - b.left)
    const groups: { left: number; right: number; lines: number[] }[] = []
    for (const { line, left, right } of parts) {
      const last = groups.at(-1)
      if (last && left <= last.right + CLEAR) {
        last.right = Math.max(last.right, right)
        last.lines.push(line)
      } else groups.push({ left, right, lines: [line] })
    }
    const ends = groups.map(({ left, right, lines }): Span => {
      const [from, to] = [left - CLEAR, right + CLEAR]
      const top = Math.max(lowest(boxes, from, to), lowest(bends, from, to))
      for (const line of lines) bent[line].push([top, top + BOX.under])
      return { left, right, bottom: top + BOX.under }
    })
    bends.push(...ends)
  })
  const lines = plan.lines.map(({ upper, lower, xs }, line): Line => {
    const start = at.get(upper)!
    let y = start.y + start.height
    let path = `M${xs[0]},${y}`
    /** Straight down. A part with no length would turn the tip at its end. */
    const down = (x: number, to: number) => {
      if (to > y) path += ` L${x},${to}`
      y = to
    }
    bent[line].forEach(([top, end], i) => {
      const middle = (top + end) / 2
      down(xs[i], top)
      path += ` C${xs[i]},${middle} ${xs[i + 1]},${middle} ${xs[i + 1]},${end}`
      y = end
    })
    down(xs.at(-1)!, at.get(lower)!.y)
    return { upper, lower, path }
  })
  return { at, lines, height: boxes.reduce((low, b) => Math.max(low, b.bottom), 0) }
}

/* The whole. */

/** The rows found last: a change of the selected step asks for the same ones again, and dragging the
 * panel's edge for those of almost the same width. */
const known = new Map<string, Layers[]>()
const KNOWN = 24
const NEARLY = 24
function rowsFor(tall: readonly number[], ties: readonly Tie[], room: number): Layers[] {
  const pair = 2 * BOX.least + BOX.gap
  const least = Math.floor((room - pair) / NEARLY) * NEARLY + pair
  const key = `${tall.join()} ${least} ${ties.map((t) => `${t.from}${t.either ? '=' : '>'}${t.to}`).join()}`
  const have = known.get(key)
  if (have) return have
  const found = bestRows(tall, ties, least)
  known.set(key, found)
  for (const old of known.keys()) if (known.size > KNOWN) known.delete(old)
  return found
}

function planOf(l: Layers, linked: readonly number[], room: number): Plan {
  const n = linked.length
  const { x, box } = across(l, n, room)
  const port = portsOf(l, x, box, n)
  const all = l.rows.flatMap((row) => row.map((i) => [x[i], i < n ? box / 2 : 0]))
  const left = Math.min(...all.map(([at, half]) => at - half))
  const plan: Plan = {
    width: Math.max(...all.map(([at, half]) => at + half)) - left,
    box,
    rows: l.rows.map((row) =>
      row.filter((i) => i < n).map((i) => ({ id: linked[i], x: x[i] - box / 2 - left })),
    ),
    lines: [],
  }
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
  return plan
}

/** Places the boxes `ids`, in the order they come first. `room` is the width they have, and `heightOf` says
 * how tall a box is at a width. A diagram that cannot be narrower is wider than `room`. */
export function layDiagram(
  ids: readonly number[],
  ties: readonly Tie[],
  room: number,
  heightOf: (id: number, width: number) => number,
): Diagram {
  const tied = new Set(ties.flatMap((t) => [t.from, t.to]))
  const linked = ids.filter((id) => tied.has(id))
  const loose = ids.filter((id) => !tied.has(id))
  const number = new Map(linked.map((id, i) => [id, i]))
  const ways = linked.length
    ? rowsFor(
        linked.map((id) => heightOf(id, BOX.least)),
        ties.map((t) => ({ ...t, from: number.get(t.from)!, to: number.get(t.to)! })),
        room,
      )
    : []
  const fit = (width: number) => Math.max(1, Math.floor((room + BOX.gap) / (width + BOX.gap)))
  const colsOf = (box: number) => Math.min(loose.length, fit(box))
  const wideOf = (box: number) => Math.max(0, colsOf(box) * (box + BOX.gap) - BOX.gap)
  const best = ways
    .map((l) => {
      const plan = planOf(l, linked, room)
      // Rows narrower than the boxes under them stand in the middle.
      const shift = Math.max(0, wideOf(plan.box) - plan.width) / 2
      for (const row of plan.rows) for (const p of row) p.x += shift
      for (const line of plan.lines) line.xs = line.xs.map((x) => x + shift)
      const stood = stand(plan, (id) => heightOf(id, plan.box))
      return { ...stood, box: plan.box, width: plan.width, cost: l.cost + stood.height }
    })
    .sort((a, b) => a.cost - b.cost)[0]
  const few = Math.max(1, Math.min(loose.length, fit(BOX.least)))
  const box = best?.box ?? Math.floor(Math.min(BOX.most, (room - (few - 1) * BOX.gap) / few))
  const cols = colsOf(box)
  const width = Math.max(best?.width ?? 0, wideOf(box))
  const at = best?.at ?? new Map<number, Placed>()
  const lines = best?.lines ?? []
  let height = best?.height ?? 0
  const apart = best && cols ? height + LOOSE.head : null
  if (cols) {
    // Each goes on in the column that is the shortest so far.
    const ends = Array<number>(cols).fill(apart === null ? 0 : apart + LOOSE.head)
    for (const id of loose) {
      const col = ends.indexOf(Math.min(...ends))
      const tall = heightOf(id, box)
      at.set(id, { x: col * (box + BOX.gap), y: ends[col], height: tall })
      height = Math.max(height, ends[col] + tall)
      ends[col] += tall + LOOSE.under
    }
  }
  return { width, height, box, at, lines, apart }
}
