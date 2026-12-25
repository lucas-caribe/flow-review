// Where the boxes and lines of the classes of a flow go (frontends/orca/ui/diagram.ts): on graphs made for the test,
// and on four flows of a real review, drawn as the sidebar draws them.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import type { ClassGraph, FileEntry, Flow, Review } from '../../src/protocol'
import { classesHtml, touchedBy, type Drawing } from '../classes'
import { layDiagram, spread, type Tie } from '../diagram'
import { viewsOf } from '../model'

type Point = [x: number, y: number]
type Box = { name: string; x: number; y: number; width: number; height: number }

/** Points along a path of moves, lines and curves, at most two pixels apart. */
function pointsOf(path: string): Point[] {
  const out: Point[] = []
  let from: Point = [0, 0]
  for (const [, kind, rest] of path.matchAll(/([MLC])([^MLC]*)/g)) {
    const n = rest.trim().split(/[ ,]+/).map(Number)
    const ps = Array.from({ length: n.length / 2 }, (_, i): Point => [n[2 * i], n[2 * i + 1]])
    const to = ps.at(-1)!
    const steps = kind === 'M' ? 0 : Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 2)
    for (let s = 0; s <= steps; s++) {
      let all = kind === 'M' ? [to] : [from, ...ps]
      const between = (a: number, b: number) => a + ((b - a) * s) / steps
      while (all.length > 1)
        all = all.slice(1).map((p, i) => [between(all[i][0], p[0]), between(all[i][1], p[1])])
      out.push(all[0])
    }
    from = to
  }
  return out
}

/** Fails when two boxes overlap, one is past the diagram's edge, or a line runs through or along one. */
function assertClear(
  boxes: readonly Box[],
  paths: readonly string[],
  room: number,
  height: number,
  where: string,
): void {
  boxes.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.x + a.width <= room + 0.01, `${where}: ${a.name} is past the edge`)
    assert.ok(a.y >= 0 && a.y + a.height <= height + 0.01, `${where}: ${a.name} is past the end`)
    for (const b of boxes.slice(i + 1))
      assert.ok(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
        `${where}: ${a.name} and ${b.name} overlap`,
      )
  })
  // A line ends on the edge of a box, and passes the others at a distance.
  const near = 4
  for (const path of paths)
    for (const [x, y] of pointsOf(path))
      for (const b of boxes)
        assert.ok(
          x <= b.x - near || x >= b.x + b.width + near || y <= b.y || y >= b.y + b.height,
          `${where}: a line meets ${b.name} at ${x}, ${y}`,
        )
}

const tie = (from: number, to: number, either = false): Tie => ({ from, to, either })
const HEIGHT = 44
const lay = (count: number, ties: Tie[], room = 416, heightOf = () => HEIGHT) =>
  layDiagram(
    Array.from({ length: count }, (_, i) => i),
    ties,
    room,
    heightOf,
  )
function assertLaid(count: number, ties: Tie[], room: number, heights: readonly number[]): void {
  const c = layDiagram([...heights.keys()], ties, room, (id) => heights[id])
  const boxes = [...c.at].map(([id, p]) => ({ name: String(id), width: c.box, ...p }))
  assert.equal(boxes.length, count)
  assert.equal(c.lines.length, ties.length)
  assertClear(
    boxes,
    c.lines.map((l) => l.path),
    Math.max(room, c.width),
    c.height,
    `${count} boxes in ${room}`,
  )
}

test('in the flows of a real review no line runs through a box and no two boxes overlap', () => {
  const { flows, files, graph } = JSON.parse(
    readFileSync(new URL('../../scripts/preview/flows.json', import.meta.url), 'utf8'),
  ) as { flows: Flow[]; files: FileEntry[]; graph: ClassGraph }
  const views = viewsOf({ flows, files, coverage: { leftOut: [] } } as unknown as Review)
  let drawn = 0
  for (const view of views)
    for (const tests of [false, true])
      for (const room of [256, 416, 576]) {
        const same = new Set<string>()
        for (const step of view.steps) {
          const touched = (of: typeof view.steps) =>
            touchedBy(
              graph,
              of.flatMap((s) => s.refs),
              files,
              () => undefined,
            )
          const d: Drawing = {
            view,
            step,
            flow: touched(view.steps),
            touched: touched([step]),
            tests,
            files,
            file: null,
            at: null,
            marks: new Map(),
            room,
          }
          const html = classesHtml(graph, d)
          const height = Number(/height:([\d.]+)px/.exec(html)![1])
          const boxes = [
            ...html.matchAll(
              /data-node="(\d+)" style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px/g,
            ),
          ].map(([, i, ...at]): Box => {
            const [x, y, width, tall] = at.map(Number)
            return { name: graph.nodes[Number(i)].name, x, y, width, height: tall }
          })
          const paths = [...html.matchAll(/<path class="edge[^>]*? d="([^"]+)"/g)].map((m) => m[1])
          const where = `${view.name}, ${step.label}, ${room}px, tests ${tests}`
          assertClear(boxes, paths, room, height, where)
          same.add(JSON.stringify([boxes, paths.sort()]))
          drawn += boxes.length
        }
        assert.equal(same.size, 1, `${view.name} differs from step to step at ${room}px`)
      }
  assert.ok(drawn > 1000)
})

test('nor on graphs with many lines, circles and boxes of any height', () => {
  // The same numbers on each run.
  let seed = 7
  const under = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  for (let round = 0; round < 12; round++) {
    const count = 3 + under(14)
    const pairs = new Map<string, Tie>()
    for (let i = 0; i < count * 1.3; i++) {
      const [a, b] = [under(count), under(count)]
      if (a !== b) pairs.set([a, b].sort().join(), tie(a, b, !under(4)))
    }
    const heights = Array.from({ length: count }, () => 44 + 20 * under(8))
    for (const room of [256, 416, 576]) assertLaid(count, [...pairs.values()], room, heights)
  }
})

test('a box stands under those that lead to it, and lines cross only where they must', () => {
  // 0 leads to 1 and 2, and those to 4 and 3: in the order they come, two lines would cross.
  const c = lay(5, [tie(0, 1), tie(0, 2), tie(1, 4), tie(2, 3)])
  const y = (id: number) => c.at.get(id)!.y
  const x = (id: number) => c.at.get(id)!.x
  assert.ok(y(0) < y(1) && y(1) === y(2) && y(2) < y(3) && y(3) === y(4))
  assert.equal(x(1) < x(2), x(4) < x(3))
  assert.deepEqual(c.lines.map((l) => `${l.upper} ${l.lower}`).sort(), ['0 1', '0 2', '1 4', '2 3'])
})

test('boxes with no line come last, in rows as full as they can be, under a heading', () => {
  const c = lay(7, [tie(0, 1)])
  const rows = [2, 3, 4, 5, 6].map((id) => c.at.get(id)!.y)
  const linked = c.at.get(1)!.y + HEIGHT
  assert.ok(c.apart! > linked && rows[0] > c.apart!)
  assert.ok(c.at.get(2)!.x === 0 && c.at.get(3)!.x > 0)
  // Nothing to tell them apart from.
  const alone = lay(3, [])
  assert.equal(alone.apart, null)
  assert.deepEqual(
    [...alone.at.values()].map((p) => p.y),
    [0, 0, 0],
  )
  assert.equal(alone.height, HEIGHT)
})

test('a box under a short one does not wait for the tall one beside that', () => {
  const heights = [HEIGHT, 240, HEIGHT, HEIGHT, 100]
  const c = layDiagram(
    [0, 1, 2, 3, 4],
    [tie(0, 1), tie(0, 2), tie(1, 3), tie(2, 4)],
    416,
    (id) => heights[id],
  )
  const p = (id: number) => c.at.get(id)!
  const end = (id: number) => p(id).y + heights[id]
  assert.equal(p(1).y, p(2).y)
  assert.ok(p(4).y >= end(2) && p(4).y < end(1), 'the last box waits')
  assert.ok(p(3).y > end(1))
  assert.equal(c.height, end(3))
  // With no line, each goes on under the shortest column.
  const loose = layDiagram([0, 1, 2, 3, 4], [], 416, (id) => heights[id])
  const at = (id: number) => loose.at.get(id)!
  assert.equal(at(3).x, at(0).x)
  assert.equal(at(4).x, at(2).x)
  assert.ok(at(3).y < 240 && at(4).y < 240)
})

test('a panel too narrow for two boxes has them one under the other', () => {
  const c = lay(3, [tie(0, 1), tie(0, 2)], 200)
  assert.equal(new Set([...c.at.values()].map((p) => p.y)).size, 3)
  assert.ok(c.width <= 200)
})

test('places keep their distance, near what they want and inside the edges', () => {
  assert.deepEqual(spread([10, 10], [0, 20], 0, 100), [0, 20])
  assert.deepEqual(spread([50, 50], [0, 20], 0, 100), [40, 60])
  assert.deepEqual(spread([95, 99], [0, 20], 0, 100), [80, 100])
  assert.deepEqual(spread([5, 60], [0, 20], 0, 100), [5, 60])
})
