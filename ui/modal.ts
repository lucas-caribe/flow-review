// What a modal box over a page does with the keyboard and the pointer, as plain functions the tests
// drive in Node.

/** What a key does while a modal is open and the focus is on `inside` or outside it: `tab` is kept
 * within the modal, `pass` goes on to the page's own handlers, `ignore` is a page shortcut and does
 * nothing. Esc and the chords (Ctrl+F) always pass. */
export function modalKey(key: string, chord: boolean, inside: boolean): 'tab' | 'pass' | 'ignore' {
  if (key === 'Tab') return 'tab'
  if (key === 'Escape' || chord) return 'pass'
  if (key === '/') return 'ignore'
  return inside ? 'pass' : 'ignore'
}

/** Where Tab goes among the modal's `count` focusable controls, from the one at `index` (-1 when
 * focus is not on one): the index to focus, or null to let the browser step as usual. With no
 * controls it answers -1, the modal itself. */
export function trapTab(count: number, index: number, backwards: boolean): number | null {
  if (count === 0) return -1
  if (index < 0) return backwards ? count - 1 : 0
  if (!backwards && index === count - 1) return 0
  if (backwards && index === 0) return count - 1
  return null
}

/** Whether a click closes the modal: its target is the backdrop element (a click's target is the
 * nearest common ancestor of the press and the release, so both landed there), and no write is in
 * flight, so its result is not lost. */
export function backdropCloses(onBackdrop: boolean, busy: boolean): boolean {
  return onBackdrop && !busy
}

/** What a key does to the modal's scrolling body when focus is on the modal itself, which does not
 * scroll: PageUp and PageDown move by `height` (less a line of overlap), Home and End go to the ends
 * (`start`, `end`), the arrows step a line. Any other key is null. */
export function pagingKey(key: string, height: number): number | 'start' | 'end' | null {
  const page = Math.max(height - 40, 40)
  switch (key) {
    case 'PageDown':
      return page
    case 'PageUp':
      return -page
    case 'Home':
      return 'start'
    case 'End':
      return 'end'
    case 'ArrowDown':
      return 40
    case 'ArrowUp':
      return -40
    default:
      return null
  }
}
