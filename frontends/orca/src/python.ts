// The Python that runs the `flow-review` command. Elsewhere it is `python3`. On Windows no name is sure to
// be there, and `python3` is often the Microsoft Store's stub, so the worker looks once, when it starts, for
// the first of PYTHONS on the PATH that runs and is new enough.
import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import { pathOf, type Env } from './env'
import { PROGRAMS } from './run'

/** The names tried, in order. The command takes only these from the launcher (store/launcher.py). */
export const PYTHONS = ['python', 'py', 'python3'] as const
/** The oldest Python the command supports. */
const PYTHON_MIN = [3, 9] as const
export const NO_PYTHON =
  'Flow Review needs Python 3.9 or later on PATH: install it from https://www.python.org/downloads/ with "Add python.exe to PATH" on, then restart Orca'

/** `name` is what an agent types, and `bin` what the worker starts. */
export type Python = { name: string; bin: string }

// Not `stat`, which fails on the links the Store puts on the PATH.
const isThere = (p: string): boolean => {
  try {
    return !lstatSync(p).isDirectory()
  } catch {
    return false
  }
}

/** The .exe that `name` stands for in a shell: in the first folder of the PATH that has it, by the order of
 * PATHEXT. Null when there is none, or when a script comes first (a version manager's `python.bat`): a batch
 * file cuts an argument at its first line break. Folders that are not absolute are left out, and so is the
 * current one, since either may hold a program of the repository. */
export function exeOnPath(
  name: string,
  env: Env,
  exists: (p: string) => boolean = isThere,
): string | null {
  const ends = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean)
  for (const entry of pathOf(env).split(';')) {
    const folder = entry.replace(/"/g, '')
    if (!win32.isAbsolute(folder)) continue
    const end = ends.find((x) => exists(win32.join(folder, name + x)))
    if (end) return end === '.exe' ? win32.join(folder, `${name}.exe`) : null
  }
  return null
}

const ASK = 'import json, sys; print(json.dumps([sys.version_info[:2], sys.executable]))'
/** What the program at `bin` answers to ASK. The Store's stub opens the Store only when it is started with
 * no arguments, and fails with these. */
const ask = async (bin: string): Promise<string> =>
  (await PROGRAMS.run(bin, ['-I', '-c', ASK], { timeout: 10_000 })).stdout

/** The Python to use on Windows; null when there is none. */
export async function findPython(
  env: Env = process.env,
  exists: (p: string) => boolean = isThere,
  run: (bin: string) => Promise<string> = ask,
): Promise<Python | null> {
  for (const name of PYTHONS) {
    const exe = exeOnPath(name, env, exists)
    if (!exe) continue
    try {
      const [[major, minor], bin] = JSON.parse(await run(exe)) as [[number, number], string]
      if (major === PYTHON_MIN[0] && minor >= PYTHON_MIN[1]) return { name, bin: bin || exe }
    } catch {}
  }
  return null
}
