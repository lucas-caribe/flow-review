// The launcher of the `flow-review` CLI: `<store>/bin/flow-review`, the one path agents and prompts
// name, whichever folder the plugin is loaded from. The worker writes it when it starts.
import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const launcherPath = (store: string): string => join(store, 'bin', 'flow-review')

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
 * store is the CLI's default, so the launcher names none. */
export function writeLauncher(store: string, cli: string, defaultStore: boolean): string {
  const bin = join(store, 'bin')
  const before = lstatSync(bin, { throwIfNoEntry: false })
  if (before?.isSymbolicLink())
    throw new Error(`${bin} is a symlink: remove it so Flow Review can write its launcher`)
  if (before && !before.isDirectory())
    throw new Error(`${bin} is not a folder: remove it so Flow Review can write its launcher`)
  mkdirSync(bin, { recursive: true, mode: 0o700 })
  // Another user who can write to the folder could swap the launcher for their own script.
  const st = lstatSync(bin)
  if (typeof process.getuid === 'function' && st.uid !== process.getuid())
    throw new Error(
      `${bin} belongs to another user: Flow Review writes its launcher only in a folder of yours`,
    )
  if (st.mode & 0o022)
    throw new Error(
      `${bin} can be written by others (mode ${(st.mode & 0o777).toString(8)}): run chmod 700 on it so Flow Review can write its launcher`,
    )
  const file = launcherPath(store)
  replaceFile(file, launcherText(cli, defaultStore ? undefined : store), 0o700)
  return file
}
