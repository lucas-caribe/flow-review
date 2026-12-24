// The divider between the picture of a flow and the details of its step: dragging it, its keys, and the
// height it gives the details. What that height can be is worked out in frontends/orca/ui/split.ts.
import { held, keyed, valueOf, type Room } from './split'

/** How far the pointer goes before a press is a drag. */
const DRAG = 3

const leastOf = (el: Element) => parseFloat(getComputedStyle(el).minHeight) || 0

/** `box` holds the `pictures`, of which one shows, then `bar`, the divider, and `details`. `moved` runs
 * once the reader let go of it. */
export function createDivider(
  box: HTMLElement,
  bar: HTMLElement,
  pictures: readonly HTMLElement[],
  details: HTMLElement,
  moved: () => void,
) {
  /** The height the reader gave the details, whatever the window leaves of it now. */
  let height: number | null = null

  /** Null while there is nothing to divide. */
  function room(): Room | null {
    const picture = pictures.find((el) => el.offsetHeight)
    const text = details.querySelector('.step-body')
    const foot = details.querySelector<HTMLElement>('.step-bar')
    if (!picture || !text || !foot) return null
    const past = box.scrollHeight - box.clientHeight
    return {
      both: picture.offsetHeight + details.offsetHeight - past,
      picture: leastOf(picture),
      details: leastOf(text) + foot.offsetHeight,
    }
  }

  /** Puts the divider where the reader left it, or as near as the window allows. */
  function settle(): void {
    const r = room()
    if (!r) return
    box.style.setProperty('--least', `${r.details}px`)
    box.classList.toggle('is-split', height !== null)
    details.style.height = height === null ? '' : `${held(r, height)}px`
    bar.setAttribute('aria-valuenow', String(valueOf(r, details.offsetHeight)))
  }
  function put(next: number | null): void {
    height = next
    settle()
  }

  let press: { id: number; from: number; height: number; moving: boolean } | null = null
  bar.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    press = { id: e.pointerId, from: e.clientY, height: details.offsetHeight, moving: false }
    bar.setPointerCapture(e.pointerId)
  })
  bar.addEventListener('pointermove', (e) => {
    const r = press?.id === e.pointerId && room()
    if (!press || !r) return
    const by = e.clientY - press.from
    if (!press.moving && Math.abs(by) < DRAG) return
    press.moving = true
    bar.classList.add('is-dragging')
    put(Math.round(held(r, press.height - by)))
  })
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    bar.addEventListener(end, () => {
      const dragged = press?.moving
      press = null
      bar.classList.remove('is-dragging')
      if (dragged) moved()
    })
  // The focus stays where it is, so the arrow keys go on from step to step after a drag.
  bar.addEventListener('mousedown', (e) => e.preventDefault())
  bar.addEventListener('dblclick', () => {
    put(null)
    moved()
  })

  /** A key moved it. It is told once, as the key is let go: a held key moves it many times a second. */
  let typed = false
  bar.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const r = room()
    const next = r ? keyed(r, details.offsetHeight, e.key) : undefined
    if (next === undefined) return
    e.preventDefault()
    put(next)
    typed = true
  })
  for (const event of ['keyup', 'blur'])
    bar.addEventListener(event, () => {
      if (typed) moved()
      typed = false
    })

  const watch = new ResizeObserver(settle)
  for (const el of [box, ...pictures, details]) watch.observe(el)

  return {
    settle,
    get height(): number | null {
      return height
    },
    /** Starts a workspace with the height it had there. */
    keep: put,
  }
}
