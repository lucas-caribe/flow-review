// The one place where the worker starts programs: the `flow-review` command and Orca's own tool.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** Runs a program with arguments, never through a shell. A test puts a stand-in in its place. */
export const PROGRAMS = { run: promisify(execFile) }
