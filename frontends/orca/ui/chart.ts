// The chart in its box: dragging, the wheel, and the buttons that zoom and fit it. Where it goes is
// worked out in frontends/orca/ui/zoom.ts. The markup is frontends/orca/ui/panes.ts's `chartHtml`.
import type { Point } from './layout'
import {
  bringMost,
  carry,
  EDGE,
  fit,
  home,
  moveBy,
  scrollBy,
  stop,
  zoomTo,
  type Frame,
  type Place,
  type Rect,
} from './zoom'

/** How far the pointer goes before a press is a drag. */
const DRAG = 4
/** A line of a wheel that counts in lines. */
const LINE = 16
/** The most one turn of the wheel zooms: a mouse's wheel sends far more for one than a pinch does. */
const TURN = 0.2

export type ChartBox = ReturnType<typeof createChartBox>

/** `box` holds the chart and `tools` the buttons over it, both in `frame`. */
export function createChartBox(frame: HTMLElement, box: HTMLElement, tools: HTMLElement) {
  let place: Place | null = null
  /** What `place` was worked out for. */
  let last: Frame | null = null
  /** The flow that is drawn. */
  let drawn = ''
  /** It was fitted by its button, and is fitted again when its box changes size. */
  let fitted = false

  const inner = () => box.querySelector<HTMLElement>('.chart-in')
  /** Null while the box or the chart has no size. */
  function measure(): Frame | null {
    const el = inner()
    if (!el || !box.clientWidth || !box.clientHeight) return null
    return {
      box: { width: box.clientWidth, height: box.clientHeight },
      chart: { width: el.offsetWidth, height: el.offsetHeight },
      corner: {
        width: box.clientWidth - tools.offsetLeft,
        height: box.clientHeight - tools.offsetTop,
      },
    }
  }

  /** Where an element of the chart is in it, at scale 1. */
  function cornerOf(el: HTMLElement): Point {
    const at = { x: 0, y: 0 }
    for (
      let e: Element | null = el;
      e instanceof HTMLElement && e !== inner();
      e = e.offsetParent
    ) {
      at.x += e.offsetLeft
      at.y += e.offsetTop
    }
    return at
  }

  const rectOf = (el: HTMLElement): Rect => ({
    ...cornerOf(el),
    width: el.offsetWidth,
    height: el.offsetHeight,
  })

  function show(next: Place, glide = false, fits = false): void {
    const el = inner()
    if (!el || !last) return
    place = next
    fitted = fits
    const dots = devicePixelRatio || 1
    // Whole pixels keep the text and the lines sharp.
    const whole = (n: number) => Math.round(n * dots) / dots
    const to = `translate(${whole(next.x)}px, ${whole(next.y)}px) scale(${next.scale})`
    // On its way there already, it goes on.
    if (el.style.transform !== to) {
      el.classList.toggle('is-gliding', glide)
      el.style.transform = to
    }
    for (const way of [1, -1] as const)
      tools
        .querySelector(`[data-zoom="${way > 0 ? 'in' : 'out'}"]`)!
        .setAttribute('aria-disabled', String(stop(last, next.scale, way) === null))
  }

  /** Puts the chart in its box: where it was, or at the start when it is another flow's. */
  function settle(): void {
    const now = measure()
    if (!now) return
    const next = !place || !last ? home(now) : fitted ? fit(now) : carry(last, now, place)
    last = now
    show(next, false, fitted)
  }

  /** The press that may become a drag. */
  let press: { id: number; from: Point; at: Point; moving: boolean } | null = null
  /** The last press was a drag: the click it ends with picks nothing. */
  let dragged = false
  const point = (e: MouseEvent): Point => ({ x: e.clientX, y: e.clientY })

  box.addEventListener('pointerdown', (e) => {
    dragged = false
    if (!e.isPrimary || e.button !== 0) return
    press = { id: e.pointerId, from: point(e), at: point(e), moving: false }
  })
  // On the window: the first move of a fast drag can already be outside the box.
  addEventListener('pointermove', (e) => {
    if (press?.id !== e.pointerId || !place || !last) return
    if (!e.buttons) return void (press = null)
    const to = point(e)
    if (!press.moving) {
      if (Math.hypot(to.x - press.from.x, to.y - press.from.y) < DRAG) return
      press.moving = dragged = true
      box.setPointerCapture(e.pointerId)
      box.classList.add('is-dragging')
    }
    show(moveBy(last, place, to.x - press.at.x, to.y - press.at.y))
    press.at = to
  })
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    addEventListener(end, () => {
      press = null
      box.classList.remove('is-dragging')
    })
  box.addEventListener(
    'click',
    (e) => {
      // A click from the keyboard has no count.
      if (dragged && e.detail) e.stopImmediatePropagation()
      dragged = false
    },
    true,
  )

  frame.addEventListener(
    'wheel',
    (e) => {
      if (!place || !last) return
      e.preventDefault()
      const unit = [1, LINE, last.box.height][e.deltaMode]
      const dy = e.deltaY * unit
      const dx = e.deltaX * unit
      if (!e.ctrlKey) {
        const sideways = e.shiftKey && !dx
        return show(scrollBy(last, place, sideways ? -dy : -dx, sideways ? 0 : -dy))
      }
      const by = Math.exp(Math.min(Math.max(-dy / 100, -TURN), TURN))
      const r = box.getBoundingClientRect()
      const at = { x: e.clientX - r.left, y: e.clientY - r.top }
      show(zoomTo(last, place, place.scale * by, at))
    },
    { passive: false },
  )

  tools.addEventListener('click', (e) => {
    const does = (e.target as Element).closest<HTMLElement>('[data-zoom]')?.dataset.zoom
    if (!does || !place || !last) return
    if (does === 'fit') return show(fit(last), true, true)
    const next = stop(last, place.scale, does === 'in' ? 1 : -1)
    if (next === null) return
    show(zoomTo(last, place, next, { x: last.box.width / 2, y: last.box.height / 2 }), true)
  })

  return {
    /** The width a chart is laid out for. */
    room: () => box.clientWidth - 2 * EDGE.x,
    /** Draws the chart. `flow` names what it is of: the same one keeps its zoom and its position. */
    draw(flow: string, html: string): void {
      if (flow !== drawn) {
        place = null
        press = null
        fitted = false
      }
      drawn = flow
      box.innerHTML = html
      settle()
    },
    settle,
    /** Brings what `selector` finds, the selected step unless told otherwise, into view, clear of the
     * buttons. When that is too much, the first one comes, or what `part` finds in it. False while
     * nothing is in view. */
    reveal(glide = true, selector = '.node[aria-pressed="true"]', part = ''): boolean {
      settle()
      const found = [...box.querySelectorAll<HTMLElement>(selector)]
      if (!found.length || !place || !last) return false
      const inner = part && found[0].querySelector<HTMLElement>(part)
      const next = bringMost(last, place, found.map(rectOf), inner ? rectOf(inner) : undefined)
      if (next.x !== place.x || next.y !== place.y) show(next, glide)
      return true
    },
  }
}
