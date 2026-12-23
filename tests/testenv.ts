// Keeps tests away from the user's own files. Importing this module, before anything else in a test
// file, points HOME, the XDG folders and FLOW_REVIEW_HOME at fresh temporary folders for the whole
// test process, and drops git's and Orca's variables and the user's git config, so no test, and no
// program a test starts, reads or writes ~/.local/share/flow-review or ~/.gitconfig.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The HOME the test process was started with, kept to check nothing under it is used. */
export const REAL_HOME = process.env.HOME

/** A fresh temporary folder. */
export const temp = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'flow-review-')))

export const TEST_HOME = temp()
export const TEST_STORE = join(TEST_HOME, 'store')

// A test run inside an Orca session is no part of it either.
for (const name of Object.keys(process.env))
  if (/^(GIT_|ORCA_|CLAUDE_CODE_SESSION_ID$)/.test(name)) delete process.env[name]
Object.assign(process.env, {
  HOME: TEST_HOME,
  XDG_CONFIG_HOME: join(TEST_HOME, '.config'),
  XDG_CACHE_HOME: join(TEST_HOME, '.cache'),
  XDG_DATA_HOME: join(TEST_HOME, '.local', 'share'),
  FLOW_REVIEW_HOME: TEST_STORE,
  GIT_CONFIG_GLOBAL: join(TEST_HOME, '.gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
})
writeFileSync(
  join(TEST_HOME, '.gitconfig'),
  '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n',
)

export const CLI = fileURLToPath(new URL('../cli/flow-review', import.meta.url))

export type Ran = { out: string; err: string; code: number | null }

/** Runs a program with the test environment, then `env` on top. */
export function run(
  file: string,
  args: string[],
  options: { cwd?: string; input?: string; env?: Record<string, string> } = {},
): Ran {
  const done = spawnSync(file, args, {
    cwd: options.cwd ?? TEST_HOME,
    input: options.input ?? '',
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (done.error) throw done.error
  return { out: done.stdout, err: done.stderr, code: done.status }
}

/** A git repository in a temporary folder. */
export class Repo {
  readonly dir = temp()

  constructor() {
    this.git('init', '-q')
  }

  git(...args: string[]): string {
    const done = run('git', args, { cwd: this.dir })
    if (done.code !== 0) throw new Error(`git ${args.join(' ')}: ${done.err}`)
    return done.out
  }

  write(path: string, content: string | Uint8Array): this {
    const file = join(this.dir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
    return this
  }

  commit(message = 'change'): string {
    this.git('add', '-A')
    this.git('commit', '-q', '-m', message)
    return this.git('rev-parse', 'HEAD').trim()
  }
}
