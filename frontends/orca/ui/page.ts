// What both pages do with the DOM: icons, the focus across a redraw, the keys of a flow, and following
// the worker while the page is in view.
import type { FeedbackPost, ShownPost, StepRange, WhoPost } from '../src/protocol'
import type { Follower } from './follow'
import type { MenuSpec } from './menu'
import { trapTab } from './modal'
import { count } from './model'
import { countText, doneOf, marking, rangeName, stepMarks } from './ranges'
import { patient } from './session'
import { ICON } from './view'

export const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
const POLL_MS = 2000

export function fillIcons(): void {
  for (const slot of document.querySelectorAll<HTMLElement>('[data-icon]'))
    slot.innerHTML = ICON[slot.dataset.icon as keyof typeof ICON]
}

/** The page is out of view. */
export const hidden = () => document.hidden || !innerWidth

export const ask = patient((name, input, timeoutMs) =>
  orca.plugin.request(name, input as never, timeoutMs ? { timeoutMs } : undefined),
)

/** Tells a screen reader. */
export const say = (text: string) => {
  $('said').textContent = text
}
export function sayStep(at: Follower): void {
  const { view, step } = at
  if (view && step)
    say(`Step ${view.steps.indexOf(step) + 1} of ${view.steps.length}: ${step.label}`)
}

/** Puts `text` on the clipboard, within a click or key press. Orca denies its pages the permission that
 * `navigator.clipboard` asks for; the copy command needs none. False when nothing was copied. */
export function copy(text: string): boolean {
  let done = false
  const put = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text)
    e.preventDefault()
    done = !!e.clipboardData
  }
  document.addEventListener('copy', put, { once: true })
  const ran = document.execCommand('copy')
  document.removeEventListener('copy', put)
  return ran && done
}

/** Keeps Tab within a dialog's box. */
export function keepTab(e: KeyboardEvent, box: HTMLElement, stops: string): void {
  const all = [...box.querySelectorAll<HTMLElement>(stops)]
  const to = trapTab(all.length, all.indexOf(document.activeElement as HTMLElement), e.shiftKey)
  if (to === null) return
  e.preventDefault()
  ;(all[to] ?? box).focus()
}

export const attr = (e: Event, name: string) =>
  (e.target as Element).closest<HTMLElement>(`[data-${name}]`)?.getAttribute(`data-${name}`)

const NAMED = [
  'step',
  'flow',
  'req',
  'file',
  'folder',
  'move',
  'ref',
  'openRef',
  'check',
  'range',
  'openRange',
  'menu',
  'action',
  'review',
  'dismiss',
  'view',
  'at',
  'more',
  'tests',
] as const
/** Runs `draw`, which replaces markup. The control that had the focus gives it to the one that took
 * its place. */
export function keepingFocus(draw: () => void): void {
  const was = document.activeElement as HTMLElement | null
  const box = was?.closest<HTMLElement>('[id]:not([data-step])')
  const key = was && NAMED.find((k) => was.dataset[k] !== undefined)
  draw()
  if (!was || !key || !box || was.isConnected) return
  const name = `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`
  $(box.id)
    ?.querySelector<HTMLElement>(`[${name}="${CSS.escape(was.dataset[key]!)}"]`)
    ?.focus({ preventScroll: true })
}

/** Whether keys pressed on `target` type text. */
export const inField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('textarea, input:not([type="checkbox"])'))

/** Marks the selected step as reviewed, or takes the mark away. */
export function toggleMark(at: Follower): void {
  const { review, view, step, feedback } = at
  if (!review || !view || view.leftOut || !step || !feedback.data) return
  const on = marking(feedback.data, review, view.id, step.id) !== 'yes'
  const marks = stepMarks(feedback.data, review, view.id, step.id)
  if (marks && !marks.alone) void feedback.markRanges(review.diff, marks.ranges, on)
  else void feedback.mark(view.id, step.id, review.diff, on)
  say(on ? `Marked as reviewed: ${step.label}` : `No longer marked as reviewed: ${step.label}`)
}

/** The ranges of the selected step. */
export function rangesOf(at: Follower | null): readonly StepRange[] {
  const { review, view, step, feedback } = at ?? {}
  const marks = review && view && step && stepMarks(feedback!.data, review, view.id, step.id)
  return marks ? marks.ranges : []
}
/** Marks `ranges` as reviewed, or takes the marks back when all of them have one. `name` says which. */
export function toggleRanges(at: Follower, ranges: readonly StepRange[], name: string): void {
  if (!at.review || !ranges.length) return
  const on = doneOf(ranges) < ranges.length
  void at.feedback.markRanges(at.review.diff, ranges, on)
  say(`${on ? 'Marked as reviewed' : 'No longer marked as reviewed'}: ${name}`)
}
/** Marks one range, or takes its mark back, and tells how far the step is. */
export function toggleRange(at: Follower, range: StepRange | undefined): void {
  if (!range) return
  toggleRanges(at, [range], rangeName(range))
  const all = rangesOf(at)
  if (all.length)
    say(`${$('said').textContent}. ${countText([doneOf(all), all.length])} of the step`)
}

/** The keys that walk the flows, on both pages: arrows, j and k for the steps, 1 to 9 for the flows.
 * True when the key was one of them. */
export function walkKey(e: KeyboardEvent, at: Follower): boolean {
  if (inField(e.target)) return false
  if (e.key === 'ArrowRight' || e.key === 'j') at.moveStep(1)
  else if (e.key === 'ArrowLeft' || e.key === 'k') at.moveStep(-1)
  else {
    const v = /^[1-9]$/.test(e.key) ? at.views[Number(e.key) - 1] : undefined
    if (!v || v.leftOut) return false
    at.selectFlow(v.id)
  }
  return true
}

/** The menu that picks a flow, on both pages. */
export function flowMenu(at: Follower | null): MenuSpec | null {
  const views = at?.views ?? []
  if (!at || !views.length) return null
  return {
    label: 'Flows of this review',
    current: at.where.flow,
    pick: (id) => at.selectFlow(id),
    groups: [
      {
        items: views.map((v, i) => ({
          value: v.id,
          label: v.leftOut ? v.name : `${i + 1}. ${v.name}`,
          detail: count(v.steps.length, v.leftOut ? 'file' : 'step'),
        })),
      },
    ],
  }
}

/** Asks the worker what is new while the page is in view, and hears what the other page chose.
 * `now` answers the workspace on screen. The tab says it is in view when the worker asks. */
export function follow(on: 'tab' | 'sidebar', now: () => Follower | null): void {
  let was = hidden()
  const poll = () => {
    const is = hidden()
    if (!is || !was) void now()?.poll(is)
    was = is
  }
  setInterval(poll, POLL_MS)
  document.addEventListener('visibilitychange', poll)
  addEventListener('resize', () => {
    if (was !== hidden()) poll()
  })
  orca.plugin.on('review.shown', (post) => now()?.heard(post as unknown as ShownPost))
  orca.plugin.on('review.feedback', (post) => now()?.noted(post as unknown as FeedbackPost))
  if (on === 'tab')
    orca.plugin.on('review.who', (post) => {
      const { root, ask: n } = post as unknown as WhoPost
      if (root === now()?.root && !hidden()) void ask('review.seen', { ask: n }).catch(() => {})
    })
}
