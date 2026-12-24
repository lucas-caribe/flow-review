// The classes of a change as a diagram: which of them show, where they go, their markup, and the graph as
// the sidebar reads it. The markup is strings and no DOM is used, so the tests run it in Node;
// frontends/orca/ui/sidebar.ts puts it on the page and frontends/orca/ui/chart.ts moves it there.
import type {
  At,
  ClassChange,
  ClassGraph,
  ClassKind,
  ClassLink,
  ClassNode,
  Edge,
  FileEntry,
  Member,
  Review,
  Row,
  Step,
} from '../src/protocol'
import { rowsOf, type Point } from './layout'
import { baseName, count, refRanges, type Range, type View } from './model'
import { flowClass, moveHtml } from './panes'
import { messageOf, readDocument, type Ask } from './session'
import { esc, ICON } from './view'

/* Reading the graph. */

/** The worker runs the command for up to 45 seconds. */
const READ_MS = 60_000

export type Reading =
  { is: 'loading' } | { is: 'error'; error: string } | { is: 'ready'; graph: ClassGraph }

/** Holds the graph of the review on screen, once it is asked for. `changed` runs after each change. */
export function createClasses(ask: Ask, changed: () => void) {
  let now: Reading = { is: 'loading' }
  let of = ''
  async function read(id: string, diff: string): Promise<void> {
    const mine = (of = `${id} ${diff}`)
    now = { is: 'loading' }
    const slow: Ask = (name, input) => ask(name, input, READ_MS)
    try {
      const graph = (await readDocument(slow, 'review.classes', { id })).value as ClassGraph
      if (of !== mine) return
      // The store has a later diff: the review that holds it is on its way to this page.
      if (graph.diff !== diff) return
      now = { is: 'ready', graph }
    } catch (e) {
      if (of !== mine) return
      now = { is: 'error', error: messageOf(e) }
    }
    changed()
  }
  return {
    get now() {
      return now
    },
    /** Reads the graph of `review`, unless it has it, reads it or could not. */
    show(review: Pick<Review, 'id' | 'diff'>): void {
      if (of !== `${review.id} ${review.diff}`) void read(review.id, review.diff)
    },
    /** Reads it again. */
    retry(review: Pick<Review, 'id' | 'diff'>): void {
      void read(review.id, review.diff)
      changed()
    },
  }
}

/* What a step touches. */

/** The lines a step takes, by file, as the graph counts them: on the new side, or on the old one of a
 * deleted file. A deleted line counts as the one before it. `rowsAt` answers a file's rows, or nothing while
 * they are not there: only a reference to the old side of a file needs them. */
export function linesOf(
  step: Pick<Step, 'refs'>,
  files: readonly FileEntry[],
  rowsAt: (file: FileEntry) => readonly Row[] | undefined,
): Map<string, Range[]> {
  const out = new Map<string, Range[]>()
  for (const ref of step.refs) {
    const file = files.find((f) => f.path === ref.file)
    if (!file || ref.diff) continue
    const lines: Range[] = []
    if ((ref.side === 'old') === (file.status === 'deleted')) lines.push([...ref.lines])
    else {
      const rows = rowsAt(file) ?? []
      const taken = new Set(refRanges(rows, ref).flatMap(([a, b]) => spread(a, b)))
      let line = 0
      rows.forEach((r, i) => {
        line = r[2] ?? line
        if (taken.has(i)) lines.push([line, line])
      })
    }
    out.set(ref.file, [...(out.get(ref.file) ?? []), ...lines])
  }
  return out
}
const spread = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

/** The nodes with a line of `lines`, by their places in the graph, each with the places of its members
 * that have one. */
export type Touched = Map<number, Set<number>>
export function touchedBy(
  graph: ClassGraph,
  lines: ReadonlyMap<string, readonly Range[]>,
): Touched {
  const out: Touched = new Map()
  graph.nodes.forEach((n, i) => {
    const taken = n.ctx ? undefined : lines.get(n.file)
    const has = (from: number, to: number) => !!taken?.some(([a, b]) => a <= to && b >= from)
    if (!has(n.line, n.end)) return
    const members = n.members.flatMap((m, k) => (has(m[3], m[4]) ? [k] : []))
    out.set(i, new Set(members))
  })
  return out
}

/* Which classes show. */

/** `all`: those of the whole change, else of the selected flow. */
export type Scope = { all: boolean; tests: boolean }
/** The most classes shown only because one of the scope refers to them. */
const BESIDE = 16
/** With more classes than this in the scope, one they use shows when two of them use it. */
const FEW = 6

/** The places in the graph of the classes to show: the changed ones in the files of the flow and those its
 * steps point at, then what these extend, implement and use, and the unchanged classes of the same files
 * that use them. */
export function scopeOf(graph: ClassGraph, view: View | undefined, scope: Scope): number[] {
  const { nodes, edges } = graph
  const lines = new Map<string, Range[]>()
  for (const ref of view?.steps.flatMap((s) => s.refs) ?? [])
    if (!ref.diff) lines.set(ref.file, [...(lines.get(ref.file) ?? []), [...ref.lines] as Range])
  const all = scope.all || !view
  const mine = (n: ClassNode) => !n.ctx && (all || lines.has(n.file))
  const may = (n: ClassNode) => scope.tests || !n.test
  const pointed = view ? touchedBy(graph, lines) : new Map()
  const core = new Set(
    nodes.flatMap((n, i) =>
      may(n) && mine(n) && (n.change !== 'same' || pointed.has(i)) ? [i] : [],
    ),
  )
  const beside = new Map<number, { strong: number; weak: number }>()
  for (const [from, to, link] of edges) {
    const strong = link === 'ext' || link === 'impl'
    for (const [a, b] of [
      [from, to],
      [to, from],
    ]) {
      if (!core.has(a) || core.has(b) || !may(nodes[b])) continue
      if (a === to && !(mine(nodes[b]) && nodes[b].change === 'same')) continue
      const had = beside.get(b) ?? { strong: 0, weak: 0 }
      had[strong ? 'strong' : 'weak']++
      beside.set(b, had)
    }
  }
  const least = core.size <= FEW ? 1 : 2
  const more = [...beside]
    .filter(([, n]) => n.strong || n.weak >= least)
    .sort(([, a], [, b]) => b.strong - a.strong || b.weak - a.weak)
    .slice(0, all ? undefined : BESIDE)
    .map(([i]) => i)
  return [...core, ...more].sort((a, b) => a - b)
}

/* Where they go. */

/** The members a class shows before the reader asks for the rest. */
const MEMBERS = 6
const HEAD = 48
const LINE = 24
const BOX = { least: 160, most: 220, gapX: 20, gapY: 44, foot: 4 }
/** On each side, for the lines that go around classes. */
const LANE = 20
/** Around a class, where no line that passes it runs. */
const CLEAR = 6
/** Between classes with no line to another one. */
const LOOSE = 16

/** The places of the members a class shows, and how many it leaves out. */
export function membersOf(n: ClassNode, open: boolean): { shown: number[]; more: number } {
  const every = n.members.map((_, k) => k)
  if (open) return { shown: every, more: 0 }
  if (n.change === 'same') return { shown: [], more: every.length }
  const changed = every.filter((k) => n.members[k][5] !== 'same')
  const shown = (changed.length ? changed : every).slice(0, MEMBERS)
  return { shown, more: every.length - shown.length }
}
/** Whether a class has members that show only when it is open. */
const folds = (n: ClassNode) => membersOf(n, false).more > 0
const heightOf = (n: ClassNode, open: boolean) => {
  const lines = membersOf(n, open).shown.length + (folds(n) ? 1 : 0)
  return HEAD + (lines ? lines * LINE + BOX.foot : 0)
}

export type Place = Point & { height: number }
export type Link = { from: number; to: number; link: ClassLink; path: string }
export type Diagram = {
  width: number
  height: number
  box: number
  at: Map<number, Place>
  links: Link[]
}

/** Places `boxes`, each a class by its place in the graph and its height, in rows as wide as `room`
 * allows: a class under those that use it and those it extends. Classes with no line to another come last. */
export function layClasses(
  boxes: readonly { id: number; height: number }[],
  edges: ClassGraph['edges'],
  room: number,
): Diagram {
  const tall = new Map(boxes.map((b) => [b.id, b.height]))
  const links = edges.filter(([a, b]) => a !== b && tall.has(a) && tall.has(b))
  const groups = groupsOf(
    boxes.map((b) => b.id),
    links,
  )
  const plain = place(groups, tall, links, room, 0)
  return plain.around ? place(groups, tall, links, room, LANE).diagram : plain.diagram
}

/** The classes that lines lead between, in a list for each group of them; those with none in the last. */
function groupsOf(ids: readonly number[], links: ClassGraph['edges']): number[][] {
  const near = new Map<number, number[]>(ids.map((id) => [id, []]))
  for (const [a, b] of links) {
    near.get(a)!.push(b)
    near.get(b)!.push(a)
  }
  const seen = new Set<number>()
  const groups: number[][] = []
  for (const id of ids) {
    if (seen.has(id) || !near.get(id)!.length) continue
    const group = [id]
    seen.add(id)
    for (const at of group)
      for (const next of near.get(at)!)
        if (!seen.has(next)) {
          seen.add(next)
          group.push(next)
        }
    groups.push(group.sort((a, b) => a - b))
  }
  return [...groups, ids.filter((id) => !seen.has(id))]
}

type Line = { ids: number[]; top: number; bottom: number }

function place(
  groups: readonly number[][],
  tall: ReadonlyMap<number, number>,
  links: ClassGraph['edges'],
  room: number,
  lane: number,
): { diagram: Diagram; around: boolean } {
  const { least, most, gapX, gapY } = BOX
  const inside = room - 2 * lane
  const across = Math.max(1, Math.floor((inside + gapX) / (least + gapX)))
  const widest = Math.min(across, Math.max(1, ...groupsWidth(groups, links, across)))
  const box = Math.floor(Math.min(most, Math.max(least, (inside - (widest - 1) * gapX) / widest)))
  const width = widest * box + (widest - 1) * gapX + 2 * lane
  const at = new Map<number, Place>()
  const rows: Line[] = []
  let y = 0
  const add = (ids: number[], gap: number) => {
    const height = Math.max(...ids.map((id) => tall.get(id)!))
    const wide = ids.length * box + (ids.length - 1) * gapX
    ids.forEach((id, i) =>
      at.set(id, { x: (width - wide) / 2 + i * (box + gapX), y, height: tall.get(id)! }),
    )
    rows.push({ ids, top: y, bottom: y + height })
    y += height + gap
  }
  groups.forEach((ids, g) => {
    if (g === groups.length - 1) for (const row of cut(ids, across)) add(row, LOOSE)
    else
      for (const layer of layersOf(ids, links)) for (const row of cut(layer, across)) add(row, gapY)
  })
  const { drawn, around } = route(at, rows, links, box, width, lane)
  const last = rows.at(-1)
  return { diagram: { width, height: last?.bottom ?? 0, box, at, links: drawn }, around }
}

const cut = (ids: number[], size: number): number[][] =>
  Array.from({ length: Math.ceil(ids.length / size) }, (_, i) =>
    ids.slice(i * size, (i + 1) * size),
  )

/** The classes of a group in layers, as the steps of a flow are laid out. */
function layersOf(ids: readonly number[], links: ClassGraph['edges']): number[][] {
  const mine = new Set(ids)
  const edges = links
    .filter(([a]) => mine.has(a))
    .map(([a, b, link]): Edge =>
      link === 'ext' || link === 'impl' ? [String(b), String(a)] : [String(a), String(b)],
    )
  const { layers } = rowsOf({ steps: ids.map((id) => ({ id: String(id) })), edges })
  return layers.map((layer) => layer.map(Number))
}
const groupsWidth = (groups: readonly number[][], links: ClassGraph['edges'], across: number) =>
  groups.map((ids, g) =>
    g === groups.length - 1
      ? Math.min(ids.length, across)
      : Math.max(...layersOf(ids, links).map((l) => l.length)),
  )

/** The lines. One to the next row bends in the space between them. One past other rows runs down where no
 * class is in its way, or else along the side: `around` says whether any does. */
function route(
  at: ReadonlyMap<number, Place>,
  rows: readonly Line[],
  links: ClassGraph['edges'],
  box: number,
  width: number,
  lane: number,
): { drawn: Link[]; around: boolean } {
  const rowOf = new Map(rows.flatMap((r, i) => r.ids.map((id) => [id, i] as const)))
  const blocked = (x: number, from: number, to: number) =>
    rows
      .slice(from, to)
      .some((r) => r.ids.some((id) => x > at.get(id)!.x - CLEAR && x < at.get(id)!.x + box + CLEAR))
  /** The lines to one class share a way along the side, apart from those to the others. */
  const ways = new Map<number, number>()
  let around = false
  const drawn = links.map(([from, to, link]): Link => {
    const [a, b] = [at.get(from)!, at.get(to)!]
    const [ra, rb] = [rowOf.get(from)!, rowOf.get(to)!]
    const [x1, x2] = [a.x + box / 2, b.x + box / 2]
    const down = rb > ra
    // The spaces between rows next to each of the two, on the side of the other.
    const start = down ? a.y + a.height : a.y
    const end = down ? b.y : b.y + b.height
    const [high, low] = down ? [ra, rb] : [rb, ra]
    const [first, last] = down ? [ra, rb - 1] : [ra - 1, rb]
    const edge = (gap: number, near: boolean) =>
      near === down ? rows[gap].bottom : rows[gap + 1].top
    const line = (path: string): Link => ({ from, to, link, path })
    const bend = (xa: number, xb: number, gap: number) => {
      const [y, z] = [edge(gap, true), edge(gap, false)]
      const mid = (y + z) / 2
      return `L${xa},${y} C${xa},${mid} ${xb},${mid} ${xb},${z}`
    }
    // The tip points the way the last piece goes: one with no length has no way.
    const rest = (gap: number) => (edge(gap, false) === end ? '' : ` L${x2},${end}`)
    if (ra !== rb && (low - high === 1 || !blocked(x2, high + 1, low)))
      return line(`M${x1},${start} ${bend(x1, x2, first)}${rest(first)}`)
    if (ra !== rb && !blocked(x1, high + 1, low))
      return line(`M${x1},${start} ${bend(x1, x2, last)}${rest(last)}`)
    around = true
    if (!ways.has(to)) ways.set(to, ways.size)
    const way = ways.get(to)! % 3
    const out = lane - 8 - way * 5
    const side = x1 + x2 < width ? out : width - out
    const shift = (way - 1) * 5
    const middle = (gap: number) =>
      gap < 0
        ? -8
        : (rows[gap].bottom + (rows[gap + 1]?.top ?? rows[gap].bottom + 2 * LOOSE)) / 2 + shift
    const [y, z] = ra === rb ? [middle(ra), middle(ra)] : [middle(first), middle(last)]
    if (ra === rb) {
      const foot = [a.y + a.height, b.y + b.height]
      return line(
        turning([
          [x1, foot[0]],
          [x1, y],
          [x2, y],
          [x2, foot[1]],
        ]),
      )
    }
    return line(
      turning([
        [x1, start],
        [x1, y],
        [side, y],
        [side, z],
        [x2, z],
        [x2, end],
      ]),
    )
  })
  return { drawn, around }
}

const TURN = 6
/** A path along `points`, with its corners rounded. */
function turning(points: readonly [number, number][]): string {
  const toward = ([x, y]: [number, number], [u, v]: [number, number]) => {
    const far = Math.hypot(u - x, v - y) || 1
    const by = Math.min(TURN, far / 2) / far
    return `${x + (u - x) * by},${y + (v - y) * by}`
  }
  const corners = points
    .slice(1, -1)
    .map((p, i) => `L${toward(p, points[i])} Q${p.join()} ${toward(p, points[i + 2])}`)
  return `M${points[0].join()} ${corners.join(' ')} L${points.at(-1)!.join()}`
}

/* The markup. */

const KINDS: Record<ClassKind, string> = {
  class: 'Class',
  abstract: 'Abstract class',
  interface: 'Interface',
  trait: 'Trait',
  enum: 'Enum',
  module: 'Functions',
  config: 'File',
}
const CHANGES: Record<ClassChange, string> = {
  new: 'New',
  changed: 'Changed',
  same: 'Not changed',
  removed: 'Removed',
}
const LINKS: Record<ClassLink, string> = {
  ext: 'extends',
  impl: 'implements',
  uses: 'uses',
  tests: 'tests',
}
const VISIBLE = { '+': '', '#': 'protected', '-': 'private' } as const
const tag = (change: ClassChange) => `<span class="tag is-${change}">${CHANGES[change]}</span>`
const called = (m: Member) => (m[1] === 'method' || m[1] === 'function' ? `${m[0]}()` : m[0])
/** What tells a class apart in a graph read anew. */
export const nameOf = (n: ClassNode): string => `${n.file} ${n.name}`

export type Drawing = {
  view: View | undefined
  step: Step | undefined
  touched: Touched
  scope: Scope
  /** The classes, by `nameOf`, whose members all show. */
  open: ReadonlySet<string>
  /** The file and line the reader went to. */
  file: string | null
  at: At | null
  room: number
  /** The class or member that takes Tab, as its button is named. */
  stop?: string | null
}

/** The line of a class or of a member of it. `name` is its button's: `<class>` or `<class>:<member>`. */
export function lineAt(graph: ClassGraph, name: string): [ClassNode, Member | undefined] | null {
  const [i, k] = name.split(':').map(Number)
  const n = graph.nodes[i]
  return n ? [n, k === undefined ? undefined : n.members[k]] : null
}
/** Where a click on a class of a file of the review goes. */
export const placeAt = (graph: ClassGraph, n: ClassNode, m?: Member): At => ({
  diff: graph.diff,
  side: n.change === 'removed' ? 'old' : 'new',
  line: m ? m[3] : n.line,
})

/** The class of the graph the reader went to, as its button is named. */
function wentTo(graph: ClassGraph, d: Drawing): string | null {
  if (!d.at) return null
  for (const [i, n] of graph.nodes.entries()) {
    if (n.ctx || n.file !== d.file) continue
    // A class of functions starts at the first of them.
    const k = n.members.findIndex((m) => m[3] === d.at!.line)
    if (n.line === d.at.line) return String(i)
    if (k >= 0) return `${i}:${k}`
  }
  return null
}

const DASH: Record<ClassLink, string> = { ext: '', impl: '6 4', uses: '4 3', tests: '0 5' }
const markerOf = (link: ClassLink) =>
  link === 'ext' || link === 'impl' ? 'class-tip' : 'class-arrow'
const lineHtml = (link: ClassLink, path: string, cls = '') =>
  `<path class="edge class-link is-${link}${cls}" d="${path}"${DASH[link] ? ` stroke-dasharray="${DASH[link]}"` : ''} marker-end="url(#${markerOf(link)})"/>`
const TIPS =
  '<defs><marker id="class-tip" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path class="class-tip" d="M1.5 1.5 11 6 1.5 10.5Z"/></marker><marker id="class-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path class="class-arrow" d="M2 1.5 9 5 2 8.5"/></marker></defs>'

/** The diagram, or an empty text when no class is in the scope. */
export function classesHtml(graph: ClassGraph, d: Drawing): string {
  const ids = scopeOf(graph, d.view, d.scope)
  if (!ids.length) return ''
  const isOpen = (n: ClassNode) => d.open.has(nameOf(n))
  const boxes = ids.map((id) => ({
    id,
    height: heightOf(graph.nodes[id], isOpen(graph.nodes[id])),
  }))
  const c = layClasses(boxes, graph.edges, d.room)
  // The keyboard goes through them as they read, row by row.
  ids.sort((a, b) => c.at.get(a)!.y - c.at.get(b)!.y || c.at.get(a)!.x - c.at.get(b)!.x)
  const now = wentTo(graph, d)
  const current = now === null ? null : Number(now.split(':')[0])
  const names = ids.flatMap((i) => [
    String(i),
    ...membersOf(graph.nodes[i], isOpen(graph.nodes[i])).shown.map((k) => `${i}:${k}`),
  ])
  const first = ids.find((i) => d.touched.has(i))
  const stop = [d.stop, now, first === undefined ? null : String(first)].find(
    (s) => s && names.includes(s),
  )
  const isHot = (l: Link) => l.from === current || l.to === current
  const lines = [...c.links]
    .sort((a, b) => Number(isHot(a)) - Number(isHot(b)))
    .map((l) => lineHtml(l.link, l.path, isHot(l) ? ' is-hot' : ''))
    .join('')
  const mark = d.view?.leftOut ? ICON.warn : d.step ? d.view!.steps.indexOf(d.step) + 1 : ''
  const said = d.view?.leftOut ? 'has lines in no flow' : 'in the selected step'
  const nodes = ids
    .map((i) => {
      const n = graph.nodes[i]
      const p = c.at.get(i)!
      const { shown, more } = membersOf(n, isOpen(n))
      const on = d.touched.get(i)
      const links = c.links
        .filter((l) => l.from === i)
        .map((l) => `${LINKS[l.link]} ${graph.nodes[l.to].name}`)
      const label = [
        n.name,
        `${n.test ? 'Test, ' : ''}${KINDS[n.kind]}`,
        n.ctx ? 'Not in this change, opens in Orca' : CHANGES[n.change],
        n.file,
        ...(links.length ? [links.join(', ')] : []),
        ...(on ? [said] : []),
      ].join('. ')
      const button = (name: string) =>
        `type="button" data-at="${name}" tabindex="${name === (stop ?? names[0]) ? 0 : -1}"${name === now ? ' aria-current="true"' : ''}`
      const members = shown
        .map((k) => {
          const m = n.members[k]
          const has = !!on?.has(k)
          // In a new or removed class each member is too.
          const own = m[5] !== 'same' && m[5] !== n.change ? CHANGES[m[5]] : ''
          const news = n.change === 'changed' && m[5] !== 'same' ? CHANGES[m[5]] : own
          const about = [called(m), VISIBLE[m[2]], news, has ? said : ''].filter(Boolean).join(', ')
          return `<button class="class-member${has ? ' is-touched' : ''}" ${button(`${i}:${k}`)} aria-label="${esc(about)}" title="${esc([called(m), VISIBLE[m[2]]].filter(Boolean).join(', '))}"><span class="class-member-name">${esc(called(m))}</span>${news ? `<span class="class-member-change">${news}</span>` : ''}</button>`
        })
        .join('')
      const left = on ? [...on].filter((k) => !shown.includes(k)).length : 0
      const rest = shown.length ? `${more} more` : count(more, 'member')
      const fold = folds(n)
        ? `<button class="class-more" type="button" data-more="${i}" tabindex="-1" aria-expanded="${isOpen(n)}" aria-label="${esc(isOpen(n) ? `Show fewer members of ${n.name}` : `Show ${rest} of ${n.name}`)}">${isOpen(n) ? 'Show fewer' : `${rest}${left ? `, ${left} in this step` : ''}`}</button>`
        : ''
      const about = `${n.test ? 'Test · ' : ''}${KINDS[n.kind]} · ${n.name === baseName(n.file) ? n.file.slice(0, -n.name.length - 1) || 'top folder' : baseName(n.file)}`
      const title = n.ctx ? `${n.file}, not in this change: opens in Orca` : n.file
      return `<div class="class-node is-${n.change}${n.ctx ? ' is-ctx' : ''}${on ? ' is-touched' : ''}${i === current ? ' is-current' : ''}" data-node="${i}" style="left:${p.x}px;top:${p.y}px;width:${c.box}px;height:${p.height}px"><button class="class-head" ${button(String(i))} aria-label="${esc(label)}" title="${esc(`${n.name}\n${title}`)}"><span class="class-line">${on ? `<span class="flow-num">${mark}</span>` : ''}<span class="class-name">${esc(n.name)}</span>${n.ctx ? ICON.openFile : ''}</span><span class="class-line">${tag(n.change)}<span class="class-about">${esc(about)}</span></span></button>${members}${fold}</div>`
    })
    .join('')
  return `<div class="chart-in ${flowClass(d.view)}" role="group" aria-label="Classes" style="width:${c.width}px;height:${c.height}px"><svg class="edges" width="${c.width}" height="${c.height}" aria-hidden="true">${TIPS}${lines}</svg>${nodes}</div>`
}

/** What each kind of line in the diagram means. */
export function legendHtml(graph: ClassGraph, d: Pick<Drawing, 'view' | 'scope'>): string {
  const ids = new Set(scopeOf(graph, d.view, d.scope))
  const there = new Set(graph.edges.filter(([a, b]) => ids.has(a) && ids.has(b)).map((e) => e[2]))
  return (Object.keys(LINKS) as ClassLink[])
    .filter((link) => there.has(link))
    .map(
      (link) =>
        `<span class="class-key"><svg width="28" height="12" aria-hidden="true">${lineHtml(link, 'M1,6 L27,6')}</svg>${LINKS[link]}</span>`,
    )
    .join('')
}

/** The choices over the diagram. */
export function scopeHtml(graph: ClassGraph, scope: Scope): string {
  const option = (name: string, text: string, on: boolean) =>
    `<button class="menu-seg-opt" type="button" data-scope="${name}" aria-pressed="${on}">${text}</button>`
  const tests = graph.nodes.some((n) => n.test)
    ? `<label class="toggle"><input type="checkbox" id="class-tests"${scope.tests ? ' checked' : ''} /><span class="toggle-track" aria-hidden="true"></span>Tests</label>`
    : ''
  return `<span class="menu-seg" role="group" aria-label="Classes to show">${option('flow', 'This flow', !scope.all)}${option('all', 'All', scope.all)}</span>${tests}`
}

/** The selected step under the diagram, and how many of the classes shown it touches. */
export function classStepHtml(graph: ClassGraph, d: Drawing): string {
  const { view: v, step: s } = d
  if (!v || !s) return ''
  const ids = new Set(scopeOf(graph, v, d.scope))
  const here = [...d.touched.keys()].filter((i) => ids.has(i)).length
  const hidden = d.touched.size - here
  const n = here ? count(here, 'class', 'classes') : hidden ? `${hidden} hidden` : 'No class'
  return `<span class="flow-num">${v.leftOut ? ICON.warn : v.steps.indexOf(s) + 1}</span><span class="class-step-text"><span class="class-step-flow" title="${esc(v.name)}">${esc(v.name)}</span><span class="class-step-name" title="${esc(s.label)}">${esc(s.label)}</span></span><span class="class-step-count">${n}</span>${moveHtml('prev', v)}${moveHtml('next', v)}`
}

const emptyHtml = (title: string, sub: string, action = '') =>
  `<div class="empty">${ICON.inbox}<p class="empty-title">${title}</p>${sub ? `<p class="empty-sub">${sub}</p>` : ''}${action}</div>`
/** What takes the diagram's place when it has nothing to show. */
export function noClassesHtml(graph: ClassGraph, d: Pick<Drawing, 'view' | 'scope'>): string {
  if (!graph.nodes.length)
    return emptyHtml(
      'No classes in this change',
      'Flow Review finds classes and functions in PHP, Python, JavaScript and TypeScript.',
    )
  const button = (name: string, text: string) =>
    `<button class="btn outline" type="button" data-scope="${name}">${text}</button>`
  const shows = (scope: Scope) => scopeOf(graph, d.view, scope).length > 0
  if (!d.scope.tests && shows({ ...d.scope, tests: true }))
    return emptyHtml('Only tests here', '', button('tests', 'Show tests'))
  if (!d.scope.all && shows({ ...d.scope, all: true }))
    return emptyHtml('No classes in this flow', '', button('all', 'Show all classes'))
  return emptyHtml('No class was changed', '')
}
