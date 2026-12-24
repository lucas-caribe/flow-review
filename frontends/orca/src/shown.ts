// What the tab and the sidebar show, kept in one place so that both show the same. A page says what the
// reader picked, the worker gives it a number and posts it to every page, and each page follows the
// highest number it has seen. The worker keeps nothing on disk: after a restart it learns the
// selection from the pages, which send theirs with every `review.stamp`.
import { isAbsolute } from 'node:path'
import type {
  At,
  ChooseInput,
  ChooseResult,
  LandedResult,
  RevealResult,
  Selection,
  Shown,
  ShownPost,
  SidebarShows,
  StampInput,
  ViewInput,
  WhoPost,
} from './protocol'
import { diffId, refuse, reviewId } from './reviews'

/** Workspaces whose selection is kept. */
const KEPT = 50
const TEXT_MAX = 4096
/** A tab in view answers a question within this time, or it is opened. It takes a few milliseconds, and
 * the reader waits all of it for a tab that Orca has just dropped. */
const SEEN_MS = 100
/** A page in view asks every 2 s: one that has not for this long is out of view. */
const PAGE_MS = 5000
/** The longest a page waits for a tab it opened to load. */
const LAND_MS = 8000

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

export function rootOf(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !isAbsolute(value) ||
    value.includes('\0') ||
    value.length > TEXT_MAX
  )
    throw refuse('Invalid workspace folder')
  return value
}
function textOf(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > TEXT_MAX) throw refuse('Invalid selection')
  return value
}
const whole = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

function atOf(value: unknown): At | null {
  if (value === null || value === undefined) return null
  if (
    !isRecord(value) ||
    !whole(value.line) ||
    value.line < 1 ||
    (value.side !== 'new' && value.side !== 'old')
  )
    throw refuse('Invalid selection')
  return { diff: diffId(value.diff), side: value.side, line: value.line }
}
function selectionOf(value: unknown): Selection {
  if (!isRecord(value) || typeof value.picked !== 'boolean') throw refuse('Invalid selection')
  if (value.ref !== null && !whole(value.ref)) throw refuse('Invalid selection')
  return {
    review: reviewId(value.review),
    flow: textOf(value.flow),
    step: textOf(value.step),
    file: textOf(value.file),
    ref: value.ref,
    at: atOf(value.at),
    picked: value.picked,
  }
}
function shownOf(value: unknown): Shown | null {
  if (value === undefined || value === null) return null
  if (!isRecord(value) || !whole(value.rev)) throw refuse('Invalid selection')
  return { ...selectionOf(value), rev: value.rev }
}

const showsOf = ({ view, picture, split }: Partial<SidebarShows>) => ({ view, picture, split })

const FIELDS = ['review', 'flow', 'step', 'file', 'ref'] as const
const same = (a: Selection, b: Selection) =>
  FIELDS.every((k) => a[k] === b[k]) && sameAt(a.at, b.at)
const sameAt = (a: At | null, b: At | null) =>
  a?.diff === b?.diff && a?.side === b?.side && a?.line === b?.line

export type Post = (event: 'review.shown' | 'review.who', payload: ShownPost | WhoPost) => void

/** `openTab` opens the tab of the workspace at a root. `exists` tells whether the store has a review: a
 * deleted one is shown nowhere, whatever a page that has not heard of it says. */
export function createShown(
  post: Post,
  openTab: (root: string) => Promise<unknown>,
  now: () => number = Date.now,
  exists: (review: string) => boolean = () => true,
) {
  const shown = new Map<string, Shown>()
  const started = now()
  /** When the sidebar last asked; null before it ever did. */
  let panelAt: number | null = null
  /** What the sidebar shows of each workspace, or showed last: Orca loads its page anew. */
  const views = new Map<string, SidebarShows>()
  /** When the tab of each workspace last asked while in view. */
  const tabAt = new Map<string, number>()
  /** When the tab of each workspace was last opened from here, and who waits for it to load. */
  const openedAt = new Map<string, number>()
  const landing = new Map<string, Set<() => void>>()
  let asks = 0
  const asked = new Map<number, () => void>()
  /** Workspaces whose sidebar should show the review, not the list, when it next asks. */
  const wanted = new Set<string>()

  function keep(root: string, next: Shown): Shown {
    shown.delete(root)
    shown.set(root, next)
    for (const old of shown.keys()) if (shown.size > KEPT) shown.delete(old)
    post('review.shown', { root, shown: next })
    return next
  }

  function keepView(root: string, shows: Record<keyof SidebarShows, unknown>): void {
    const { view, picture, split } = shows
    if (
      (view !== 'list' && view !== 'finished' && view !== 'review') ||
      (picture !== undefined && picture !== 'steps' && picture !== 'classes') ||
      (split !== undefined && !whole(split))
    )
      throw refuse('Invalid view')
    views.delete(root)
    views.set(root, {
      view,
      ...(picture ? { picture } : {}),
      ...(split === undefined ? {} : { split }),
    })
    for (const old of views.keys()) if (views.size > KEPT) views.delete(old)
  }

  async function open(root: string): Promise<unknown> {
    openedAt.delete(root)
    openedAt.set(root, now())
    for (const old of openedAt.keys()) if (openedAt.size > KEPT) openedAt.delete(old)
    return openTab(root)
  }

  return {
    open,
    /** Waits until the tab that was opened for a root is in view and has loaded. False when it takes
     * too long. */
    async landed(input: unknown): Promise<LandedResult> {
      const root = rootOf(isRecord(input) ? input.root : undefined)
      if ((tabAt.get(root) ?? -Infinity) >= (openedAt.get(root) ?? -Infinity))
        return { landed: tabAt.has(root) }
      const waiting = landing.get(root) ?? new Set()
      landing.set(root, waiting)
      const landed = await new Promise<boolean>((done) => {
        const late = setTimeout(() => {
          waiting.delete(here)
          done(false)
        }, LAND_MS)
        const here = () => {
          clearTimeout(late)
          done(true)
        }
        waiting.add(here)
      })
      return { landed }
    },
    view(input: unknown): null {
      const asking = (isRecord(input) ? input : {}) as Partial<ViewInput>
      keepView(rootOf(asking.root), showsOf(asking))
      return null
    },
    /** What the sidebar showed of `root` last. */
    viewOf: (root: string): SidebarShows | undefined => views.get(root),

    /** The reader asked for the sidebar from the tab of `root`. */
    want(root: string): void {
      wanted.add(root)
    },

    choose(input: unknown): ChooseResult {
      const asking = (isRecord(input) ? input : {}) as Partial<ChooseInput>
      const root = rootOf(asking.root)
      const next = selectionOf(asking.selection)
      const known = asking.known
      if (!whole(known)) throw refuse('Invalid selection')
      if (!exists(next.review)) throw refuse('That review was deleted')
      const have = shown.get(root)
      if (asking.quiet && have && (have.rev > known || same(have, next))) return { shown: have }
      // The clock orders a choice after the ones of an earlier worker too. A page that chose nothing
      // only counts on from what it knows: another page may hold a choice this worker has yet to hear.
      const rev = Math.max(asking.quiet ? 0 : now(), known + 1, (have?.rev ?? 0) + 1)
      return { shown: keep(root, { ...next, rev }) }
    },

    /** What a page should show, given what it shows (`review.stamp`), and whether the sidebar is in
     * view. */
    meet(input: unknown): { shown: Shown | null; sidebar: boolean | null; open?: true } {
      const asking = (isRecord(input) ? input : {}) as Partial<StampInput>
      if (asking.on !== 'tab' && asking.on !== 'sidebar') throw refuse('Invalid page')
      if (asking.on === 'sidebar') panelAt = asking.hidden ? -Infinity : now()
      const sidebar =
        panelAt === null && now() - started < PAGE_MS
          ? null
          : now() - (panelAt ?? -Infinity) < PAGE_MS
      if (asking.root === null) return { shown: null, sidebar }
      const root = rootOf(asking.root)
      const said = shownOf(asking.mine)
      const mine = said && exists(said.review) ? said : null
      if (asking.on === 'tab') {
        tabAt.delete(root)
        if (!asking.hidden) {
          tabAt.set(root, now())
          for (const here of landing.get(root) ?? []) here()
          landing.delete(root)
        }
        for (const old of tabAt.keys()) if (tabAt.size > KEPT) tabAt.delete(old)
      }
      if (asking.view !== undefined) keepView(root, showsOf(asking))
      let have = shown.get(root)
      if (have && !exists(have.review)) {
        shown.delete(root)
        have = undefined
      }
      const open =
        asking.on === 'sidebar' && !asking.hidden && wanted.delete(root)
          ? { open: true as const }
          : {}
      if (mine && (!have || mine.rev > have.rev))
        return { shown: keep(root, mine), sidebar, ...open }
      return { shown: have ?? null, sidebar, ...open }
    },

    /** Opens the tab of a root, unless one in view answers. With none lately in view it opens at once:
     * the reader is waiting for it. */
    async reveal(input: unknown): Promise<RevealResult> {
      const root = rootOf(isRecord(input) ? input.root : undefined)
      const lately = Math.max(started, tabAt.get(root) ?? -Infinity)
      if (now() - lately >= PAGE_MS) {
        await open(root)
        return { opened: true }
      }
      const ask = ++asks
      const seen = await new Promise<boolean>((done) => {
        const late = setTimeout(() => done(false), SEEN_MS)
        asked.set(ask, () => {
          clearTimeout(late)
          done(true)
        })
        post('review.who', { root, ask })
      })
      asked.delete(ask)
      if (!seen) await open(root)
      return { opened: !seen }
    },

    seen(input: unknown): null {
      if (isRecord(input) && typeof input.ask === 'number') asked.get(input.ask)?.()
      return null
    },
  }
}
