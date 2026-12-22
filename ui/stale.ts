// Whether the code has changed since the review on screen, and loading it (`Refresh`). Orca has no
// event for a changed file, so the tab asks while it is in view. No DOM, so the tests drive it.
import type { ChangedResult, RefreshInput, Review } from '../src/protocol'
import { messageOf, type Ask } from './session'

/** The least time from one answer to the next question. */
export const LOOK_MS = 5000
/** A question that took long waits this many times as long before the next: a large repository spends
 * at most a tenth of the time on it. */
const REST = 10

/** `same` also stands for not knowing yet. */
export type Stale =
  { is: 'same' } | { is: 'changed' } | { is: 'refreshing' } | { is: 'failed'; error: string }

export type Watched = {
  root: string
  review: Pick<Review, 'id' | 'diff'> | null
  /** Reads the review again. */
  load(): Promise<void>
}

/** `on` answers what the page shows; `changed` runs after each change of the state. */
export function createWatch(
  ask: Ask,
  on: () => Watched | null,
  changed: () => void,
  now: () => number = Date.now,
) {
  let state: Stale = { is: 'same' }
  /** The review the state is about, as `<id> <diff>`. */
  let about = ''
  let asking = false
  let again = false
  let next = 0

  const named = () => {
    const { review } = on() ?? {}
    return review ? `${review.id} ${review.diff}` : ''
  }
  const set = (to: Stale) => {
    if (to.is === state.is && to.is !== 'failed') return
    state = to
    changed()
  }

  return {
    get state(): Stale {
      return state
    },
    /** The review on screen may be another one, or on another diff: what was known goes. */
    follow(): void {
      if (named() === about) return
      about = named()
      next = 0
      if (state.is !== 'refreshing') set({ is: 'same' })
    },
    /** Asks whether the code has changed, one question at a time, when it is time to. `soon`: now, or
     * once the question under way is answered. */
    async look(soon = false): Promise<void> {
      const { review } = on() ?? {}
      if (!review || state.is === 'refreshing') return
      if (asking) {
        again ||= soon
        return
      }
      if (!soon && now() < next) return
      asking = true
      const from = now()
      const was = about
      try {
        const got = (await ask('review.changed', { id: review.id })) as ChangedResult
        if (was === about && (state as Stale).is !== 'refreshing')
          if (!got.changed) set({ is: 'same' })
          else if (state.is !== 'failed') set({ is: 'changed' })
      } catch {
        // What is on screen stays, and Refresh says what is wrong.
      }
      asking = false
      next = now() + Math.max(LOOK_MS, (now() - from) * REST)
      if (!again) return
      again = false
      await this.look(true)
    },
    /** Loads the present code into the review. True when it is on screen. */
    async refresh(): Promise<boolean> {
      const at = on()
      if (!at?.review || state.is === 'refreshing') return false
      const { id } = at.review
      set({ is: 'refreshing' })
      let error: string | null = null
      try {
        await ask('review.refresh', { root: at.root, id } satisfies RefreshInput)
        await at.load()
      } catch (e) {
        error = messageOf(e)
      }
      const here = on()?.root === at.root && on()?.review?.id === id
      about = named()
      next = now() + LOOK_MS
      set(error && here ? { is: 'failed', error } : { is: 'same' })
      return !error && here
    },
  }
}
