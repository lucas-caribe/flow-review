// What a page shows of a workspace: its review (ui/session.ts) and the place in it, the same on the
// tab and on the sidebar. The reader's choices go to the worker (src/shown.ts), which posts them to
// the other page; what comes from there is shown and never sent back. No DOM, so the tests drive two
// pages against the real worker.
import type {
  ChooseInput,
  ChooseResult,
  FeedbackPost,
  FileEntry,
  Selection,
  Shown,
  ShownPost,
  StampInput,
  StampResult,
} from '../src/protocol'
import { createFeedback, type FeedbackStore } from './feedback'
import { filesOf, keepPlace, viewsOf, type Place, type View } from './model'
import { createSession, type Ask, type State } from './session'

/** Between two choices sent: a held arrow key would pass Orca's limit of 120 requests in 10 s. */
const SEND_MS = 150

/** `ref`: the reference of the step the reader went to. */
export type Where = Place & { ref: number | null }
/** Why the place changed: the reader chose it here, the other page did, or a review came in. */
export type Cause = 'here' | 'there' | 'review'

export type Hooks = {
  /** The review, the list or an error changed. `fresh`: the review is another one, or updated. */
  draw(state: State, fresh: boolean): void
  /** The place changed in the review on screen. `was` is the one before. */
  move(was: Where, cause: Cause): void
  /** What the reviewer added changed. The review and the place in it did not. */
  noted?(): void
}

const NOWHERE: Where = { flow: null, step: null, file: null, ref: null }

export function createFollower(
  ask: Ask,
  on: StampInput['on'],
  root: string,
  hooks: Hooks,
  /** What the reviewer added; a page that keeps it over a change of workspace passes it in. */
  feedback: FeedbackStore = createFeedback(ask, root, () => hooks.noted?.()),
) {
  let where = NOWHERE
  let views: View[] = []
  let picked = false
  let rev = 0
  /** A selection being brought in, whose place the review it names opens on. */
  let coming: Shown | null = null
  /** The last selection taken, to go back to when its review could not be read. */
  let last: Shown | null = null
  /** The reader's last choice, until it is sent, and the last one from elsewhere meanwhile. */
  let unsent = false
  let sending = false
  let held: Shown | null = null
  /** The review the reader picked, while it loads. */
  let picking: string | null = null
  let sentAt = 0
  let polling = false
  let sidebar: boolean | null = null

  const session = createSession(
    ask,
    root,
    (state: State) => {
      const before = review
      review = state.review
      const fresh = review !== before
      if (review && fresh) {
        views = viewsOf(review)
        const from = coming?.review === review.id ? coming : before ? where : NOWHERE
        const place = keepPlace(from, views, review.files)
        const kept = place.flow === from.flow && place.step === from.step
        where = { ...place, ref: kept ? from.ref : null }
        if (coming?.review === review.id) picked = coming.picked
      }
      feedback.show(review?.id ?? null)
      if (review && fresh) feedback.arrive(review)
      hooks.draw(state, fresh)
    },
    feedback.prepare,
  )
  let review = session.state.review

  const selection = (): Selection => ({
    review: review!.id,
    newest: session.newest,
    ...where,
    picked,
  })

  /** Sends the place to the worker. `quiet`: a review came in, and the reader chose nothing. */
  async function send(quiet = false): Promise<void> {
    if (sending || !review) return
    sending = true
    let refused: Shown | null = null
    try {
      const pause = quiet ? 0 : sentAt + SEND_MS - Date.now()
      if (pause > 0) await new Promise((done) => setTimeout(done, pause))
      do {
        if (!quiet) unsent = false
        sentAt = Date.now()
        const input: ChooseInput = { root, selection: selection(), known: rev, quiet }
        const { shown } = (await ask('review.choose', input)) as ChooseResult
        if (quiet && shown.rev > rev && !same(shown, input.selection)) refused = shown
        else rev = Math.max(rev, shown.rev)
        // A choice made meanwhile goes next.
        if (unsent) await new Promise((done) => setTimeout(done, SEND_MS))
        quiet = false
      } while (unsent)
    } catch {
      // The next poll sends it again.
      if (!quiet) unsent = true
    }
    sending = false
    if (unsent) return
    if (refused && (!held || refused.rev > held.rev)) held = refused
    await takeHeld()
  }

  async function takeHeld(): Promise<void> {
    const next = held
    held = null
    if (next) await take(next)
  }

  const same = (a: Selection, b: Selection) =>
    (['review', 'newest', 'flow', 'step', 'file', 'ref'] as const).every((k) => a[k] === b[k])

  /** Shows what another page chose, when it is later than what this one shows. */
  async function take(next: Shown): Promise<void> {
    if (next.rev <= rev) return
    if (sending || unsent || picking) {
      if (!held || next.rev > held.rev) held = next
      return
    }
    rev = next.rev
    last = next
    coming = next
    const drawn = review
    if (next.review !== review?.id || next.newest !== session.newest)
      await session.load(next.review, next.newest)
    if (coming !== next) return
    coming = null
    if (unsent || sending) return
    // Without an answer from the store there is nothing to tell the other page.
    if (!review || session.state.error) return
    // The other page has yet to hear of a newer review: this one tells what is shown now.
    if (next.review !== review.id || next.newest !== session.newest) return send(true)
    const was = where
    const place = keepPlace(next, views, review.files)
    const kept = place.flow === next.flow && place.step === next.step
    where = { ...place, ref: kept ? next.ref : null }
    picked = next.picked
    hooks.move(was, drawn === review ? 'there' : 'review')
  }

  /** Follows a choice of the reader on this page. */
  function choose(next: Partial<Where>): void {
    if (!review) return
    const was = where
    coming = null
    where = { ...where, ref: null, ...next }
    picked ||= 'flow' in next || 'step' in next
    unsent = true
    hooks.move(was, 'here')
    void send()
  }

  return {
    root,
    feedback,
    get state() {
      return session.state
    },
    get review() {
      return review
    },
    get views(): readonly View[] {
      return views
    },
    get where(): Readonly<Where> {
      return where
    },
    get picked() {
      return picked
    },
    get view() {
      return views.find((v) => v.id === where.flow)
    },
    get step() {
      return this.view?.steps.find((s) => s.id === where.step)
    },
    /** Whether the review panel is in view in Orca's sidebar; null while that is not known. */
    get sidebar() {
      return sidebar
    },

    selectFlow(id: string): void {
      const v = views.find((x) => x.id === id)
      if (v) choose({ flow: v.id, ...placeOf(v, v.steps[0]?.id ?? null) })
    },
    selectStep(id: string): void {
      const v = views.find((x) => x.id === where.flow)
      if (v?.steps.some((s) => s.id === id)) choose(placeOf(v, id))
    },
    /** The step `by` places on, around the flow's ends. */
    moveStep(by: 1 | -1): void {
      const v = views.find((x) => x.id === where.flow)
      if (!v?.steps.length) return
      const at = v.steps.findIndex((s) => s.id === where.step)
      choose(placeOf(v, v.steps[(at + by + v.steps.length) % v.steps.length].id))
    },
    openFile: (file: string) => choose({ file }),
    /** Goes to the code of one reference of the selected step. */
    goToRef(n: number): void {
      const ref = this.step?.refs[n]
      if (ref && !ref.diff && has(ref.file)) choose({ file: ref.file, ref: n })
    },
    async pick(id: string): Promise<void> {
      if (id === (picking ?? review?.id)) return
      coming = null
      picking = id
      await session.load(id)
      if (picking !== id) return
      picking = null
      if (review?.id !== id) return takeHeld()
      picked = false
      unsent = true
      await send()
    },
    /** Reads the reviews again after a failure. */
    async load(): Promise<void> {
      if (!review && last) {
        rev = 0
        await take(last)
      } else await session.load()
      await send(true)
    },

    /** Asks the worker what is new. `hidden`: the page is going out of view. */
    async poll(hidden = false): Promise<void> {
      if (polling) return
      polling = true
      try {
        const mine = review && rev ? { ...selection(), rev } : null
        const input: StampInput = { on, root, mine, ...(hidden ? { hidden } : {}) }
        const got = (await ask('review.stamp', input)) as StampResult
        const known = sidebar
        sidebar = got.sidebar ?? sidebar
        if (sidebar !== known) hooks.draw(session.state, false)
        if (hidden) return
        if (unsent && !sending) await send()
        const before = review
        if (got.shown) await take(got.shown)
        await session.heard(got.stamp)
        await feedback.heard(got.notes)
        // A review that came in by itself: the other page hears where this one ended up.
        if (review && review !== before) await send(true)
      } catch (e) {
        session.failed(e)
      } finally {
        polling = false
      }
    },
    heard(post: ShownPost): void {
      if (post.root === root) void take(post.shown)
    },
    noted: (post: FeedbackPost) => feedback.posted(post),
    rows: (file: FileEntry) => session.rows(file),
  }

  function has(path: string): boolean {
    return !!review?.files.some((f) => f.path === path)
  }
  /** Where a step puts the reader: in the file on screen when it is one of the step's. */
  function placeOf(v: View, id: string | null): Pick<Where, 'step' | 'file'> {
    const step = v.steps.find((s) => s.id === id)
    const files = step ? filesOf(step).filter(has) : []
    const file = files.length && !files.includes(where.file ?? '') ? files[0] : (where.file ?? null)
    return { step: id, file }
  }
}
export type Follower = ReturnType<typeof createFollower>
