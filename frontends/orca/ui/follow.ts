// What a page shows of a workspace: its review (frontends/orca/ui/session.ts) and the place in it, the same on the
// tab and on the sidebar. The reader's choices go to the worker (frontends/orca/src/shown.ts), which posts them to
// the other page; what comes from there is shown and never sent back. No DOM, so the tests drive two
// pages against the real worker.
import type {
  At,
  ChooseInput,
  ChooseResult,
  FeedbackPost,
  FileEntry,
  Picture,
  Selection,
  Shown,
  ShownPost,
  SidebarView,
  StampInput,
  StampResult,
} from '../src/protocol'
import { createFeedback, type FeedbackStore } from './feedback'
import { filesOf, keepPlace, viewsOf, type Place, type View } from './model'
import { createSession, rowOf, type Ask, type State } from './session'

/** Between two choices sent: a held arrow key would pass Orca's limit of 120 requests in 10 s. */
const SEND_MS = 150

/** `ref`: the reference of the step the reader went to. `at`: the line of the file they went to. */
export type Where = Place & { ref: number | null; at: At | null }
/** Why the place changed: the reader chose it here, the other page did, or a review came in. */
export type Cause = 'here' | 'there' | 'review'

export type Hooks = {
  /** The review, the list or an error changed. `fresh`: the review is another one, or updated. */
  draw(state: State, fresh: boolean): void
  /** The place changed in the review on screen. `was` is the one before. */
  move(was: Where, cause: Cause): void
  /** What the reviewer added changed. The review and the place in it did not. */
  noted?(): void
  /** Whether the review is in front of the reader: one that is stops being new. Without it, never. */
  showing?(): boolean
  /** What the sidebar shows. With a list and no review on it, what it has loaded is no choice to tell
   * the other page. */
  view?(): SidebarView
  picture?(): Picture
  /** The sidebar was asked for from the tab. */
  opened?(): void
}

const NOWHERE: Where = { flow: null, step: null, file: null, ref: null, at: null }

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
  /** The review the worker shows, as far as this page heard. */
  let told: string | null = null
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
        where = { ...place, ref: kept ? from.ref : null, at: lineIn(place.file, from) }
        if (coming?.review === review.id) picked = coming.picked
      }
      if (state.phase === 'gone' && before) leave(before.id)
      feedback.show(review?.id ?? null)
      if (review && fresh) feedback.arrive(review)
      hooks.draw(state, fresh)
      see()
    },
    feedback.prepare,
    on === 'tab',
  )
  let review = session.state.review

  /** The line `from` names in `file`. A line of another diff is not one of this review. */
  const lineIn = (file: string | null, from: Where): At | null =>
    from.at && from.file === file && from.at.diff === review?.diff ? from.at : null

  /** The review on screen was deleted: nothing of the reader's place in it, or on its way, is left. */
  function leave(id: string): void {
    where = NOWHERE
    views = []
    picked = unsent = false
    last = held = coming = null
    told = null
    feedback.forget(id)
  }

  /** The reviews the worker was told a page has shown, until the list says so too: an update of an
   * archived review makes it new again. */
  const seen = new Set<string>()
  function see(): void {
    const { state } = session
    for (const id of seen) if (rowOf(state, id)?.new === false) seen.delete(id)
    const id = review?.id
    if (!id || seen.has(id) || !hooks.showing?.()) return
    if (!rowOf(state, id)?.new) return
    seen.add(id)
    void ask('review.markSeen', { id }).catch(() => seen.delete(id))
  }

  const selection = (): Selection => ({
    review: review!.id,
    ...where,
    picked,
  })

  /** Sends the place to the worker. `quiet`: a review came in, and the reader chose nothing. */
  async function send(quiet = false): Promise<void> {
    if (sending || !review || (quiet && hooks.view && hooks.view() !== 'review')) return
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
        told = shown.review
        // A choice made meanwhile goes next.
        if (unsent) await new Promise((done) => setTimeout(done, SEND_MS))
        quiet = false
      } while (unsent)
    } catch {
      // The next poll sends it again, while there is a review to tell of.
      if (!quiet && review) unsent = true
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
    (['review', 'flow', 'step', 'file', 'ref'] as const).every((k) => a[k] === b[k]) &&
    (['diff', 'side', 'line'] as const).every((k) => a.at?.[k] === b.at?.[k])

  /** Shows what another page chose, when it is later than what this one shows. */
  async function take(next: Shown): Promise<void> {
    if (next.rev <= rev) return
    if (sending || unsent || picking) {
      if (!held || next.rev > held.rev) held = next
      return
    }
    rev = next.rev
    told = next.review
    last = next
    coming = next
    const drawn = review
    if (next.review !== review?.id) await session.load(next.review)
    if (coming !== next) return
    coming = null
    if (unsent || sending) return
    // Without an answer from the store there is nothing to tell the other page.
    if (!review || session.state.error) return
    // The review that was picked is gone: this page tells what is shown now.
    if (next.review !== review.id) return send(true)
    const was = where
    const place = keepPlace(next, views, review.files)
    const kept = place.flow === next.flow && place.step === next.step
    where = { ...place, ref: kept ? next.ref : null, at: lineIn(place.file, next) }
    picked = next.picked
    hooks.move(was, drawn === review ? 'there' : 'review')
  }

  /** Follows a choice of the reader on this page. */
  function choose(next: Partial<Where>): void {
    if (!review) return
    const was = where
    coming = null
    where = { ...where, ref: null, at: null, ...next }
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
    /** Goes to a line of a file, when the review on screen has the diff the line is of. */
    goToLine(file: string, at: At): boolean {
      if (!has(file) || at.diff !== review?.diff) return false
      choose({ file, at })
      return true
    },
    /** Goes to the code of one reference of the selected step. */
    goToRef(n: number): void {
      const ref = this.step?.refs[n]
      if (ref && !ref.diff && has(ref.file)) choose({ file: ref.file, ref: n })
    },
    see,
    async pick(id: string): Promise<void> {
      const loaded = id === review?.id
      if (picking ? id === picking : loaded && id === told) return
      coming = null
      // A review already loaded keeps its place; only the worker has to hear of it.
      if (loaded) picking = null
      else {
        picking = id
        await session.load(id)
        if (picking !== id) return
        picking = null
        if (review?.id !== id) return takeHeld()
        picked = false
      }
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
        const input: StampInput = {
          on,
          root,
          mine,
          ...(hidden ? { hidden } : {}),
          ...(hooks.view ? { view: hooks.view() } : {}),
          ...(hooks.picture ? { picture: hooks.picture() } : {}),
        }
        const got = (await ask('review.stamp', input)) as StampResult
        const known = sidebar
        sidebar = got.sidebar ?? sidebar
        if (sidebar !== known) hooks.draw(session.state, false)
        if (hidden) return
        see()
        if (unsent && !sending) await send()
        const before = review
        if (got.shown) await take(got.shown)
        if (got.open) hooks.opened?.()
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
    /** Reads the reviews again now: this page changed them. */
    reread: () => session.load(),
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
