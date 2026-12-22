// The plugin's worker: opens the review tab on a placeholder file in the focused workspace. It runs
// in Node with the user's access, which the sandboxed pages do not have.
import { randomBytes } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { OpenTabResult } from './protocol'

/** The tab placeholder: `<folder>/.flow-review/Flow Review` (the manifest's customEditors
 * filename), in a folder whose .gitignore keeps it out of git. It holds the root of the workspace
 * the tab is about. */
export const PLACEHOLDER_DIR = '.flow-review'
export const PLACEHOLDER = 'Flow Review'
export const placeholderText = (root: string): string =>
  `${JSON.stringify({ root, about: 'Opens the Flow Review tab on this workspace.' }, null, 2)}\n`

const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}

/** The path with symlinks resolved; the path itself when it does not exist. */
const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

/** Writes `<folder>/.flow-review/Flow Review` naming `root` when it is missing or names another
 * root, and the folder's .gitignore (`*`) when missing; answers the placeholder's path. */
export function writePlaceholder(folder: string, root: string): string {
  // No write follows a symlink: the folder must be a real one, the .gitignore is created only when
  // nothing has its name (O_EXCL), and the placeholder replaces whatever has its name by a rename.
  const dir = join(folder, PLACEHOLDER_DIR)
  if (lstatOrNull(dir)?.isSymbolicLink())
    throw new Error(`${dir} is a symlink: remove it and try again`)
  mkdirSync(dir, { recursive: true })
  try {
    writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') throw e
  }
  const file = join(dir, PLACEHOLDER)
  let named: unknown = null
  if (lstatOrNull(file)?.isFile()) {
    try {
      named = JSON.parse(readFileSync(file, 'utf8'))?.root
    } catch {}
  }
  if (named !== root) {
    const tmp = join(dir, `.placeholder.${process.pid}.${randomBytes(6).toString('hex')}`)
    writeFileSync(tmp, placeholderText(root), { flag: 'wx' })
    renameSync(tmp, file)
  }
  return file
}

export default function activate(orca: OrcaWorkerApi): void {
  /** The focused workspace, as `workspace.list` names it (it holds the path); null when none is. */
  async function focusedEntry() {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) return null
    const { workspaces } = await orca.host.call('workspace.list')
    return workspaces.find((w) => w.id === ctx.workspaceId) ?? null
  }

  async function openTab(): Promise<OpenTabResult> {
    const workspace = await focusedEntry()
    if (!workspace) throw new Error('No workspace is focused')
    // `hostId` is `local`, or null for a folder Orca records no host for.
    if (workspace.hostId !== null && workspace.hostId !== 'local')
      throw new Error('Reviews are local only: this workspace is on another host')
    const root = real(workspace.path)
    writePlaceholder(root, root)
    await orca.host.call('editor.open', {
      workspaceId: workspace.id,
      path: `${PLACEHOLDER_DIR}/${PLACEHOLDER}`,
    })
    return { opened: true, workspaceId: workspace.id }
  }

  // Requests run one after another, each resolving the focused workspace when its turn comes, so a
  // request made after focus moved opens its own workspace.
  let opening: Promise<unknown> = Promise.resolve()
  orca.panels.handle('review.openTab', () => {
    const run = opening.then(openTab, openTab)
    opening = run.catch(() => undefined)
    return run
  })
}
