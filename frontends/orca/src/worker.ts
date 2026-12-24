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
import { createAgents } from './agents'
import { createDelivery } from './deliver'
import { launcherPath, writeLauncher } from './launcher'
import { classPlace, lineNumber, openInWorkspace, openPanel, workingFile } from './open'
import { findOrcaCli } from './orca'
import type {
  AnswerInput,
  AnswerResult,
  ArchiveInput,
  ChangedInput,
  ChangedResult,
  ChooseInput,
  DeletionResult,
  FeedbackPost,
  HereResult,
  OpenClassInput,
  OpenFileInput,
  OpenFileResult,
  OpenTabInput,
  OpenTabResult,
  RefreshInput,
  RefreshResult,
  SetSurfaceInput,
  SetSurfaceResult,
  Review,
  StampResult,
} from './protocol'
import { createReads, refuse, reviewId } from './reviews'
import { promptPath } from './send'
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
  // Written on every start, so the launcher runs this copy of the CLI. The tab works without it.
  try {
    const store = storeFolder()
    writeLauncher(store, cli, store === storeFolder({}))
  } catch (e) {
    orca.log(`launcher: ${(e as Error)?.message ?? e}`)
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
  const agents = createAgents(orca, command)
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
    const view = shown.viewOf(root)
    return { root, ...(view ? { view } : {}) }
  })
  const reads = createReads(cli)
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
  const promptCommand = (): string => {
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
  orca.panels.handle('review.archive', async (input) => {
    const { id } = await sends.reviewAt(input)
    const { archived } = (input ?? {}) as Partial<ArchiveInput>
    if (typeof archived !== 'boolean') throw refuse('Invalid request')
    await reads.archive(id, archived)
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

  /** The review `id`, when its repository is one of the workspace at `root`. */
  async function reviewOf(root: string, id: unknown): Promise<Review> {
    const review = await reads.show(reviewId(id))
    if (!(await reads.holds(root, review.root)))
      throw new Error(`Review ${review.id} is not of the workspace at ${root}`)
    return review
  }
  /** Opens `file`, which is at `path` of the review's repository. */
  async function openAt(root: string, review: Review, path: string, file: string, line: number) {
    const repo = (await reads.repos(root)).find((r) => r.path === review.root)
    const through = repo ? join(repo.at, path) : file
    await openInWorkspace(root, through, file, line, orcaCli())
  }
  orca.panels.handle('review.openFile', async (input): Promise<OpenFileResult> => {
    const asked = (input ?? {}) as Partial<OpenFileInput>
    const root = rootOf(asked.root)
    const line = lineNumber(asked.line)
    const review = await reviewOf(root, asked.id)
    const file = workingFile(review, asked.path)
    await openAt(root, review, String(asked.path), file, line)
    return { opened: true }
  })
  orca.panels.handle('review.openClass', async (input): Promise<OpenFileResult> => {
    const asked = (input ?? {}) as Partial<OpenClassInput>
    const root = rootOf(asked.root)
    const review = await reviewOf(root, asked.id)
    const { path, file, line } = await classPlace(review, asked, (fresh) =>
      reads.classes(review.id, fresh),
    )
    await openAt(root, review, path, file, line)
    return { opened: true }
  })
}
