// Runs Orca's command-line tool for what the host API does not do: open a file of a review at a line
// (`editor.open` takes none), and show the review panel in the sidebar. The page names the review, the
// path and the line; all three are checked here.
import { execFile } from 'node:child_process'
import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { promisify } from 'node:util'
import type { Review } from './protocol'
import { refuse, searchPath } from './reviews'

const run = promisify(execFile)
const TIMEOUT_MS = 20_000

const SCREEN_READERS = ['/usr/bin/orca', '/bin/orca']
function executable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK)
    return statSync(p).isFile()
  } catch {
    return false
  }
}

/** Orca's command-line tool, found where Orca installs it and never on the PATH: on Linux
 * `/usr/bin/orca` is the GNOME screen reader. */
export function findOrcaCli(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
  usable: (p: string) => boolean = executable,
): string | null {
  const candidates = [
    env.ORCA_CLI_COMMAND,
    env.ORCA_CLI_BIN_DIR && join(env.ORCA_CLI_BIN_DIR, 'orca'),
    platform === 'linux' &&
      env.ORCA_USER_DATA_PATH &&
      join(env.ORCA_USER_DATA_PATH, 'linux-orca-cli-shim', 'orca'),
    platform === 'linux' && join(home, '.config', 'orca', 'linux-orca-cli-shim', 'orca'),
  ]
  for (const c of candidates)
    if (c && isAbsolute(c) && !SCREEN_READERS.includes(c) && usable(c)) return c
  return null
}

/** The working tree's file at `path` of a review, as an absolute path. A path that leaves the
 * review's root, by `..`, as an absolute path or through a symlink, is refused. */
export function workingFile(review: Pick<Review, 'root' | 'files'>, path: unknown): string {
  if (typeof path !== 'string' || !path || path.length > 4096 || path.includes('\0'))
    throw refuse('Invalid path')
  if (isAbsolute(path) || path.split(/[/\\]/).includes('..'))
    throw refuse(`${path} is outside the review's folder`)
  const listed = review.files.find((f) => f.path === path)
  if (!listed) throw refuse(`${path} is not a file of this review`)
  if (listed.status === 'deleted')
    throw refuse(`${path} is deleted in this change: there is no file to open`)
  const file = join(review.root, path)
  let real: string
  let root: string
  try {
    root = realpathSync(review.root)
    real = realpathSync(file)
  } catch (cause) {
    throw new Error(`${path} is not in the working tree now`, { cause })
  }
  if (!real.startsWith(root.endsWith(sep) ? root : root + sep))
    throw refuse(`${path} leads outside the review's folder`)
  if (!statSync(real).isFile()) throw refuse(`${path} is not a file`)
  return file
}

export function lineNumber(line: unknown): number {
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 1 || line > 2 ** 31 - 1)
    throw refuse('Invalid line')
  return line
}

/** The arguments of the open command. `file` is absolute, so it never reads as an option. */
export const openArgs = (file: string, line: number): string[] => [
  'file',
  'open',
  file,
  '--line',
  String(line),
  '--focus',
]

/** Runs Orca's command-line tool. `what` names what failed, in the error the page shows. */
async function runOrca(bin: string | null, args: string[], what: string, cwd?: string) {
  if (!bin) throw new Error(`Orca's command-line tool was not found, so ${what} cannot be opened`)
  // Orca's CLI reads another server's address and a calling agent's identity from the environment.
  // Only the variable that names this Orca's profile stays.
  const env = Object.fromEntries(
    Object.entries({ ...process.env, PATH: searchPath() }).filter(
      ([name]) => !name.startsWith('ORCA_') || name === 'ORCA_USER_DATA_PATH',
    ),
  )
  try {
    await run(bin, args, { cwd, env, timeout: TIMEOUT_MS })
  } catch (raw) {
    const e = raw as Error & { stderr?: string; stdout?: string; killed?: boolean }
    const said = String(e.stderr ?? '').trim() || String(e.stdout ?? '').trim()
    throw new Error(
      `Orca could not open ${what}: ${said || (e.killed ? `no answer in ${TIMEOUT_MS / 1000} s` : e.message)}`,
      { cause: raw },
    )
  }
}

/** Runs the command for `file`, from the file's own folder: Orca finds the workspace by it. */
export const openInOrca = (file: string, line: number, bin: string | null): Promise<void> =>
  runOrca(bin, openArgs(file, line), 'the file', dirname(file))

const PLUGIN_ID = 'flow-review'
/** The key Orca knows this copy of the plugin by. Orca does not tell the worker, so it is read from
 * where the copy lies: an installed one in `plugins/<publisher>.flow-review/<content hash>/`. One
 * loaded from any other folder is a development copy, whose publisher is `local`. */
export function pluginKey(folder: string): string {
  const hash = basename(folder)
  const key = basename(dirname(folder))
  const [publisher, id, ...more] = key.split('.')
  const installed =
    /^[0-9a-f]{64}$/.test(hash) && /^[\w-]+$/.test(publisher) && id === PLUGIN_ID && !more.length
  return installed ? key : `local.${PLUGIN_ID}`
}

/** Shows the review panel in Orca's sidebar. */
export const openPanel = (folder: string, bin: string | null): Promise<void> =>
  runOrca(bin, ['plugin', 'open', pluginKey(folder), '--panel', 'review'], 'the review panel')
