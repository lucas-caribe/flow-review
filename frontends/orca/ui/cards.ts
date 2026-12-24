// Lists of boxes that hold what the reviewer reads and types. A box stays the same element for as long
// as its key is listed and is drawn again only when its markup changes, so a redraw leaves a text
// field, its caret and its focus as they are.

export type Card = {
  key: string
  html: string
  /** Puts in the box what changes often: a field's text, its state. Runs after every redraw. */
  patch?: (el: HTMLElement) => void
}

const drawn = new WeakMap<Element, string>()

/** Sets the markup of `el` when it differs from the last one set here. */
export function setHtml(el: Element, html: string): void {
  if (drawn.get(el) === html) return
  drawn.set(el, html)
  el.innerHTML = html
}

/** The control of a box that has the focus, by what names it. */
const controlOf = (el: Element): string | null => {
  const at = document.activeElement
  if (!at || !el.contains(at)) return null
  for (const name of ['data-act', 'data-draft', 'data-note'])
    if (at.hasAttribute(name)) return `[${name}="${CSS.escape(at.getAttribute(name)!)}"]`
  return null
}

/** Makes the children of `box` the boxes of `cards`, in their order. */
export function reconcile(box: Element, cards: readonly Card[], tag = 'div'): HTMLElement[] {
  const have = new Map(
    [...box.children].map((el) => [(el as HTMLElement).dataset.card!, el as HTMLElement]),
  )
  const wanted = new Set(cards.map((c) => c.key))
  for (const [key, el] of have) if (!wanted.has(key)) el.remove()
  return cards.map((card, i) => {
    let el = have.get(card.key)
    if (!el) {
      el = document.createElement(tag)
      el.dataset.card = card.key
    }
    const control = controlOf(el)
    setHtml(el, card.html)
    if (box.children[i] !== el) {
      // Moving an element takes its focus away: the one that holds it stays, the others move.
      if (el.contains(document.activeElement))
        while (box.children[i] !== el) box.append(box.children[i])
      else box.insertBefore(el, box.children[i] ?? null)
    }
    card.patch?.(el)
    if (control && !el.contains(document.activeElement))
      el.querySelector<HTMLElement>(control)?.focus({ preventScroll: true })
    return el
  })
}

/** Sets a field's text when it differs: setting it moves the caret. */
export function setValue(
  field: HTMLTextAreaElement | HTMLInputElement | null,
  value: string,
): void {
  if (field && field.value !== value) field.value = value
}
