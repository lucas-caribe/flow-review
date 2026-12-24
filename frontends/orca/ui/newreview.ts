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

export type Compare = 'uncommitted' | 'branch' | 'commits'
/** The ends of a range of commits. */
export type End = 'from' | 'to'
/** In the order the dialog asks for them: what to review, then what it is compared with. */
export const ENDS: readonly End[] = ['to', 'from']
export const END_NAME: Record<End, string> = { from: 'Against', to: 'Review' }
/** How long the reader has stopped typing a ref before the files are counted. */
export const TYPING = { ms: 350 }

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
  /** The ends of the range, as typed or picked: a branch or a commit each. */
  from: string
  to: string
  /** Why the files of the range could not be counted. */
  wrong: string
  /** How many files the comparison holds; null while they are counted. */
  files: number | null
  picker: Picker | null
  extra: string
  error: string
  sent: Sent | null
}
/** What the review is to compare: `base` is empty while there is nothing to compare with, and so is
 * `head` while a range has no end. */
export function comparedOf(s: Asking): { base: string; head?: string } {
  if (s.compare === 'commits') return { base: s.from.trim(), head: s.to.trim() }
  return { base: s.compare === 'branch' ? s.branch : 'HEAD' }
}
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
    const what = comparedOf(s)
    const none = !what.base || what.head === ''
    s.wrong = ''
    s.files = none ? 0 : null
    show(s)
    if (none) return
    try {
      const at = { root: s.root, repo: s.repo, ...what }
      const got = (await ask('review.compare', at)) as CompareResult
      if (mine !== counting) return
      s.files = got.files
    } catch (e) {
      if (mine !== counting) return
      if (s.compare === 'commits') s.wrong = messageOf(e)
      else s.error ||= messageOf(e)
      s.files = 0
    }
    show(s)
  }

  /** Takes the branches of the picked repository, and counts. The branch picked stays while the
   * repository has it, and so does a range that is not empty. */
  async function useBranches(s: Asking, got: Branches): Promise<void> {
    s.branches = got
    if (!got.branches.includes(s.branch)) s.branch = got.default ?? ''
    if (!s.from && !s.to) {
      s.from = got.default ?? ''
      s.to = got.current && got.current !== got.default ? got.current : ''
    }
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
        from: '',
        to: '',
        wrong: '',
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
      Object.assign(state, { branch: '', from: '', to: '', wrong: '', error: '' })
      await branchesOf(state)
    },
    async branch(name: string): Promise<void> {
      if (!state || state.busy) return
      state.branch = name
      await compare(state)
    },
    /** An end of the range. The files are counted at once for a picked one, and once the reader
     * stopped typing for a `typed` one. */
    async end(end: End, name: string, typed = false): Promise<void> {
      const s = state
      if (!s || s.busy) return
      const was = s[end].trim()
      s[end] = name
      if (typed && name.trim() === was) return
      if (typed) {
        const mine = ++counting
        s.wrong = ''
        s.files = null
        changed()
        await new Promise((done) => setTimeout(done, TYPING.ms))
        if (mine !== counting || state !== s) return
      }
      await compare(s)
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
        ...(s.update ? { update: s.update.id } : { repo: s.repo, ...comparedOf(s) }),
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

/** What the comparison holds, under the branch, the range or the switch. */
export function countText(s: Asking): string {
  if (s.compare === 'commits') return rangeText(s)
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

function rangeText(s: Asking): string {
  if (s.wrong) return s.wrong
  const { base, head } = comparedOf(s)
  if (!base && !head)
    return 'Name what to review and what to compare it with: a branch or a commit each'
  if (!base) return 'Name the branch or commit to compare with'
  if (!head) return 'Name the branch or commit to review'
  if (s.files === null) return 'Counting the files'
  if (!s.files) return `Nothing to review: ${head} has no changes since it left ${base}`
  return `${count(s.files, 'file')} changed in ${head} since it left ${base}`
}
/** The end of the range that `wrong` is about. */
export const wrongEnd = (s: Asking): End | null =>
  (s.wrong && ENDS.find((e) => s.wrong.startsWith(`${END_NAME[e]} `))) || null

/** The two ends of a range. Their texts, and what the range holds, are set on the page, so that a field
 * being typed in stays. */
function rangeHtml(): string {
  const field = (end: End) =>
    `<label class="label" for="ref-${end}">${END_NAME[end]}</label><div class="field ref-field" data-menu-box><input class="input" id="ref-${end}" data-ref="${end}" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Branch or commit" aria-describedby="ref-count"><button class="icon-btn sm" type="button" data-menu="${end}" aria-haspopup="listbox" aria-expanded="false" aria-label="${END_NAME[end]}: pick a branch" title="Pick a branch">${ICON.chevron}</button></div>`
  return `<div class="range">${ENDS.map(field).join('')}<p class="new-count" id="ref-count" role="status"></p></div>`
}
export const rangeCountHtml = (s: Asking): string =>
  `${s.wrong ? ICON.warn : ''}<span>${esc(countText(s))}</span>`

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
  const seg = `<div class="label">What to review</div><span class="menu-seg is-wide-seg" role="group" aria-label="What to review">${option('uncommitted', 'Uncommitted')}${option('branch', 'Branch')}${option('commits', 'Commits')}</span>`
  if (!s.draft || (!s.branches && s.files === null))
    return `${seg}<div class="target is-still" aria-busy="true"><span class="sk sk-line"></span></div>`
  if (s.compare === 'commits') return `${seg}${rangeHtml()}`
  const said = countText(s)
  if (s.compare === 'uncommitted')
    return `${seg}<p class="new-count" role="status">${esc(said)}</p>`
  return `${seg}<div class="label">Compare the current branch with</div><button class="target" type="button" data-act="branch" data-menu="branch" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`Compare the current branch with: ${s.branch || 'none'}. ${said}`)}"${s.busy || !s.branch ? ' disabled' : ''}>${ICON.branch}<span class="target-text"><span class="target-name" title="${esc(s.branch)}">${esc(s.branch || 'No branch')}</span><span class="target-place">${esc(said)}</span></span>${ICON.chevron}</button>`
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
