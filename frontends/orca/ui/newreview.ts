// Asking an agent for a new review or for the update of one: what to compare, who writes, and what became
// of the request. frontends/orca/ui/asking.ts is the dialog on the page. The picker and the receipt are frontends/orca/ui/target.ts. No DOM, so the tests drive it against the real
// worker.
import type {
  Branches,
  CompareResult,
  DraftInput,
  DraftResult,
  RequestInput,
  Sent,
  Surface,
  TargetsResult,
} from '../src/protocol'
import { count } from './model'
import { SEND_TIMEOUT_MS } from './send'
import { messageOf, type Ask } from './session'
import { choiceOf, extraHtml, picked, pickerHtml, pickerOf, type Picker } from './target'
import { errorHtml, esc, ICON } from './view'

export type Compare = 'uncommitted' | 'branch'

/** The review an update is asked for. */
export type Updated = { id: string; title: string }

export type Asking = {
  root: string
  /** Null for a new review. An update has nothing to compare or count. */
  update: Updated | null
  loading: boolean
  /** The request is on its way. */
  busy: boolean
  draft: DraftResult | null
  /** The repository picked, and its branches; null while they are read. */
  repo: string
  branches: Branches | null
  compare: Compare
  /** The base branch picked. */
  branch: string
  /** How many files the comparison holds; null while they are counted. */
  files: number | null
  picker: Picker | null
  extra: string
  error: string
  sent: Sent | null
}
export const baseOfAsking = (s: Asking): string => (s.compare === 'branch' ? s.branch : 'HEAD')
export const canRequest = (s: Asking): boolean =>
  !s.loading &&
  !s.busy &&
  !!s.draft &&
  (!!s.update || (!!s.branches && !!s.files)) &&
  !!s.picker &&
  !!picked(s.picker)

/** `on` answers the workspace on screen; `changed` runs after each change of the dialog. */
export function createRequester(ask: Ask, on: () => string | null, changed: () => void) {
  let state: Asking | null = null
  let counting = 0

  const show = (s: Asking) => {
    if (state === s) changed()
  }

  async function compare(s: Asking): Promise<void> {
    const mine = ++counting
    const base = baseOfAsking(s)
    s.files = null
    if (!base) s.files = 0
    show(s)
    if (!base) return
    try {
      const at = { root: s.root, repo: s.repo, base }
      const got = (await ask('review.compare', at)) as CompareResult
      if (mine !== counting) return
      s.files = got.files
    } catch (e) {
      if (mine !== counting) return
      s.error ||= messageOf(e)
      s.files = 0
    }
    show(s)
  }

  /** Takes the branches of the picked repository, and counts. The branch picked stays while the
   * repository has it. */
  async function useBranches(s: Asking, got: Branches): Promise<void> {
    s.branches = got
    if (!got.branches.includes(s.branch)) s.branch = got.default ?? ''
    await compare(s)
  }

  /** Reads the branches of the picked repository. */
  async function branchesOf(s: Asking): Promise<void> {
    const repo = s.repo
    const mine = ++counting
    s.branches = null
    s.files = null
    show(s)
    try {
      const got = (await ask('review.branches', { root: s.root, repo })) as Branches
      if (mine === counting) await useBranches(s, got)
    } catch (e) {
      if (mine !== counting) return
      s.error ||= messageOf(e)
      s.files = 0
      show(s)
    }
  }

  /** Reads the branches, a new request id and the targets. What was typed and picked stays. */
  async function load(s: Asking): Promise<void> {
    s.loading = true
    changed()
    const failed = (e: unknown) => {
      s.error ||= messageOf(e)
      return null
    }
    const [draft, targets] = await Promise.all([
      (
        ask('review.draft', {
          root: s.root,
          ...(s.update ? { update: s.update.id } : {}),
        } satisfies DraftInput) as Promise<DraftResult>
      ).catch(failed),
      // The chat that wrote the review comes first for its update.
      (s.update
        ? ask('review.targets', { root: s.root, id: s.update.id })
        : ask('review.newTargets', { root: s.root })
      ).then((got) => pickerOf(got as TargetsResult, s.picker), failed),
    ])
    s.draft = draft ?? s.draft
    s.picker = targets ?? s.picker
    s.loading = false
    // The repository picked stays while the workspace has it.
    const kept = !!draft && draft.repos.some((r) => r.path === s.repo && r.path !== draft.repo)
    if (draft && !kept) s.repo = draft.repo
    show(s)
    if (!draft || s.update) return
    if (kept) await branchesOf(s)
    else await useBranches(s, draft)
  }

  return {
    get state(): Asking | null {
      return state
    },
    /** Opens the dialog for the workspace on screen, for a new review or for the update of `update`.
     * Resolves when it has loaded. */
    async open(update?: Updated): Promise<void> {
      const root = on()
      if (!root || state) return
      state = {
        root,
        update: update ?? null,
        loading: true,
        busy: false,
        draft: null,
        repo: '',
        branches: null,
        compare: 'uncommitted',
        branch: '',
        files: null,
        picker: null,
        extra: '',
        error: '',
        sent: null,
      }
      await load(state)
    },
    /** False while a request is on its way: its outcome would be lost. */
    close(): boolean {
      if (!state || state.busy) return false
      state = null
      changed()
      return true
    },
    async retry(): Promise<void> {
      if (!state || state.loading || state.busy) return
      state.error = ''
      await load(state)
    },
    dismiss(): void {
      if (state) state.error = ''
      changed()
    },
    async against(to: Compare): Promise<void> {
      if (!state || state.busy || state.compare === to) return
      state.compare = to
      if (state.branches) await compare(state)
      else changed()
    },
    async repository(path: string): Promise<void> {
      if (!state || state.busy || state.repo === path) return
      state.repo = path
      state.branch = ''
      state.error = ''
      await branchesOf(state)
    },
    async branch(name: string): Promise<void> {
      if (!state || state.busy) return
      state.branch = name
      await compare(state)
    },
    pick(key: string): void {
      if (state?.picker && !state.busy) state.picker.choice = key
      changed()
    },
    surface(surface: Surface): void {
      const p = state?.picker
      if (!p || state!.busy || (surface === 'chat' && !p.canChat)) return
      p.surface = surface
      changed()
      ask('review.setSurface', { surface }).catch(() => {})
    },
    type(extra: string): void {
      if (state) state.extra = extra
    },

    /** Sends the request. True when it went, or may have. */
    async send(): Promise<boolean> {
      const s = state
      if (!s || !canRequest(s)) return false
      const target = picked(s.picker!)!
      s.busy = true
      s.error = ''
      changed()
      const input: RequestInput = {
        root: s.root,
        request: s.draft!.request,
        ...(s.update ? { update: s.update.id } : { repo: s.repo, base: baseOfAsking(s) }),
        ...choiceOf(s.picker!, target),
        ...(s.extra.trim() ? { extra: s.extra } : {}),
      }
      try {
        s.sent = (await ask('review.request', input, SEND_TIMEOUT_MS)) as Sent
        return true
      } catch (e) {
        const lost =
          (e as { code?: unknown } | null)?.code === 'timeout' || /timed? ?out/i.test(messageOf(e))
        s.error = lost
          ? `Orca did not answer in time, so this may have been sent. Look at ${target.label} before you send it again.`
          : messageOf(e)
      } finally {
        s.busy = false
        changed()
      }
      // Who can take it now, and an id that was not used.
      await load(s)
      return false
    },
  }
}
export type Requester = ReturnType<typeof createRequester>

/* The markup. */

/** What the comparison holds, under the branch or the switch. */
export function countText(s: Asking): string {
  if (s.files === null) return 'Counting the files'
  const branch = s.compare === 'branch'
  if (!s.files)
    return branch
      ? s.branch
        ? `Nothing to review: nothing differs from ${s.branch}`
        : 'This repository has no branch to compare with'
      : 'Nothing to review: there are no uncommitted changes'
  const files = count(s.files, 'file')
  if (!branch || s.branch === s.branches?.current) return `${files} changed, not committed`
  return `${files} changed since ${s.branches?.current ?? 'HEAD'} left it`
}

/** The field that picks the repository, when the workspace has more than one. */
function repoHtml(s: Asking): string {
  const repos = s.draft?.repos ?? []
  const repo = repos.find((r) => r.path === s.repo)
  if (repos.length < 2 || !repo) return ''
  return `<div class="label">Repository</div><button class="target" type="button" data-act="repo" data-menu="repo" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`Repository: ${repo.name}. ${repo.path}`)}"${s.busy ? ' disabled' : ''}>${ICON.folder}<span class="target-text"><span class="target-name" title="${esc(repo.name)}">${esc(repo.name)}</span><span class="target-place" title="${esc(repo.path)}">${esc(repo.own ? 'The repository of this workspace' : repo.path)}</span></span>${ICON.chevron}</button>`
}

function whatHtml(s: Asking): string {
  const option = (to: Compare, name: string) =>
    `<button class="menu-seg-opt" type="button" data-act="against-${to}" aria-pressed="${s.compare === to}"${s.busy ? ' disabled' : ''}>${name}</button>`
  const seg = `<div class="label">What to review</div><span class="menu-seg is-wide-seg" role="group" aria-label="What to review">${option('uncommitted', 'Uncommitted changes')}${option('branch', 'Against a branch')}</span>`
  if (!s.draft || (!s.branches && s.files === null))
    return `${seg}<div class="target is-still" aria-busy="true"><span class="sk sk-line"></span></div>`
  const said = countText(s)
  if (s.compare === 'uncommitted')
    return `${seg}<p class="new-count" role="status">${esc(said)}</p>`
  return `${seg}<div class="label">Base branch</div><button class="target" type="button" data-act="branch" data-menu="branch" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`Base branch: ${s.branch || 'none'}. ${said}`)}"${s.busy || !s.branch ? ' disabled' : ''}>${ICON.branch}<span class="target-text"><span class="target-name" title="${esc(s.branch)}">${esc(s.branch || 'No branch')}</span><span class="target-place">${esc(said)}</span></span>${ICON.chevron}</button>`
}

const promptHtml = (s: Asking): string =>
  !s.draft && !s.loading
    ? ''
    : `<div class="label">Prompt</div>${s.draft ? `<p class="send-text is-prompt">${esc(s.draft.prompt)}</p>` : '<div class="send-text is-prompt"><span class="sk sk-line"></span></div>'}`

/** What an update is of, and what it does. */
const updateHtml = (u: Updated): string =>
  `<p class="dlg-text delete-name">${esc(u.title)}</p><p class="dlg-text is-quiet">The agent brings what the changed code touches up to date. Your comments, marks and test results stay.</p>`

/** The parts of the dialog before a request goes, in their order. */
export function requestParts(s: Asking): { key: string; html: string }[] {
  const parts = [
    { key: 'repo', html: s.update ? '' : repoHtml(s) },
    { key: 'what', html: s.update ? updateHtml(s.update) : whatHtml(s) },
    {
      key: 'target',
      html: s.picker || s.loading ? pickerHtml(s.picker, 'request-target', s.busy) : '',
    },
    { key: 'prompt', html: promptHtml(s) },
    { key: 'extra', html: extraHtml() },
  ].filter((p) => p.html)
  const error = s.error ? errorHtml(s.error, s.draft && s.picker ? 'dismiss' : 'retry') : ''
  return [...parts, { key: 'error', html: error }]
}
