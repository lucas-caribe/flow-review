// The plugin's worker: opens the review tab on a placeholder file in the focused workspace, reads the
// stored reviews for it (frontends/orca/src/reviews.ts) and saves what the reviewer adds, both through the command,
// keeps what the tab and the sidebar show the same (frontends/orca/src/shown.ts), opens files in Orca (frontends/orca/src/open.ts),
// writes the launcher of the `flow-review` CLI into the review store when it starts, turns the skill for
// agents on and off (frontends/orca/src/agents.ts), and sends a review's comments to an agent (frontends/orca/src/sends.ts). It runs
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
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import { createAgents, shownPath } from './agents'
import { createDelivery } from './deliver'
import { launcherPath, writeLauncher } from './launcher'
import { lineNumber, openInWorkspace, openPanel, workingFile } from './open'
import { findOrcaCli } from './orca'
import type {
  AnswerInput,
  AnswerResult,
  FinishInput,
  ChangedInput,
  ChangedResult,
  ChooseInput,
  DeletionResult,
  FeedbackPost,
  HereResult,
  OpenFileInput,
  OpenFileResult,
  OpenTabInput,
  OpenTabResult,
  RefreshInput,
  RefreshResult,
  SetSurfaceInput,
  SetSurfaceResult,
  StampResult,
} from './protocol'
import { findPython, NO_PYTHON, type Python } from './python'
import { createReads, refuse, reviewId } from './reviews'
import { promptPath, windowsCommand } from './send'
import { createSends } from './sends'
import { createRequests } from './requests'
import { createShown, rootOf } from './shown'
import { createWatcher, type Watcher } from './watch'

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

/** The path with symlinks resolved, as the command stores it: on Windows also in the disk's own letter case
 * and long names. The path itself when it does not exist. */
const real = (p: string): string => {
  try {
    return realpathSync.native(p)
  } catch {
    return p
  }
}

/** Writes `<folder>/.flow-review/Flow Review` naming `root` when it is missing or names another
 * root, and the folder's .gitignore (`*`) when missing; answers the placeholder's path. */
export function writePlaceholder(folder: string, root: string): string {
  // No write follows a symlink: the folder must be a real one, the .gitignore is created only when
  // nothing has its name (O_EXCL, which on Windows goes through a link that leads nowhere), and the
  // placeholder replaces whatever has its name by a rename.
  const dir = join(folder, PLACEHOLDER_DIR)
  if (lstatOrNull(dir)?.isSymbolicLink())
    throw new Error(`${dir} is a symlink: remove it and try again`)
  mkdirSync(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  try {
    if (!lstatOrNull(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' })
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

/** The review store: $FLOW_REVIEW_HOME, else ~/.local/share/flow-review (`store()` in
 * store/storage.py). A relative FLOW_REVIEW_HOME is refused: the worker and the CLI run
 * in different folders. */
export function storeFolder(env: Record<string, string | undefined> = process.env): string {
  const home = env.FLOW_REVIEW_HOME
  if (!home) return join(homedir(), '.local', 'share', 'flow-review')
  if (!isAbsolute(home)) throw new Error(`FLOW_REVIEW_HOME must be an absolute path, not ${home}`)
  return home
}

/** The CLI bundled in the plugin folder, found from this file's own location. It is never looked up
 * on the PATH or taken from a page. */
export const findCli = (): string =>
  fileURLToPath(new URL('../../../cli/flow-review', import.meta.url))

/** The folder this copy of the plugin runs from. */
const pluginFolder = (): string => fileURLToPath(new URL('../../..', import.meta.url))

type Entry = { id: string; name: string; path: string; hostId: string | null }
/** `hostId` is `local`, or null for a folder Orca records no host for. */
const isLocal = (w: Entry): boolean => w.hostId === null || w.hostId === 'local'
const NOT_LOCAL = 'Reviews are local only: this workspace is on another host'

const WINDOWS = process.platform === 'win32'

let watching: Watcher | null = null

export function deactivate(): void {
  watching?.stop()
  watching = null
}

/** `cli` and `orcaCli` are for tests only: Orca calls activate(orca), so the bundled CLI is the
 * launcher's, and Orca's own CLI opens the files. */
export default function activate(
  orca: OrcaWorkerApi,
  cli: string = findCli(),
  orcaCli: () => string | null = findOrcaCli,
): void {
  /** What runs the CLI. Only Windows has to look for it. */
  const python: Promise<Python | null> = WINDOWS
    ? findPython()
    : Promise.resolve({ name: 'python3', bin: 'python3' })
  /** Written on every start, so the launcher runs this copy of the CLI. The tab works without it. */
  async function startLauncher(): Promise<void> {
    try {
      const store = storeFolder()
      // Elsewhere nothing is waited for, so the launcher is there when activate returns.
      const name = WINDOWS ? await foundPython() : undefined
      writeLauncher(store, cli, store === storeFolder({}), name)
    } catch (e) {
      orca.log(`launcher: ${(e as Error)?.message ?? e}`)
    }
  }
  /** On Windows, the name agents run Python by. */
  async function foundPython(): Promise<string> {
    const found = await python
    if (!found) throw new Error(NO_PYTHON)
    return found.name
  }
  const launched = startLauncher()
  if (WINDOWS) {
    const shown = (p: string) => shownPath(p, homedir())
    void python.then((p) => p && orca.log(`Python: ${p.name}, at ${shown(p.bin)}`))
    const tool = orcaCli()
    orca.log(
      tool
        ? `Orca's command-line tool: ${shown(tool)}`
        : `Orca's command-line tool was not found; Orca runs from ${shown(process.execPath)}`,
    )
  }

  /** The CLI as agents call it: the launcher once it is written, else this plugin's own copy. */
  const command = (): string => {
    try {
      const launcher = launcherPath(storeFolder())
      return lstatOrNull(launcher)?.isFile() ? launcher : cli
    } catch {
      return cli
    }
  }
  /** The command as agents type it on Windows. Only the launcher can tell the CLI of a store other than the
   * default there. */
  async function typedOnWindows(): Promise<string> {
    await launched
    const name = await foundPython()
    const path = command()
    if (path === cli && storeFolder() !== storeFolder({}))
      throw new Error(
        `The launcher ${launcherPath(storeFolder())} could not be written: restart Orca to try again`,
      )
    return windowsCommand(name, path)
  }
  const agents = createAgents(orca, async () =>
    WINDOWS ? typedOnWindows() : shownPath(command(), homedir()),
  )
  orca.panels.handle('review.agents', () => agents.state())
  orca.panels.handle('review.setAgents', (input) => agents.set(input))

  /** The focused workspace, as `workspace.list` names it (it holds the path); null when none is. */
  async function focusedEntry(): Promise<Entry | null> {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) return null
    const { workspaces } = await orca.host.call('workspace.list')
    return workspaces.find((w) => w.id === ctx.workspaceId) ?? null
  }

  /** The local workspace at `root`: the focused one when it is there, as two can share a folder. */
  async function entryAt(root: string): Promise<Entry> {
    const at = (w: Entry | null) => !!w && isLocal(w) && real(w.path) === root
    const focused = await focusedEntry()
    if (at(focused)) return focused!
    const { workspaces } = await orca.host.call('workspace.list')
    const found = workspaces.find(at)
    if (!found) {
      if (workspaces.some((w) => !isLocal(w) && w.path === root)) throw new Error(NOT_LOCAL)
      throw new Error(`Orca has no workspace at ${root}`)
    }
    return found
  }

  async function openTab(asked?: string): Promise<OpenTabResult> {
    const workspace = asked === undefined ? await focusedEntry() : await entryAt(asked)
    if (!workspace) throw new Error('No workspace is focused')
    if (!isLocal(workspace)) throw new Error(NOT_LOCAL)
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
  const queueTab = (root?: string) => {
    const run = opening.then(() => openTab(root))
    opening = run.catch(() => undefined)
    return run
  }
  orca.panels.handle('review.openTab', (input) => {
    const { root } = (input ?? {}) as OpenTabInput
    return root === undefined ? queueTab() : shown.open(rootOf(root))
  })
  orca.panels.handle('review.here', async (): Promise<HereResult> => {
    const workspace = await focusedEntry()
    if (workspace && !isLocal(workspace)) return { root: null, refused: NOT_LOCAL }
    if (!workspace) return { root: null }
    const root = real(workspace.path)
    return { root, ...shown.viewOf(root) }
  })
  const reads = createReads(cli, python)
  const shown = createShown(
    (event, payload) => orca.panels.post(event, payload),
    queueTab,
    Date.now,
    reads.had,
  )
  // Choices are numbered in the order they came, also when one waits for the store to be looked at.
  let choosing: Promise<unknown> = Promise.resolve()
  orca.panels.handle('review.choose', (input) => {
    const run = choosing.then(async () => {
      const id = (input as Partial<ChooseInput> | null)?.selection?.review
      if (typeof id === 'string' && !reads.had(id)) await reads.look()
      return shown.choose(input)
    })
    choosing = run.catch(() => undefined)
    return run
  })
  orca.panels.handle('review.reveal', (input) => shown.reveal(input))
  orca.panels.handle('review.landed', (input) => shown.landed(input))
  orca.panels.handle('review.view', (input) => shown.view(input))
  orca.panels.handle('review.seen', (input) => shown.seen(input))
  orca.panels.handle('review.openPanel', async (input) => {
    const { root } = (input ?? {}) as { root?: unknown }
    if (root !== undefined) shown.want(rootOf(root))
    await openPanel(pluginFolder(), orcaCli())
    return null
  })

  orca.panels.handle('review.stamp', async (input): Promise<StampResult> => {
    const { stamp, notes } = await reads.look()
    return { stamp, notes, ...shown.meet(input) }
  })
  orca.panels.handle('review.list', (input) => reads.list(input))
  orca.panels.handle('review.show', (input) => reads.review(input))
  orca.panels.handle('review.rows', (input) => reads.rows(input))
  orca.panels.handle('review.classes', (input) => reads.classGraph(input))
  orca.panels.handle('review.feedback', (input) => reads.feedback(input))
  orca.panels.handle('review.answer', async (input): Promise<AnswerResult> => {
    const asked = (input ?? {}) as Partial<AnswerInput>
    const root = rootOf(asked.root)
    const id = reviewId(asked.id)
    await reads.answer(id, asked.change)
    orca.panels.post('review.feedback', { root, id } satisfies FeedbackPost)
    return { saved: true }
  })
  orca.panels.handle('review.changed', async (input): Promise<ChangedResult> => {
    const { id } = (input ?? {}) as Partial<ChangedInput>
    return { changed: await reads.changed(reviewId(id)) }
  })
  orca.panels.handle('review.refresh', async (input): Promise<RefreshResult> => {
    const { root, id } = (input ?? {}) as Partial<RefreshInput>
    rootOf(root)
    await reads.refresh(reviewId(id))
    return { refreshed: true }
  })
  orca.panels.handle('review.place', (input) => reads.place(input))

  const delivery = createDelivery(orca, orcaCli)
  /** The command as a prompt names it: the launcher knows its store, the plugin's own copy is told. */
  const promptCommand = async (): Promise<string> => {
    if (WINDOWS) return typedOnWindows()
    const path = command()
    const store = storeFolder()
    const named = path === cli && store !== storeFolder({})
    return `${named ? `FLOW_REVIEW_HOME=${promptPath(store, '')} ` : ''}${promptPath(path)}`
  }
  watching?.stop()
  const watcher = (watching = createWatcher(orca, reads, delivery))
  const sends = createSends(orca, reads, delivery, watcher, { entryAt, command: promptCommand })
  const requests = createRequests(reads, delivery, watcher, {
    entryAt,
    command: promptCommand,
    stateOf: sends.stateNow,
    reviewAt: sends.reviewAt,
  })
  orca.panels.handle('review.draft', (input) => requests.draft(input))
  orca.panels.handle('review.branches', (input) => requests.branches(input))
  orca.panels.handle('review.compare', (input) => requests.compare(input))
  orca.panels.handle('review.newTargets', (input) => requests.targets(input))
  orca.panels.handle('review.request', (input) => requests.send(input))
  orca.panels.handle('review.dismiss', (input) => requests.dismiss(input))
  orca.panels.handle('review.board', (input) => requests.board(input))
  orca.panels.handle('review.markSeen', async (input) => {
    await reads.markSeen(reviewId((input as { id?: unknown } | null)?.id))
    return null
  })
  orca.panels.handle('review.finish', async (input) => {
    const { id } = await sends.reviewAt(input)
    const { finished } = (input ?? {}) as Partial<FinishInput>
    if (typeof finished !== 'boolean') throw refuse('Invalid request')
    await reads.finish(id, finished)
    return null
  })
  orca.panels.handle('review.deletion', async (input): Promise<DeletionResult> => {
    const what = await sends.deletion(input)
    return { ...what, ...(await requests.updating(input)) }
  })
  orca.panels.handle('review.delete', (input) => sends.remove(input))
  orca.panels.handle('review.sendPreview', (input) => sends.preview(input))
  orca.panels.handle('review.targets', (input) => sends.targets(input))
  orca.panels.handle('review.setSurface', async (input): Promise<SetSurfaceResult> => {
    const { surface } = (input ?? {}) as Partial<SetSurfaceInput>
    return { surface: await delivery.setSurface(surface) }
  })
  orca.panels.handle('review.send', (input) => sends.send(input))
  orca.panels.handle('review.agent', (input) => sends.agent(input))
  orca.panels.handle('review.showAgent', (input) => sends.showAgent(input))

  orca.panels.handle('review.openFile', async (input): Promise<OpenFileResult> => {
    const asked = (input ?? {}) as Partial<OpenFileInput>
    const root = rootOf(asked.root)
    const line = lineNumber(asked.line)
    const review = await reads.show(reviewId(asked.id))
    if (!(await reads.holds(root, review.root)))
      throw new Error(`Review ${review.id} is not of the workspace at ${root}`)
    const file = workingFile(review, asked.path)
    const repo = (await reads.repos(root)).find((r) => r.path === review.root)
    const through = repo ? join(repo.at, String(asked.path)) : file
    await openInWorkspace(root, through, file, line, orcaCli())
    return { opened: true }
  })
}
