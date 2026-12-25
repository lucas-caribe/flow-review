// What the tests that use the worker, the command or the HTML page run in. Importing this module, before
// anything else in a test file, points HOME, the XDG folders and FLOW_REVIEW_HOME at fresh temporary
// folders, drops git's and Orca's variables, and lets no program start: the worker's go to the stand-ins of
// this folder. Times and random values are the same in each run of a test, as the saved answers of the
// command need (tests/testcommand.ts).
import childProcess from 'node:child_process'
import crypto from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mountWorker as mount, test as nodeTest } from 'orca/testing'
import { PROGRAMS } from '../frontends/orca/src/run'
import { begin, finish, record, take } from './testcommand'

export const WINDOWS = process.platform === 'win32'
/** Why a test is skipped on Windows, and false elsewhere. */
export const NO_MODES = WINDOWS && 'Windows keeps no POSIX modes'

/** The folder tests make theirs in. Windows can name it in its short form (RUNNER~1), which the command never
 * prints. */
const TMP = realpathSync.native(tmpdir())
export const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
export const CLI = join(ROOT, 'cli', 'flow-review')
const freshFolder = () => mkdtempSync(join(TMP, 'flow-review-'))
export const TEST_HOME = freshFolder()
export const TEST_STORE = join(TEST_HOME, 'store')

for (const name of Object.keys(process.env))
  if (/^(GIT_|ORCA_|CLAUDE_CODE_SESSION_ID$)/.test(name)) delete process.env[name]
Object.assign(process.env, {
  XDG_CONFIG_HOME: join(TEST_HOME, '.config'),
  XDG_CACHE_HOME: join(TEST_HOME, '.cache'),
  XDG_DATA_HOME: join(TEST_HOME, '.local', 'share'),
  FLOW_REVIEW_HOME: TEST_STORE,
})
/** Makes `home` the home folder. */
export function setHome(home: string): void {
  process.env.HOME = home
  // Where Windows has it.
  if (WINDOWS) process.env.USERPROFILE = home
}
setHome(TEST_HOME)

export type Told = { code: number; out: string; err: string; data?: string }
type Said = { stdout: Buffer | string; stderr: Buffer | string }
type Stdin = { on(): void; end(text: string): void }
type StandIn = (
  args: string[],
  options: { cwd?: string; env: NodeJS.ProcessEnv },
) => Promise<Said> & { child?: { stdin: Stdin } }

/** What answers for a program, by its path. */
const programs = new Map<string, StandIn>()
export const answerFor = (file: string, standIn: StandIn): void => void programs.set(file, standIn)

/** The variables that say which Orca session a command runs in. */
const SESSION = [
  'ORCA_AGENT_SESSION_ID',
  'ORCA_TERMINAL_HANDLE',
  'ORCA_PANE_KEY',
  'ORCA_WORKSPACE_ID',
]

/** What the worker starts for Python: on Windows a file it finds on the PATH. */
export const PYTHON = WINDOWS ? join(TEST_HOME, 'bin', 'python.exe') : 'python3'
if (WINDOWS) {
  mkdirSync(dirname(PYTHON))
  writeFileSync(PYTHON, '')
  process.env.PATH = dirname(PYTHON)
}
/** The command that agents are given while the launcher is at `path`, a plain one outside the home folder. */
export const typed = (path: string): string =>
  WINDOWS ? `python -I ${path.replaceAll('\\', '/')}` : path

/** The `flow-review` command as the worker runs it, from its saved answers. */
answerFor(PYTHON, ([isolated, cli, ...args], { env }) => {
  if (WINDOWS && cli === '-c') {
    const stdout = JSON.stringify([[3, 9], PYTHON])
    return Object.assign(Promise.resolve({ stdout, stderr: '' }), {})
  }
  if (isolated !== '-I' || cli !== CLI) throw new Error(`a test runs python3 ${isolated} ${cli}`)
  let given = ''
  const run = async () => {
    // The input comes right after the start.
    await Promise.resolve()
    const session = Object.fromEntries(SESSION.flatMap((n) => (env[n] ? [[n, env[n]]] : [])))
    const asked = { store: env.FLOW_REVIEW_HOME, args, given, env: session }
    const { code, out, err } = take(asked) as Told
    await new Promise((done) => setImmediate(done))
    const said = { stdout: Buffer.from(out), stderr: Buffer.from(err) }
    if (code) throw Object.assign(new Error(`exit code ${code}`), { code, ...said })
    return said
  }
  const stdin = { on() {}, end: (text: string) => void (given = text) }
  return Object.assign(run(), { child: { stdin } })
})

/** How the worker starts a program, for the test that looks at it (tests/guard.test.ts). */
export const start = PROGRAMS.run
PROGRAMS.run = ((file: string, args: string[], options: Parameters<StandIn>[1]) => {
  const standIn = programs.get(file)
  if (!standIn) throw new Error(`a test starts a program: ${file} ${args.join(' ')}`)
  return standIn(args, options)
}) as unknown as typeof PROGRAMS.run

if (!record) {
  const refuse = (what: unknown) => {
    const file = typeof what === 'string' ? what : (what as { file?: string } | undefined)?.file
    throw new Error(`a test starts a program: ${file}`)
  }
  // Every other way to start one ends in `spawn`.
  Object.assign(childProcess.ChildProcess.prototype, { spawn: refuse })
  Object.assign(childProcess, { spawnSync: refuse, execFileSync: refuse, execSync: refuse })
}

/** Mounts the worker and waits for its launcher, which on Windows is written once Python is found. */
export const mountWorker: typeof mount = async (...given) => {
  const worker = await mount(...given)
  await new Promise((done) => setImmediate(done))
  return worker
}

let made = 0
crypto.randomBytes = ((size: number) =>
  crypto.createHash('sha256').update(`${made++}`).digest().subarray(0, size)) as never
globalThis.crypto.getRandomValues = ((into: Uint8Array) => {
  into.set(crypto.randomBytes(into.length))
  return into
}) as never
syncBuiltinESMExports()

/** A later moment each time, for the HTML page. */
export const tick = (): number => Date.UTC(2026, 0, 2) + made++

/** The command's clock starts at the new year (tests/support/case.py), and this one a second later. */
const NEW_YEAR = Date.UTC(2026, 0, 1)
const real = Date.now
let started = real()
const now = () => NEW_YEAR + 1000 + real() - started
globalThis.Date = class extends Date {
  constructor(...args: []) {
    super(...((args.length ? args : [now()]) as []))
  }
  static now = now
} as DateConstructor

let folder = TEST_HOME
let folders = 0
/** A fresh temporary folder. */
export function temp(): string {
  const dir = join(folder, `t${++folders}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** A test with folders, times and random values of its own, and the answers saved for it. `skipped` is why it
 * does not run here. */
export const test = (
  name: string,
  body: () => unknown,
  skipped: string | false = false,
): Promise<void> =>
  // Node's own `test`, which takes options too.
  (nodeTest as (name: string, options: object, body: () => unknown) => Promise<void>)(
    name,
    { skip: skipped },
    async () => {
      folder = freshFolder()
      folders = made = 0
      started = real()
      begin(name, { '{tmp}': folder, '{home}': TEST_HOME, '{root}': ROOT })
      await body()
      finish()
    },
  )

/** A git repository, by default in a new temporary folder. Its files are there; what git would hold of it is
 * in the test's saved steps. */
export class Repo {
  constructor(readonly dir = temp()) {
    mkdirSync(dir, { recursive: true })
    this.step('new')
  }

  private step(what: string, ...args: unknown[]): unknown {
    return take({ repo: this.dir, do: what, args })
  }

  write(path: string, content: string | Uint8Array): this {
    const file = join(this.dir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
    const bytes = typeof content !== 'string' && Buffer.from(content).toString('base64')
    this.step('write', path, bytes ? { base64: bytes } : content)
    return this
  }

  remove(path: string): this {
    rmSync(join(this.dir, path))
    this.step('remove', path)
    return this
  }

  /** A link at `path` to `target`. */
  link(target: string, path: string): this {
    symlinkSync(target, join(this.dir, path))
    this.step('link', target, path)
    return this
  }

  commit(): string {
    return this.step('commit') as string
  }

  /** A new branch at HEAD, checked out. */
  branch(name: string): this {
    this.step('switch', name, true)
    return this
  }

  dropBranch(name: string): this {
    this.step('drop_branch', name)
    return this
  }

  /** A remote branch at HEAD. */
  remote(name: string): this {
    this.step('remote', name)
    return this
  }
}
