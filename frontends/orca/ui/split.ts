// How the picture of a flow and the details of its step share the height they have. Pure arithmetic, so
// the tests run it in Node; frontends/orca/ui/divider.ts puts it on the page.

/** `both` is the height the two share. The others are the least each of them keeps. */
export type Room = { both: number; picture: number; details: number }

/** How far an arrow key moves the divider. */
const STEP = 16

const most = (r: Room) => Math.max(r.details, r.both - r.picture)

/** The height of the details that is closest to `height` and leaves both parts their least. */
export const held = (r: Room, height: number): number =>
  Math.min(Math.max(height, r.details), most(r))

/** Where the divider is, from 0 with the picture at its least to 100 with the details at theirs. */
export function valueOf(r: Room, height: number): number {
  const way = most(r) - r.details
  return way > 0 ? Math.round(((most(r) - held(r, height)) / way) * 100) : 0
}

/** What a key makes of the details' height: null puts back the split without a drag, and undefined is a
 * key that is not for the divider. */
export function keyed(r: Room, height: number, key: string): number | null | undefined {
  switch (key) {
    case 'ArrowUp':
      return held(r, held(r, height) + STEP)
    case 'ArrowDown':
      return held(r, held(r, height) - STEP)
    case 'Home':
      return most(r)
    case 'End':
      return r.details
    case 'Enter':
      return null
    default:
      return undefined
  }
}
