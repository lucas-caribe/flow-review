// The answers of the `flow-review` command that these tests take, saved for each test in fixtures/command and
// checked against the command by tests/command/test_recorded.py. A test's steps are the changes it makes, of a
// repository or of the store, in their order. Between two of them, what is only read has one answer.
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
type Saved = { texts: string[]; tests: Record<string, Step[]> }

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
/** An answer as it is in the file, which holds each text once; and back. */
const packed = (told: unknown) =>
  mapped(told, (text: string) => {
    const known = saved.texts.indexOf(text)
    return known < 0 ? saved.texts.push(text) - 1 : known
  })
const unpacked = (told: unknown) => mapped(told, (n: number) => saved.texts[n])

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
    for (const step of Object.values(saved.tests).flat()) {
      if ('got' in step) step.got = packed(step.got)
      step.reads = step.reads!.map(([asked, got]) => [asked, packed(got)])
    }
    mkdirSync(dirname(FILE), { recursive: true })
    writeFileSync(FILE, `${JSON.stringify(saved, null, 1)}\n`)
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
  if (!record) return
  ask ??= connect()
  ask('begin')
}

export function finish(): void {
  if (!record || (steps.length === 1 && !steps[0].reads!.length)) return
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
  for (const [store, count] of Object.entries(here(steps[at].marks ?? {}) as Marks))
    mark(store, count)
  return here(record ? steps[at].got : unpacked(steps[at].got))
}

function change(wanted: unknown): void {
  // A page may ask any of what it asked so far a moment sooner or later than it does now.
  const asked = steps.flatMap((s) => (s.reads ?? []).map(([question]) => question))
  for (const question of asked) readNow(question)
  const { got, marks } = ask!(wanted)
  const before: Marks = Object.assign({}, ...steps.map((s) => s.marks))
  const changed = Object.entries(marks).filter(([store, count]) => before[store] !== count)
  const step: Step = { do: wanted, got }
  if (changed.length) step.marks = Object.fromEntries(changed)
  steps.push({ ...step, reads: [] })
}
function readNow(wanted: unknown): unknown {
  const reads = steps[at].reads!
  const known = reads.find(([question]) => same(question, wanted))
  if (known) return known[1]
  const { got } = ask!(wanted)
  reads.push([wanted, got])
  return got
}
function readSaved(wanted: unknown): unknown {
  const known = steps[at]?.reads?.find(([question]) => same(question, wanted))
  if (!known) throw missing(wanted)
  return known[1]
}

/** The database file, as far as the worker looks at it: SQLite counts the commits in bytes 24 to 27. */
export function mark(store: string, count: number): void {
  mkdirSync(store, { recursive: true })
  const head = Buffer.alloc(28)
  head.writeUInt32BE(count, 24)
  writeFileSync(join(store, 'reviews.db'), head)
}
