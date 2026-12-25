// Runs Orca's command-line tool for what the host API does not do: open a file of a review at a line
// (`editor.open` takes none), and show the review panel in the sidebar. The page names the review, the
// path and the line; all three are checked here.
import { realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { runOrca } from './orca'
import type { Review } from './protocol'
import { refuse } from './reviews'

const TIMEOUT_MS = 20_000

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
    root = realpathSync.native(review.root)
    real = realpathSync.native(file)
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
async function opens(bin: string | null, args: string[], what: string, cwd?: string) {
  if (!bin) throw new Error(`Orca's command-line tool was not found, so ${what} cannot be opened`)
  try {
    await runOrca(bin, args, TIMEOUT_MS, cwd)
  } catch (raw) {
    throw new Error(`Orca could not open ${what}: ${(raw as Error).message}`, { cause: raw })
  }
}

/** Runs the command for `file`, from the file's own folder: Orca finds the workspace by it. */
export const openInOrca = (file: string, line: number, bin: string | null): Promise<void> =>
  opens(bin, openArgs(file, line), 'the file', dirname(file))

/** Opens the file at `path` of a review whose repository a workspace holds. `file` is in the
 * repository's real folder, and `through` the same file as reached from the workspace's folder, which
 * is a path of that workspace also when a link leads out of it. Orca may refuse such a link: then the
 * real file is tried, which opens when it is in a workspace of its own. */
export async function openInWorkspace(
  workspace: string,
  through: string,
  file: string,
  line: number,
  bin: string | null,
): Promise<void> {
  if (through === file) return openInOrca(file, line, bin)
  try {
    await opens(bin, openArgs(through, line), 'the file', workspace)
  } catch {
    try {
      await openInOrca(file, line, bin)
    } catch (e) {
      throw new Error(
        `${(e as Error).message}. The file is in a repository outside what Orca can open from this workspace: ${file}`,
        { cause: e },
      )
    }
  }
}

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
  opens(bin, ['plugin', 'open', pluginKey(folder), '--panel', 'review'], 'the review panel')
