// The one place where the worker starts programs: the `flow-review` command and Orca's own tool.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const start = promisify(execFile)

/** Runs a program with arguments, never through a shell, and with no console window on Windows. A test puts
 * a stand-in in its place. */
export const PROGRAMS = {
  run: ((file: string, args: string[], options: object) =>
    start(file, args, { ...options, windowsHide: true })) as typeof start,
}
