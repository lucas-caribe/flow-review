// Finishing, reopening and deleting reviews in the sidebar: the menu of a review, the notice with Undo,
// and the question before a review is deleted. No DOM, so the tests drive it against the real worker.
import type { DeletionInput, DeletionResult, ListedReview, SidebarView } from '../src/protocol'
import type { MenuSpec } from './menu'
import { count } from './model'
import { messageOf, type Ask } from './session'
import { errorHtml, esc, ICON } from './view'

/** The command waits up to 45 s, most of it for the store's lock. */
const DELETE_MS = 60_000

export type Act = 'finish' | 'reopen' | 'delete'

/** What the menu of a review offers. */
export const reviewMenu = (
  title: string,
  finished: boolean,
  pick: (act: Act) => void,
): MenuSpec => ({
  label: `Actions for ${title}`,
  current: null,
  pick: (act) => pick(act as Act),
  groups: [
    {
      items: [
        finished
          ? { value: 'reopen', label: 'Reopen', icon: ICON.reopen }
          : { value: 'finish', label: 'Finish', icon: ICON.checkCircle },
      ],
    },
    { items: [{ value: 'delete', label: 'Delete', icon: ICON.trash }] },
  ],
})

/** The button that opens a review's menu, as the menu `row:<id>`. */
export const moreHtml = (id: string, title: string): string =>
  `<button class="icon-btn sm rv-more" type="button" data-menu="row:${esc(id)}" aria-haspopup="listbox" aria-expanded="false" aria-label="Actions for ${esc(title)}" title="Actions">${ICON.more}</button>`

/** The notice after a review was finished. */
export const undoHtml = (title: string): string =>
  `<div class="sent undo">${ICON.checkCircle}<span class="sent-text" title="${esc(title)}"><span>Finished</span> <span class="sent-name">${esc(title)}</span></span><button class="link-btn" type="button" data-action="undo"><span>Undo</span></button><button class="icon-btn sm" type="button" data-action="dismiss-undo" aria-label="Dismiss" title="Dismiss">${ICON.close}</button></div>`

/** What an open review says while it is finished. */
export const finishedNoteHtml = (): string =>
  `<div class="sent is-finished">${ICON.checkCircle}<span class="sent-text">This review is finished</span></div>`

/** Where the focus goes once the row `id` has left `rows`: the one that takes its place, else the last. */
export function neighbor(rows: readonly ListedReview[], id: string): string | null {
  const at = rows.findIndex((r) => r.id === id)
  return (rows[at + 1] ?? rows[at - 1])?.id ?? null
}

/** The question before a review is deleted. */
export type Deleting = {
  root: string
  id: string
  title: string
  /** What the sidebar showed when it was asked. */
  from: SidebarView
  /** What goes with the review; null while it is read. */
  what: DeletionResult | null
  busy: boolean
  error: string
}

export function createRemover(ask: Ask, changed: () => void) {
  let state: Deleting | null = null

  return {
    get state(): Deleting | null {
      return state
    },
    /** Asks about a review. Nothing is deleted before `confirm`. */
    async open(on: Pick<Deleting, 'root' | 'id' | 'title' | 'from'>): Promise<void> {
      if (state) return
      const { root, id } = on
      const s: Deleting = (state = { ...on, what: null, busy: false, error: '' })
      changed()
      try {
        s.what = (await ask('review.deletion', {
          root,
          id,
        } satisfies DeletionInput)) as DeletionResult
      } catch (e) {
        s.error = messageOf(e)
      }
      if (state === s) changed()
    },
    /** False while the review is being deleted. */
    close(): boolean {
      if (!state || state.busy) return false
      state = null
      changed()
      return true
    },
    /** Deletes the review, once, when what goes with it is on screen. True when it is gone. */
    async confirm(): Promise<boolean> {
      const s = state
      if (!s?.what || s.busy) return false
      s.busy = true
      s.error = ''
      changed()
      try {
        await ask('review.delete', { root: s.root, id: s.id } satisfies DeletionInput, DELETE_MS)
        state = null
        return true
      } catch (e) {
        s.busy = false
        s.error = messageOf(e)
        return false
      } finally {
        changed()
      }
    },
  }
}

/** What is lost with a review, in words. */
export function lossText({ comments, note, tests }: DeletionResult): string {
  const parts = [
    ...(comments ? [count(comments, 'comment')] : []),
    ...(note ? ['the overall note'] : []),
    ...(tests ? [count(tests, 'test result')] : []),
  ]
  if (!parts.length) return 'It has no comments and no test results.'
  const last = parts.pop()!
  const all = parts.length ? `${parts.join(', ')} and ${last}` : last
  return `${all[0].toUpperCase()}${all.slice(1)} ${comments + tests + Number(note) > 1 ? 'go' : 'goes'} with it.`
}

export function deletingHtml(s: Deleting): string {
  const { what } = s
  const lost = what
    ? `<p class="dlg-text">${esc(lossText(what))} This cannot be undone.</p>`
    : s.error
      ? ''
      : '<p class="dlg-text is-quiet">Reading what goes with it</p>'
  const warn = what?.working
    ? `<div class="sent is-warn">${ICON.warn}<div class="sent-text"><p class="sent-name">An agent is still ${what.updating ? 'updating this review' : 'working through its comments'}</p><p>${what.agent ? `${esc(what.agent)}. ` : ''}It can no longer ${what.updating ? 'save its update' : 'read them'} once the review is deleted.</p></div></div>`
    : ''
  return `<p class="dlg-text delete-name">${esc(s.title)}</p>${lost}${warn}${s.error ? errorHtml(s.error) : ''}`
}
