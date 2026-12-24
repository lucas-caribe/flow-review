// The Classes tab: the classes and files that the steps of a flow point at, as a diagram, and the graph as the
// sidebar reads it. The markup is strings and no DOM is used, so the tests run it in Node;
// frontends/orca/ui/diagram.ts places the boxes, frontends/orca/ui/sidebar.ts puts them on the page and
// frontends/orca/ui/chart.ts moves them there.
import type {
  At,
  ClassChange,
  ClassGraph,
  ClassKind,
  ClassLink,
  ClassNode,
  FileEntry,
  Member,
  Ref,
  Review,
  Row,
  Step,
} from '../src/protocol'
import { layDiagram, type Diagram, type Tie } from './diagram'
import { baseName, refRanges, type Range, type View } from './model'
import { fileCheck, flowClass, moveHtml } from './panes'
import type { FileMark } from './ranges'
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

/** The rows of a file, or nothing while they are not there: only a reference to the old side needs them. */
type RowsAt = (file: FileEntry) => readonly Row[] | undefined

/** The lines a reference takes, as the graph counts them: on the new side, or on the old one of a deleted
 * file. A deleted line counts as the one before it. */
function linesOf(ref: Ref, file: FileEntry, rowsAt: RowsAt): Range[] {
  if ((ref.side === 'old') === (file.status === 'deleted')) return [[...ref.lines]]
  const rows = rowsAt(file) ?? []
  const taken = new Set(refRanges(rows, ref).flatMap(([a, b]) => spreadOut(a, b)))
  const lines: Range[] = []
  let line = 0
  rows.forEach((r, i) => {
    line = r[2] ?? line
    if (taken.has(i)) lines.push([line, line])
  })
  return lines
}
const spreadOut = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)

/** Whether a node stands for a file: its functions outside a class, or all of it. */
const isFile = (n: ClassNode): boolean => n.kind === 'module' || n.kind === 'config'

/** Nodes by their places in the graph, each with the places of its members that are touched, in the order
 * the references lead to them. */
export type Touched = Map<number, Set<number>>
/** The classes, functions and files that `refs` point at. Lines outside every class and function are the
 * file's own: they touch its node, or the class that comes next where the file has no node. */
export function touchedBy(
  graph: ClassGraph,
  refs: readonly Ref[],
  files: readonly FileEntry[],
  rowsAt: RowsAt,
): Touched {
  const out: Touched = new Map()
  for (const ref of refs) {
    const file = files.find((f) => f.path === ref.file)
    const lines = file && !ref.diff ? linesOf(ref, file, rowsAt) : []
    if (!lines.length) continue
    const has = (from: number, to: number) => lines.some(([a, b]) => a <= to && b >= from)
    const mine = graph.nodes.flatMap((n, i) => (n.file === ref.file && !n.ctx ? [[n, i]] : [])) as [
      ClassNode,
      number,
    ][]
    const take = (i: number, members: readonly number[]) =>
      out.set(i, new Set([...(out.get(i) ?? []), ...members]))
    let found = false
    for (const [n, i] of mine) {
      const members = n.members.flatMap((m, k) => (has(m[3], m[4]) ? [k] : []))
      if (isFile(n) ? !members.length : !has(n.line, n.end)) continue
      take(i, members)
      found = true
    }
    const own =
      mine.find(([n]) => isFile(n)) ?? mine.find(([n]) => n.line > lines[0][0]) ?? mine.at(-1)
    if (!found && own) take(own[1], [])
  }
  return out
}

/* What the diagram is drawn from. */

export type Drawing = {
  view: View | undefined
  step: Step | undefined
  /** What all the steps of the flow touch, and what the selected one does. */
  flow: Touched
  touched: Touched
  /** Whether the tests show too. */
  tests: boolean
  files: readonly FileEntry[]
  /** The boxes the reader opened, and those whose whole list shows, by `nameOf`. */
  open: ReadonlySet<string>
  full: ReadonlySet<string>
  /** The file and line the reader went to. */
  file: string | null
  at: At | null
  /** What is reviewed of each file. */
  marks: ReadonlyMap<string, FileMark>
  room: number
  /** The control that takes Tab, as its button is named. */
  stop?: string | null
}
/** What tells a class apart in a graph read anew. */
export const nameOf = (n: ClassNode): string => `${n.file} ${n.name}`

/** The boxes of the diagram, in the order the steps lead to them. */
export const boxesOf = (graph: ClassGraph, d: Pick<Drawing, 'flow' | 'tests'>): number[] =>
  [...d.flow.keys()].filter((i) => d.tests || !graph.nodes[i].test)

/** The lines of two boxes: what one is to the other, each way. */
type Pair = { a: number; b: number; ab?: ClassLink; ba?: ClassLink }
const isKin = (link?: ClassLink) => link === 'ext' || link === 'impl'
function pairsOf(graph: ClassGraph, ids: readonly number[]): Pair[] {
  const here = new Set(ids)
  const pairs = new Map<string, Pair>()
  for (const [from, to, link] of graph.edges) {
    if (from === to || !here.has(from) || !here.has(to)) continue
    const [a, b] = from < to ? [from, to] : [to, from]
    const pair = pairs.get(`${a} ${b}`) ?? { a, b }
    pair[from === a ? 'ab' : 'ba'] = link
    pairs.set(`${a} ${b}`, pair)
  }
  return [...pairs.values()]
}
/** A class goes under those that use it and under those it extends or implements. */
function tieOf({ a, b, ab, ba }: Pair): Tie {
  if (isKin(ab)) return { from: b, to: a, either: false }
  if (isKin(ba)) return { from: a, to: b, either: false }
  return ab ? { from: a, to: b, either: !!ba } : { from: b, to: a, either: false }
}

/* What a box holds, and how tall that makes it. */

/** The functions a list holds before the reader asks for the rest. */
const MOST = 6
const SIZE = {
  /** Beside the texts of a box, over and under those of its head together, and the check. */
  side: 8,
  around: 14,
  check: 16,
  name: 16,
  line: 14,
  /** A line of the list, the space around the list, and the line of a file's mark. */
  row: 20,
  list: 9,
  mark: 28,
}

/** How wide a text is about, in the page's font: the widths of its characters at 1px, by their kind. */
function wide(text: string, size: number): number {
  let sum = 0
  for (const c of text)
    sum += /[iIl.,:;'|! ]/.test(c)
      ? 0.29
      : /[fjrt()[\]{}"`-]/.test(c)
        ? 0.41
        : /[mMW@]/.test(c)
          ? 0.92
          : /[wNOQ%]/.test(c)
            ? 0.82
            : /[A-Z]/.test(c)
              ? 0.71
              : 0.61
  return sum * size * 1.03
}
const NAME = 12
const SMALL = 10.5

/** A name on one line, or on two when it is too long for one: cut where a word of it starts. */
export function nameLines(name: string, room: number): string[] {
  if (wide(name, NAME) <= room) return [name]
  const words = name.split(
    /(?<=[_-])(?=.)|(?<=[\p{Ll}\d])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?=\.)/u,
  )
  let first = words[0]
  let n = 1
  while (n < words.length && wide(first + words[n], NAME) <= room) first += words[n++]
  return n < words.length ? [first, words.slice(n).join('')] : [name]
}

const KINDS: Record<ClassKind, string> = {
  class: 'class',
  abstract: 'abstract class',
  interface: 'interface',
  trait: 'trait',
  enum: 'enum',
  module: 'file',
  config: 'file',
}
const CHANGES: Record<ClassChange, string> = {
  new: 'New',
  changed: 'Changed',
  same: '',
  removed: 'Removed',
}

/** What the change did to a box. That of a file is the file's own: what changed can be outside a function. */
function changeOf(n: ClassNode, files: readonly FileEntry[]): ClassChange {
  const file = isFile(n) && files.find((f) => f.path === n.file)
  if (!file) return n.change
  if (file.status === 'added') return 'new'
  if (file.status === 'deleted') return 'removed'
  return file.status !== 'unchanged' && file.added + file.removed ? 'changed' : 'same'
}

/** Where a box's code is: the folder of a file, or the file of a class. A class whose file has its name
 * says the folder instead. A box with less than `room` says less: the end of the folder, or a class alone
 * for an abstract one. */
function placeOf(n: ClassNode, room: number): string {
  const parts = n.file.split('/')
  const base = parts.pop()!
  const near = parts.slice(-2).join('/') || 'top folder'
  const says = isFile(n)
    ? [near, parts.at(-1) ?? near]
    : [KINDS[n.kind], KINDS[n.kind].replace('abstract ', '')].flatMap((kind) =>
        base.replace(/\.\w+$/, '') === n.name
          ? [`${kind} in ${near}`, `${kind} in ${parts.at(-1) ?? near}`]
          : [`${kind} in ${base}`],
      )
  return says.find((text) => wide(text, SMALL) <= room) ?? says.at(-1)!
}

type Content = {
  names: string[]
  place: string
  change: ClassChange
  /** The change has a line of its own. */
  apart: boolean
  /** What an open box holds: what it extends outside the flow, its functions, and how many are left out. */
  words: string[]
  members: number[]
  more: number
  /** It lists functions and has none to list. */
  none: boolean
  full: boolean
  open: boolean
}

const LINKS: Record<ClassLink, [does: string, done: string]> = {
  ext: ['extends', 'extended by'],
  impl: ['implements', 'implemented by'],
  uses: ['uses', 'used by'],
  tests: ['tests', 'tested by'],
}
/** What a class extends and implements that is not in the diagram. */
function outsideWords(graph: ClassGraph, i: number, here: ReadonlySet<number>): string[] {
  const of = (kind: ClassLink) => {
    const names = graph.edges
      .filter(([from, to, link]) => from === i && link === kind && !here.has(to))
      .map(([, to]) => graph.nodes[to].name)
    return names.length ? `${LINKS[kind][0]} ${names.join(', ')}` : ''
  }
  return [of('ext'), of('impl')].filter(Boolean)
}

function contentOf(
  graph: ClassGraph,
  d: Drawing,
  i: number,
  here: ReadonlySet<number>,
  width: number,
): Content {
  const n = graph.nodes[i]
  const room = width - 2 * SIZE.side
  const change = changeOf(n, d.files)
  const word = CHANGES[change] ? wide(CHANGES[change], SMALL) + SIZE.side : 0
  const place = placeOf(n, room - word)
  const on = d.touched.get(i)
  const asked = !on && d.open.has(nameOf(n))
  const all = on
    ? [...on].sort((a, b) => n.members[a][3] - n.members[b][3])
    : asked
      ? n.members.flatMap((m, k) => (m[5] === 'same' ? [] : [k]))
      : []
  const words = on || asked ? outsideWords(graph, i, here) : []
  const cut = all.length > MOST + 1
  const full = cut && d.full.has(nameOf(n))
  return {
    names: nameLines(n.name, room - SIZE.check),
    place,
    change,
    apart: !!word && wide(place, SMALL) + word > room,
    words,
    members: cut && !full ? all.slice(0, MOST) : all,
    more: cut ? all.length - MOST : 0,
    none: asked && !all.length,
    full,
    open: !!(words.length || all.length || asked),
  }
}
const headOf = (c: Content): number =>
  SIZE.around + c.names.length * SIZE.name + (c.apart ? 2 : 1) * SIZE.line
const heightOf = (c: Content, mark: boolean): number => {
  const rows = c.members.length + c.words.length + (c.more ? 1 : 0) + (c.none ? 1 : 0)
  return headOf(c) + (rows ? SIZE.list + rows * SIZE.row : 0) + (mark ? SIZE.mark : 0)
}

/** The box that shows what is reviewed of each file. A file with several boxes has one mark: it is on the
 * file's own box, or else on the first one, on a line that names the file (`named`). */
function markBoxes(graph: ClassGraph, ids: readonly number[]): Map<number, { named: boolean }> {
  const files = new Map<string, number[]>()
  for (const i of ids)
    files.set(graph.nodes[i].file, [...(files.get(graph.nodes[i].file) ?? []), i])
  return new Map(
    [...files.values()].map((of) => {
      const own = of.find((i) => isFile(graph.nodes[i]))
      return [own ?? of[0], { named: own === undefined && of.length > 1 }]
    }),
  )
}

/* The markup. */

const called = (m: Member) => (m[1] === 'method' || m[1] === 'function' ? `${m[0]}()` : m[0])

/** The class of a button's name, `<class>` or `<class>:<member>`, and the member. */
export function lineAt(graph: ClassGraph, name: string): [ClassNode, Member | undefined] | null {
  const [i, k] = name.split(':').map(Number)
  const n = graph.nodes[i]
  return n ? [n, k === undefined ? undefined : n.members[k]] : null
}
/** Where a click on a class or a member of it goes. */
export const placeAt = (graph: ClassGraph, n: ClassNode, m?: Member): At => ({
  diff: graph.diff,
  side: n.change === 'removed' ? 'old' : 'new',
  line: m ? m[3] : n.line,
})

/** The class of the diagram the reader went to, as its button is named. */
function wentTo(graph: ClassGraph, d: Drawing, ids: readonly number[]): string | null {
  if (!d.at) return null
  for (const i of ids) {
    const n = graph.nodes[i]
    if (n.file !== d.file) continue
    // The functions of a file start at the first of them.
    const k = n.members.findIndex((m) => m[3] === d.at!.line)
    if (n.line === d.at.line) return String(i)
    if (k >= 0) return `${i}:${k}`
  }
  return null
}

const TIPS =
  '<defs><marker id="class-tip" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="class-tip" d="M1.5 1.5 11 6 1.5 10.5Z"/></marker><marker id="class-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="class-arrow" d="M3 1.5 9 5 3 8.5"/></marker></defs>'
/** A line, with a tip at each end that something leads to. `start` and `end`: what leads there. */
const lineHtml = (path: string, start?: ClassLink, end?: ClassLink, more = '', cls = '') => {
  const tip = (at: string, link?: ClassLink) =>
    link ? ` marker-${at}="url(#${isKin(link) ? 'class-tip' : 'class-arrow'})"` : ''
  const dash = start === 'impl' || end === 'impl' ? ' stroke-dasharray="5 4"' : ''
  return `<path class="edge class-link${cls}" d="${path}"${dash}${tip('start', start)}${tip('end', end)}${more}/>`
}

/** The diagram, or an empty text when the flow has nothing to draw. */
export function classesHtml(graph: ClassGraph, d: Drawing): string {
  const ids = boxesOf(graph, d)
  if (!ids.length) return ''
  const here = new Set(ids)
  // Lines in no flow have nothing to do with each other: their files are listed.
  const pairs = d.view?.leftOut ? [] : pairsOf(graph, ids)
  const marked = markBoxes(graph, ids)
  const named = (i: number) => !!marked.get(i)?.named && d.marks.has(graph.nodes[i].file)
  const contents = new Map<number, Content>()
  const c = layDiagram(ids, pairs.map(tieOf), d.room, (i, width) => {
    const content = contentOf(graph, d, i, here, width)
    contents.set(i, content)
    return heightOf(content, named(i))
  })
  // The keyboard goes through them as they read, row by row.
  ids.sort((a, b) => c.at.get(a)!.y - c.at.get(b)!.y || c.at.get(a)!.x - c.at.get(b)!.x)
  const now = wentTo(graph, d, ids)
  const names = ids.flatMap((i) => [String(i), ...contents.get(i)!.members.map((k) => `${i}:${k}`)])
  const first = ids.find((i) => d.touched.has(i))
  const stop =
    [d.stop, now, first === undefined ? null : String(first)].find((s) => s && names.includes(s)) ??
    names[0]
  const boxes = ids.map((i) =>
    boxHtml(graph, d, i, c, contents.get(i)!, { now, stop, pairs }, named(i), marked.has(i)),
  )
  const apart =
    c.apart === null
      ? ''
      : `<p class="class-apart" style="top:${c.apart}px">No links to the others</p>`
  const lines = c.lines.length
    ? `<svg class="edges" width="${c.width}" height="${c.apart ?? c.height}" aria-hidden="true">${TIPS}${linesHtml(c, d, pairs)}</svg>`
    : ''
  return `<div class="chart-in ${flowClass(d.view)}" role="group" aria-label="Classes and files of this flow" style="width:${c.width}px;height:${c.height}px">${lines}${apart}${boxes.join('')}</div>`
}

/** The lines: faint, then those between two boxes of the selected step, over them. */
function linesHtml(c: Diagram, d: Drawing, pairs: readonly Pair[]): string {
  const isHot = (l: Diagram['lines'][number]) => d.touched.has(l.upper) && d.touched.has(l.lower)
  return [...c.lines]
    .sort((a, b) => Number(isHot(a)) - Number(isHot(b)))
    .map((l) => {
      const p = pairs.find((x) =>
        x.a === l.upper ? x.b === l.lower : x.a === l.lower && x.b === l.upper,
      )!
      const [down, up] = p.a === l.upper ? [p.ab, p.ba] : [p.ba, p.ab]
      return lineHtml(
        l.path,
        up,
        down,
        ` data-ends="${l.upper} ${l.lower}"`,
        isHot(l) ? ' is-hot' : '',
      )
    })
    .join('')
}

function boxHtml(
  graph: ClassGraph,
  d: Drawing,
  i: number,
  c: Diagram,
  is: Content,
  { now, stop, pairs }: { now: string | null; stop: string; pairs: readonly Pair[] },
  named: boolean,
  marked: boolean,
): string {
  const n = graph.nodes[i]
  const p = c.at.get(i)!
  const on = d.touched.has(i)
  const said = d.view?.leftOut ? 'Has lines in no flow' : 'In the selected step'
  const links = pairs.flatMap(({ a, b, ab, ba }) => {
    if (a !== i && b !== i) return []
    const name = graph.nodes[a === i ? b : a].name
    const [out, into] = a === i ? [ab, ba] : [ba, ab]
    return [out && `${LINKS[out][0]} ${name}`, into && `${LINKS[into][1]} ${name}`].filter(Boolean)
  })
  const label = [
    n.name,
    `${n.test ? 'Test, ' : ''}${isFile(n) ? `file in ${placeOf(n, Infinity)}` : placeOf(n, Infinity)}`,
    CHANGES[is.change] || 'Not changed',
    ...(on ? [said] : []),
    ...(links.length ? [links.join(', ')] : []),
  ].join('. ')
  const button = (name: string) =>
    `type="button" data-at="${name}" tabindex="${name === stop ? 0 : -1}"${name === now ? ' aria-current="true"' : ''}`
  const change = CHANGES[is.change]
    ? `<span class="class-change is-${is.change}">${CHANGES[is.change]}</span>`
    : ''
  const place = `<span class="class-place">${esc(is.place)}</span>`
  const under = is.apart
    ? `<span class="class-line">${place}</span><span class="class-line">${change}</span>`
    : `<span class="class-line">${place}${change}</span>`
  const head = `<button class="class-head" ${button(String(i))} aria-expanded="${is.open}" aria-label="${esc(label)}" title="${esc(`${n.name}\n${n.file}`)}" style="height:${headOf(is)}px">${is.names.map((x) => `<span class="class-name">${esc(x)}</span>`).join('')}${under}</button>`
  const mark = marked ? d.marks.get(n.file) : undefined
  const check = fileCheck(n.file, mark).html
  const list = [
    ...is.words.map((text) => `<p class="class-words" title="${esc(text)}">${esc(text)}</p>`),
    ...is.members.map((k) => {
      const m = n.members[k]
      const news = CHANGES[m[5]]
      return `<button class="class-member" ${button(`${i}:${k}`)} aria-label="${esc([called(m), news].filter(Boolean).join(', '))}" title="${esc(called(m))}">${esc(called(m))}</button>`
    }),
    ...(is.none
      ? [`<p class="class-words">${n.members.length ? 'None changed' : 'No functions'}</p>`]
      : []),
    ...(is.more
      ? [
          `<button class="class-more" type="button" data-more="${i}" tabindex="-1" aria-expanded="${is.full}" aria-label="${esc(is.full ? `Show fewer functions of ${n.name}` : `Show ${is.more} more functions of ${n.name}`)}">${is.full ? 'Show fewer' : `${is.more} more`}</button>`,
        ]
      : []),
  ]
  const foot =
    named && mark
      ? `<div class="class-file">${check}<span title="${esc(n.file)}">All of ${esc(baseName(n.file))}</span></div>`
      : ''
  return `<div class="class-node${on ? ' is-touched' : ''}" data-node="${i}" style="left:${p.x}px;top:${p.y}px;width:${c.box}px;height:${p.height}px">${head}${named ? '' : check}${list.length ? `<div class="class-list">${list.join('')}</div>` : ''}${foot}</div>`
}

/** What the tips of the lines mean, where the diagram has more than one kind. */
export function legendHtml(graph: ClassGraph, d: Pick<Drawing, 'view' | 'flow' | 'tests'>): string {
  const pairs = d.view?.leftOut ? [] : pairsOf(graph, boxesOf(graph, d))
  const there = new Set(pairs.flatMap((p) => [p.ab, p.ba]))
  if (!there.has('ext') && !there.has('impl')) return ''
  return (['ext', 'impl', 'uses'] as const)
    .filter((link) => there.has(link))
    .map(
      (link) =>
        `<span class="class-key"><svg width="28" height="12" aria-hidden="true">${lineHtml('M1,6 L27,6', undefined, link)}</svg>${LINKS[link][0]}</span>`,
    )
    .join('')
}

/** The line over the diagram: the selected flow, which is a menu of them all, and whether the tests show.
 * `tests` is null where the flow has none, or while that is not known. */
export function classBarHtml(
  views: readonly View[],
  v: View | undefined,
  tests: boolean | null,
): string {
  if (!v) return ''
  const at = v.leftOut ? ICON.warn : views.indexOf(v) + 1
  return `<button class="flow-field" type="button" data-menu="flows" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`Flow: ${v.name}`)}" title="${esc(v.name)}"><span class="flow-num">${at}</span><span class="picker-label">${esc(v.name)}</span>${ICON.chevron}</button><label class="toggle"${tests === null ? ' title="No tests in this flow"' : ''}><input type="checkbox" data-tests${tests ? ' checked' : ''}${tests === null ? ' disabled' : ''} /><span class="toggle-track" aria-hidden="true"></span>Tests</label>`
}

/** The selected step, under the diagram. It says when nothing in the diagram is of the step. */
export function classStepHtml(
  graph: ClassGraph | null,
  d: Drawing | null,
  v?: View,
  s?: Step,
): string {
  if (!v || !s) return ''
  const i = v.steps.indexOf(s)
  const ids = graph && d && new Set(boxesOf(graph, d))
  const lit = !ids?.size || [...d!.touched.keys()].some((k) => ids.has(k))
  const none = lit
    ? ''
    : `<span class="class-step-none">${d!.touched.size ? 'Only in tests, not shown' : 'Nothing in the diagram'}</span>`
  return `<span class="flow-num">${v.leftOut ? ICON.warn : i + 1}</span><span class="class-step-text"><span class="class-step-name" title="${esc(s.label)}">${esc(s.label)}</span>${none}</span><span class="class-step-at">${v.leftOut ? 'File' : 'Step'} ${i + 1} of ${v.steps.length}</span>${moveHtml('prev', v)}${moveHtml('next', v)}`
}

const emptyHtml = (title: string, sub: string, action = '') =>
  `<div class="empty">${ICON.inbox}<p class="empty-title">${title}</p>${sub ? `<p class="empty-sub">${sub}</p>` : ''}${action}</div>`
/** What takes the diagram's place when it has nothing to show. */
export function noClassesHtml(graph: ClassGraph, d: Pick<Drawing, 'flow'>): string {
  if (!graph.nodes.length)
    return emptyHtml(
      'No classes in this change',
      'Flow Review finds classes and functions in PHP, Python, JavaScript and TypeScript.',
    )
  if (d.flow.size)
    return emptyHtml(
      'This flow points only at tests',
      '',
      '<button class="btn outline" type="button" data-tests>Show tests</button>',
    )
  return emptyHtml('No classes in this flow', 'Its steps point at no class, function or code file.')
}
