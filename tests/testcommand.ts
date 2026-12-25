// The answers of the `flow-review` command that these tests take, saved for each test in fixtures/command and
// checked against the command by tests/command/test_recorded.py. A test's steps are the changes it makes, of a
// repository or of the store, in their order. Between two of them, what is only read has one answer, which is
// saved at the first step and at each later one where it is another.
// `npm run fixtures` writes them anew, with the command running.
import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const record = !!process.env.RECORD_FIXTURES

type Marks = Record<string, number>
type Step = { do?: unknown; got?: unknown; marks?: Marks; reads?: [unknown, unknown][] }
/** A text of an answer; one that is JSON is kept as its value. */
type Text = string | { lines: unknown } | { line: unknown }
type Saved = { texts: Text[]; tests: Record<string, Step[]> }

const HERE = fileURLToPath(new URL('.', import.meta.url))
/** The test file that runs: Node gives each a process of its own. */
const RUNS = process.argv[1] ?? ''
/** The folder of the code it tests, whose `tests` folder it is in, or this folder, `tests` itself. */
const OF = realpathSync(dirname(RUNS)) === resolve(HERE) ? dirname(RUNS) : dirname(dirname(RUNS))
const NAME = [basename(OF), basename(RUNS).replace(/\.test\.ts$/, '')].join('-')
const FILE = join(HERE, 'fixtures', 'command', `${NAME}.json`)
const saved: Saved =
  record || !existsSync(FILE) ? { texts: [], tests: {} } : JSON.parse(readFileSync(FILE, 'utf8'))

let steps: Step[] = [{}]
let at = 0
/** What was read up to this step, with its last answer. */
let told = new Map<string, unknown>()
let test = ''
let names: [string, string][] = []

const WINDOWS = process.platform === 'win32'

/** `value` with `change` made to each text in it. */
function deep(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((v) => deep(v, change))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [change(k), deep(v, change)]))
}
const swapped = (pairs: [string, string][]) => (text: string) =>
  pairs.reduce((all, [from, to]) => all.replaceAll(from, to), text)

/** On Windows: what can part two names of a path, in a text or in JSON, and what comes below a folder. */
const PARTED = String.raw`(?:/|\\\\?)`
const BELOW = String.raw`((?:${PARTED}(?:it's a store|[\w.-]+))*)`
/** `text` as a pattern that finds it. */
const escaped = (text: string) => text.replace(/[^\w]/g, '\\$&')
/** A text of Windows with the folders by name and each path as it is on Linux. */
const linux = (text: string): string =>
  names.reduce((all, [folder, name]) => {
    // A text that is a path as a whole can hold any character.
    const whole = /^(?:--[a-z]+=)?/.exec(all)![0]
    if (all.startsWith(folder, whole.length) && !/["\n]/.test(all))
      return whole + name + all.slice(whole.length + folder.length).replaceAll('\\', '/')
    const spelled = folder.split('\\').map(escaped)
    return all.replace(
      new RegExp(spelled.join(PARTED) + BELOW, 'g'),
      (_, below: string) => name + below.replace(new RegExp(PARTED, 'g'), '/'),
    )
  }, text)
/** A text of the file as the command writes it on Windows. */
const windows = (text: string): string => {
  const part = /^[[{]/.test(text) ? '\\\\' : '\\'
  return names.reduce(
    (all, [folder, name]) =>
      all.replace(
        new RegExp(escaped(name) + BELOW, 'g'),
        (_, below: string) => folder.split('\\').join(part) + below.replaceAll('/', part),
      ),
    text,
  )
}

/** `value` with the test's folders under the names they have in the file, and back. */
const named = (value: unknown): unknown => deep(value, WINDOWS ? linux : swapped(names))
const here = (value: unknown): unknown =>
  deep(value, WINDOWS ? windows : swapped(names.map(([folder, name]) => [name, folder])))

/** The commands that change nothing. */
const READS = ['branches', 'changes', 'compare', 'feedback', 'guide', 'list', 'place', 'ranges']
READS.push('classes', 'repos', 'requests', 'rows', 'show', 'state')
function isRead(asked: { args?: string[] }): boolean {
  if (!asked.args) return 'contents' in asked
  const [name, ...rest] = asked.args
  if (name === 'refresh') return rest.includes('--check')
  return name === 'send' ? rest.includes('--preview') : READS.includes(name)
}

const isRun = (told: unknown): told is Record<string, unknown> =>
  !!told && typeof told === 'object' && 'code' in told
const mapped = (told: unknown, text: (value: never) => unknown): unknown =>
  isRun(told)
    ? Object.fromEntries(
        Object.entries(told).map(([k, v]) => [k, k === 'code' ? v : text(v as never)]),
      )
    : told
const written = (kept: Text): string => {
  if (typeof kept === 'string') return kept
  return 'lines' in kept
    ? `${JSON.stringify(kept.lines, null, 2)}\n`
    : `${JSON.stringify(kept.line)}\n`
}
function keptAs(text: string): Text {
  if (!/^[[{]/.test(text)) return text
  try {
    const value: unknown = JSON.parse(text)
    return [{ lines: value }, { line: value }].find((kept) => written(kept) === text) ?? text
  } catch {
    return text
  }
}
/** An answer as it is in the file, which holds each text once; and back. */
const places = new Map<string, number>()
const packed = (told: unknown) =>
  mapped(told, (text: string) => {
    if (!places.has(text)) places.set(text, saved.texts.push(keptAs(text)) - 1)
    return places.get(text)
  })
const unpacked = (told: unknown) => mapped(told, (n: number) => written(saved.texts[n]))

/** The file, with a line for each text, step and answer. */
function fileText(): string {
  const list = (items: string[]) => (items.length ? `[\n${items.join(',\n')}\n]` : '[]')
  const step = ({ reads, ...rest }: Step) =>
    reads!.length
      ? `${text(rest).replace(/}$/, Object.keys(rest).length ? ',' : '')}"reads":${list(reads!.map(text))}}`
      : text(rest)
  const tests = Object.entries(saved.tests).map(
    ([name, all]) => `${text(name)}: ${list(all.map(step))}`,
  )
  return `{"texts": ${list(saved.texts.map(text))},\n"tests": {\n${tests.join(',\n')}\n}}\n`
}

/** The command itself, asked one thing at a time. */
let ask: ((request: unknown) => { got: unknown; marks: Marks }) | null = null
function connect() {
  const folder = mkdtempSync(join(tmpdir(), 'flow-review-player-'))
  const pipes = ['requests', 'answers'].map((name) => join(folder, name))
  execFileSync('mkfifo', pipes)
  const player = spawn('python3', ['-B', '-m', 'tests.support.player', ...pipes], {
    cwd: dirname(HERE),
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  player.unref()
  process.on('exit', () => {
    player.kill()
    rmSync(folder, { recursive: true })
    if (!Object.keys(saved.tests).length) return
    for (const all of Object.values(saved.tests)) {
      const before = new Map<string, string>()
      for (const step of all) {
        if ('got' in step) step.got = packed(step.got)
        const reads = step.reads!.map(([asked, got]): [unknown, unknown] => [asked, packed(got)])
        step.reads = reads.filter(([asked, got]) => before.get(text(asked)) !== text(got))
        for (const [asked, got] of step.reads) before.set(text(asked), text(got))
      }
    }
    mkdirSync(dirname(FILE), { recursive: true })
    writeFileSync(FILE, fileText())
  })
  return (request: unknown) => {
    writeFileSync(pipes[0], JSON.stringify(request))
    const told = JSON.parse(readFileSync(pipes[1], 'utf8'))
    if (told?.error) throw new Error(told.error)
    return told
  }
}

/** Starts a test, whose folders are `folders`, by the names they have in the file. */
export function begin(name: string, folders: Record<string, string>): void {
  test = name
  at = 0
  names = Object.entries(folders).map(([key, folder]) => [folder, key])
  steps = record ? [{ reads: [] }] : (saved.tests[name] ?? [{}])
  told = new Map()
  if (!record) return reached()
  ask ??= connect()
  ask('begin')
}

export function finish(): void {
  if (!record || (steps.length === 1 && !steps[0].reads!.length)) return
  readAgain()
  // In one order, whichever was asked first.
  for (const { reads } of steps) reads!.sort(([a], [b]) => (text(a) < text(b) ? -1 : 1))
  saved.tests[test] = steps
}

const text = (value: unknown) => JSON.stringify(value)
const same = (a: unknown, b: unknown) => text(a) === text(b)
const missing = (asked: unknown) =>
  new Error(`no saved answer to ${JSON.stringify(asked).slice(0, 500)}: run npm run fixtures`)

/** What the command, git or the store answers to `asked`, at this point of the test. */
export function take(asked: object): unknown {
  const wanted = named(asked)
  if (isRead(asked)) return here(record ? readNow(wanted) : unpacked(readSaved(wanted)))
  if (record) change(wanted)
  else if (!steps[at + 1] || !same(steps[at + 1].do, wanted)) throw missing(wanted)
  at++
  if (!record) reached()
  for (const [store, count] of Object.entries(here(steps[at].marks ?? {}) as Marks))
    mark(store, count)
  return here(record ? steps[at].got : unpacked(steps[at].got))
}

function change(wanted: unknown): void {
  readAgain()
  const { got, marks } = ask!(wanted)
  const before: Marks = Object.assign({}, ...steps.map((s) => s.marks))
  const changed = Object.entries(marks).filter(([store, count]) => before[store] !== count)
  const step: Step = { do: wanted, got }
  if (changed.length) step.marks = Object.fromEntries(changed)
  steps.push({ ...step, reads: [] })
}
/** A page may ask any of what it asked so far a moment sooner or later than it does now. */
function readAgain(): void {
  const asked = steps.flatMap((s) => (s.reads ?? []).map(([question]) => question))
  for (const question of asked) readNow(question)
}
function readNow(wanted: unknown): unknown {
  const reads = steps[at].reads!
  const known = reads.find(([question]) => same(question, wanted))
  if (known) return known[1]
  const { got } = ask!(wanted)
  reads.push([wanted, got])
  return got
}
/** Takes over the answers that are others from this step on. */
function reached(): void {
  for (const [asked, got] of steps[at].reads ?? []) told.set(text(asked), got)
}
function readSaved(wanted: unknown): unknown {
  if (!told.has(text(wanted))) throw missing(wanted)
  return told.get(text(wanted))
}

/** The database file, as far as the worker looks at it: SQLite counts the commits in bytes 24 to 27. */
export function mark(store: string, count: number): void {
  mkdirSync(store, { recursive: true })
  const head = Buffer.alloc(28)
  head.writeUInt32BE(count, 24)
  writeFileSync(join(store, 'reviews.db'), head)
}
