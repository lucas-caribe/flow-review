// The launcher of the `flow-review` CLI: `<store>/bin/flow-review`, on Windows `flow-review.py`, the one path
// agents and prompts name, whichever folder the plugin is loaded from. The worker writes it when it starts.
import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const launcherPath = (store: string, platform: string = process.platform): string =>
  join(store, 'bin', platform === 'win32' ? 'flow-review.py' : 'flow-review')

/** A word the shell takes as it is. */
const quoted = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** The launcher's text: runs `cli` with every argument, in isolated mode (`-I`) under the
 * `python3` on PATH, or says the CLI is missing, or that there is no `python3`, and exits 1.
 * `store`, for a store other than the default, is the one the CLI reads unless FLOW_REVIEW_HOME
 * names another. */
export function launcherText(cli: string, store?: string): string {
  const lines = [
    '#!/bin/sh',
    '# The CLI of the Flow Review plugin loaded in Orca. Flow Review writes this file each time it starts.',
    `cli=${quoted(cli)}`,
    'if [ ! -f "$cli" ]; then',
    `  printf "Flow Review's CLI is missing at %s; open Orca to restore it\\n" "$cli" >&2`,
    '  exit 1',
    'fi',
    'if ! command -v python3 >/dev/null 2>&1; then',
    `  printf 'Flow Review needs python3 on PATH\\n' >&2`,
    '  exit 1',
    'fi',
  ]
  if (store !== undefined)
    lines.push(
      `[ -n "$FLOW_REVIEW_HOME" ] || FLOW_REVIEW_HOME=${quoted(store)}`,
      'export FLOW_REVIEW_HOME',
    )
  lines.push('exec python3 -I "$cli" "$@"', '')
  return lines.join('\n')
}

/** The launcher's text on Windows: a Python file, run as `<python> -I <launcher>`, since a batch file cuts an
 * argument at its first line break and expands `%NAME%`. It runs `cli` in the same process, so the arguments,
 * the isolated mode and the exit code stay as they are. The command reads PYTHON to name itself
 * (store/launcher.py). A JSON string is a Python literal of the same text. */
export function pythonLauncherText(cli: string, python: string, store?: string): string {
  return [
    '# The CLI of the Flow Review plugin loaded in Orca. Flow Review writes this file each time it starts.',
    'import os',
    'import runpy',
    'import sys',
    '',
    `PYTHON = ${JSON.stringify(python)}`,
    `CLI = ${JSON.stringify(cli)}`,
    'if not os.path.isfile(CLI):',
    '    sys.stderr.reconfigure(encoding="utf-8", newline="\\n")',
    `    sys.exit(f"Flow Review's CLI is missing at {CLI}; open Orca to restore it")`,
    ...(store === undefined
      ? []
      : [
          'if not os.environ.get("FLOW_REVIEW_HOME"):',
          `    os.environ["FLOW_REVIEW_HOME"] = ${JSON.stringify(store)}`,
        ]),
    'runpy.run_path(CLI, run_name="__main__")',
    '',
  ].join('\n')
}

/** Writes `text` to `file` by a rename from a new file beside it, so a reader never sees half of it
 * and a symlink at `file` is replaced, never followed. */
export function replaceFile(file: string, text: string, mode: number): void {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}`
  writeFileSync(tmp, text, { flag: 'wx', mode })
  try {
    chmodSync(tmp, mode)
    renameSync(tmp, file)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {}
    throw e
  }
}

/** Writes the launcher for `cli` in `store` (mode 700) and answers its path. `defaultStore`: the
 * store is the CLI's default, so the launcher names none. `python`: the name agents run it under, on Windows. */
export function writeLauncher(
  store: string,
  cli: string,
  defaultStore: boolean,
  python?: string,
): string {
  const bin = join(store, 'bin')
  const before = lstatSync(bin, { throwIfNoEntry: false })
  if (before?.isSymbolicLink())
    throw new Error(`${bin} is a symlink: remove it so Flow Review can write its launcher`)
  if (before && !before.isDirectory())
    throw new Error(`${bin} is not a folder: remove it so Flow Review can write its launcher`)
  mkdirSync(bin, { recursive: true, mode: 0o700 })
  // Another user who can write to the folder could swap the launcher for their own script. Windows has no
  // owner or mode to look at: Node answers the same ones for every folder.
  const st = lstatSync(bin)
  const uid = process.getuid?.()
  if (uid !== undefined && st.uid !== uid)
    throw new Error(
      `${bin} belongs to another user: Flow Review writes its launcher only in a folder of yours`,
    )
  if (uid !== undefined && st.mode & 0o022)
    throw new Error(
      `${bin} can be written by others (mode ${(st.mode & 0o777).toString(8)}): run chmod 700 on it so Flow Review can write its launcher`,
    )
  const file = launcherPath(store, python === undefined ? 'posix' : 'win32')
  const named = defaultStore ? undefined : store
  const text =
    python === undefined ? launcherText(cli, named) : pythonLauncherText(cli, python, named)
  replaceFile(file, text, 0o700)
  return file
}
