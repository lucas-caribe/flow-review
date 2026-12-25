// Orca's command-line tool, for what the host API does not do: opening a file at a line, showing the
// sidebar panel, and reaching the chats, which the host API neither lists nor prompts. Always an
// argument array, never a shell.
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { orcaEnv } from './env'
import { PROGRAMS } from './run'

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
 * `/usr/bin/orca` is the GNOME screen reader. On Windows it is in the `resources` folder of the running Orca,
 * and never the `orca.cmd` there, which Node does not start without a shell. `execPath`, what runs the worker,
 * is Orca.exe beside that folder or a program somewhere inside it. */
export function findOrcaCli(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
  usable: (p: string) => boolean = executable,
  execPath: string = process.execPath,
): string | null {
  const windows = platform === 'win32'
  const { dirname, isAbsolute, join } = windows ? win32 : posix
  const inside = /^.*\\resources(?=\\)/i.exec(execPath)?.[0]
  const candidates = [
    env.ORCA_CLI_COMMAND,
    env.ORCA_CLI_BIN_DIR && join(env.ORCA_CLI_BIN_DIR, windows ? 'orca.exe' : 'orca'),
    windows && join(dirname(execPath), 'resources', 'bin', 'orca.exe'),
    windows && inside && join(inside, 'bin', 'orca.exe'),
    platform === 'linux' &&
      env.ORCA_USER_DATA_PATH &&
      join(env.ORCA_USER_DATA_PATH, 'linux-orca-cli-shim', 'orca'),
    platform === 'linux' && join(home, '.config', 'orca', 'linux-orca-cli-shim', 'orca'),
  ]
  for (const c of candidates)
    if (
      c &&
      isAbsolute(c) &&
      (!windows || /\.exe$/i.test(c)) &&
      !SCREEN_READERS.includes(c) &&
      usable(c)
    )
      return c
  return null
}

/** Why a run of Orca's tool failed. The message is Orca's own words where it has any. */
export type OrcaError = Error & {
  /** Stopped on the timeout: the command may have done its work before. */
  timedOut?: boolean
  /** The program ran and ended with an error, or by a signal. */
  exited?: boolean
  /** What it printed before it failed. */
  stdout?: string
  /** The code and the operation of an `{ ok: false, error }` answer. */
  orcaCode?: string
  operationId?: string
}

type Answer = {
  ok?: unknown
  error?: string | { message?: unknown; code?: unknown; data?: { operationId?: unknown } }
}
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** What an `{ ok: false, error }` answer says: its message, code and operation, where it has them. */
export function saidError(answer: unknown): {
  message?: string
  orcaCode?: string
  operationId?: string
} {
  const e = (answer as Answer | null)?.error
  if (typeof e === 'string') return { message: text(e) }
  return {
    message: text(e?.message),
    orcaCode: text(e?.code),
    operationId: text(e?.data?.operationId),
  }
}

/** Runs Orca's tool and answers its standard output. */
export async function runOrca(
  bin: string,
  args: string[],
  timeout: number,
  cwd?: string,
): Promise<string> {
  try {
    const options = { cwd, env: orcaEnv(), timeout, maxBuffer: 16 << 20 }
    return (await PROGRAMS.run(bin, args, options)).stdout
  } catch (raw) {
    const e = raw as Error & {
      stderr?: string
      stdout?: string
      killed?: boolean
      code?: unknown
      signal?: unknown
    }
    const out = String(e.stdout ?? '').trim()
    let said: ReturnType<typeof saidError> = {}
    try {
      said = saidError(JSON.parse(out))
    } catch {}
    const why =
      said.message ||
      said.orcaCode ||
      String(e.stderr ?? '').trim() ||
      out ||
      (e.killed ? `no answer in ${Math.round(timeout / 1000)} s` : e.message)
    throw Object.assign(new Error(why, { cause: raw }), {
      timedOut: !!e.killed,
      exited: typeof e.code === 'number' || !!e.signal,
      stdout: out,
      orcaCode: said.orcaCode,
      operationId: said.operationId,
    } satisfies Partial<OrcaError>)
  }
}
