// The preview's layout checks. `collect` and `collectIcons` run inside a page and gather plain measurements;
// `layoutProblems` and `iconProblems` turn them into one text line per problem. Neither side depends on the other's
// internals, so the rules are tested on hand-made data (tests/layout.test.ts).

/** Elements that scroll sideways on purpose; neither they nor what they hold are checked for
 * sideways overflow. Their insets are not checked against a vertical scrollbar either: Chromium stops
 * a sideways scroll short of an empty reserved gutter (`scrollbar-gutter: stable`), so an element
 * that scrolls both ways cannot take its scrollbar out of its padding. */
export const SIDEWAYS_SCROLLERS: readonly { selector: string; why: string }[] = [
  { selector: '.tabs', why: 'a tab strip scrolls sideways, with its scrollbar hidden' },
  { selector: '.code', why: 'code keeps its lines whole, and scrolls sideways to show them' },
  {
    selector: '.chart',
    why: 'a chart is dragged and zoomed, and clipped at the panel\u2019s edges',
  },
]

/** Boxes that scroll down and hold parts that reach both edges, with insets of their own. */
export const FULL_WIDTH: readonly { selector: string; why: string }[] = [
  {
    selector: '.flows',
    why: 'in a very short window the whole tab scrolls, and its lines and cards reach from edge to edge',
  },
]

/** One element's box and the computed styles the rules read. */
export type Box = {
  /** A short selector: the tag, then the id or the classes. */
  name: string
  left: number
  right: number
  width: number
  height: number
  visibility: string
  overflowX: string
  overflowY: string
  scrollWidth: number
  clientWidth: number
  offsetWidth: number
  borderLeft: number
  borderRight: number
  paddingLeft: number
  paddingRight: number
  /** It matches one of SIDEWAYS_SCROLLERS. */
  scroller: boolean
  /** It is inside one of SIDEWAYS_SCROLLERS. */
  inScroller: boolean
  /** It matches one of FULL_WIDTH. */
  fullWidth: boolean
}

export type Measurements = {
  viewportWidth: number
  page: { scrollWidth: number; clientWidth: number }
  boxes: Box[]
}

/** Measures what the rules need. Runs in the page: it must not use anything outside its body. */
export function collect(by: {
  sideways: readonly string[]
  full: readonly string[]
}): Measurements {
  const num = (s: string) => Number.parseFloat(s) || 0
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  const any = by.sideways.join(',')
  const root = document.scrollingElement ?? document.documentElement
  const boxes: Box[] = []
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    const r = el.getBoundingClientRect()
    boxes.push({
      name: nameOf(el),
      left: r.left,
      right: r.right,
      width: r.width,
      height: r.height,
      visibility: cs.visibility,
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      offsetWidth: (el as HTMLElement).offsetWidth ?? 0,
      borderLeft: num(cs.borderLeftWidth),
      borderRight: num(cs.borderRightWidth),
      paddingLeft: num(cs.paddingLeft),
      paddingRight: num(cs.paddingRight),
      scroller: el.matches(any),
      inScroller: el.parentElement?.closest(any) != null,
      fullWidth: el.matches(by.full.join(',')),
    })
  }
  return {
    viewportWidth: document.documentElement.clientWidth,
    page: { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth },
    boxes,
  }
}

/** Sub-pixel rounding leaves up to this much. */
const SLACK = 1

const px = (n: number) => `${Math.round(n * 10) / 10}px`
const px2 = (n: number) => `${Math.round(n * 100) / 100}px`
const scrolls = (v: string) => v === 'auto' || v === 'scroll'

/** The problems the measurements show, one line each. */
export function layoutProblems(m: Measurements): string[] {
  const out: string[] = []
  const wide = m.page.scrollWidth - m.page.clientWidth
  if (wide > SLACK) out.push(`page: scrolls sideways, ${px(wide)} wider than the window`)
  for (const b of m.boxes) {
    if (
      scrolls(b.overflowX) &&
      b.scrollWidth - b.clientWidth > SLACK &&
      !b.scroller &&
      !b.inScroller
    ) {
      out.push(
        `${b.name}: scrolls sideways, content ${px(b.scrollWidth - b.clientWidth)} wider than its box`,
      )
    }
    const rendered = b.width > 0 && b.height > 0 && b.visibility !== 'hidden'
    if (rendered && !b.scroller && !b.inScroller) {
      if (b.left < -SLACK) out.push(`${b.name}: reaches ${px(-b.left)} past the left edge`)
      if (b.right > m.viewportWidth + SLACK) {
        out.push(`${b.name}: reaches ${px(b.right - m.viewportWidth)} past the right edge`)
      }
    }
    if (scrolls(b.overflowY) && !b.scroller && !b.fullWidth) {
      const gutter = b.offsetWidth - b.clientWidth - b.borderLeft - b.borderRight
      const right = b.paddingRight + gutter
      if (gutter > 0 && Math.abs(b.paddingLeft - right) > SLACK) {
        out.push(
          `${b.name}: content ${px(b.paddingLeft)} from the left edge, ${px(right)} from the right`,
        )
      }
    }
  }
  return out
}

/** What counts as an icon: the line icons, the spinner, a check, a switch and a line of the
 * diagram's key. One inside another counts once, as the outer one. */
export const ICONS = 'svg.i, .spinner, .tick, .toggle-track, .switch, .class-key > svg'

/** Icons that are not centered on the capitals of the text beside them, on purpose. One with a
 * condition is excused only while it holds: `wraps` for a text of several lines, `alone` for an
 * icon whose button shows no text. */
export const OFF_CENTER: readonly { selector: string; when?: 'wraps' | 'alone'; why: string }[] = [
  {
    selector: '.target > svg.i:last-child, .target > .target-surface > svg.i',
    when: 'wraps',
    why: 'what ends a field of two lines, its chevron and the chat or terminal it opens in, belongs to the whole field and is centered in it',
  },
  {
    selector: '.left-out > svg.i:last-child',
    when: 'wraps',
    why: 'the chevron at the end of the line in no flow says the whole button opens it, and is centered in it',
  },
  {
    selector: '.node-kind > svg.i',
    when: 'wraps',
    why: 'a box of the chart centers its number, its label and the sign of its kind in its height, as parts of one box',
  },
  {
    selector:
      '.has-review > .head > .back > svg.i, .has-review > .head > .head-actions > .icon-btn svg.i',
    why: 'the header of a review has the id under the title, and its buttons are centered on both lines, as buttons of the header: an icon alone in one stays in the middle of it',
  },
  {
    selector: '.has-review > .head #open-tab svg.i, .has-review > .head #open-tab .spinner',
    when: 'alone',
    why: 'the same, for the button that opens the tab once its name gives way to the title',
  },
]

/** One icon beside a text, or alone in a control. */
export type IconBeside = {
  /** A short selector: the element that holds the icon, then the icon. */
  name: string
  /** The start of the text it is measured against, empty for an icon with no text beside it. */
  text: string
  /** Pixels down to the middle of the icon's box, its 16px grid around which the shapes are drawn:
   * from the middle of the capitals of the text's first line, or for an icon with no text beside it
   * from the middle of its control's box. */
  offset: number
  /** The text beside it has several lines. */
  wraps: boolean
  /** Its button shows no text. */
  alone: boolean
  /** The selectors of OFF_CENTER it matches. */
  matches: string[]
}

/** Measures each icon that has a text beside it. The row of an icon is the closest element that
 * holds it and a visible text, at most three above the icon's parent. The text beside it is the one
 * there closest to it sideways, of those that share at least half the height of the icon or of
 * their first line with it. An icon with no text beside it, or drawn inside another icon, is
 * measured in the closest button, other control or badge that holds it; one that is a control itself
 * or is in none is left out. Runs in the page: it must not use anything outside its body. */
export function collectIcons(by: { icons: string; exceptions: readonly string[] }): IconBeside[] {
  const num = (s: string) => Number.parseFloat(s) || 0
  const nameOf = (el: Element) => {
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  const context = document.createElement('canvas').getContext('2d')!
  const known = new Map<string, { ascent: number; content: number; cap: number }>()
  // Where a font puts its baseline in the box of a line of text, and how high its capitals are,
  // as this browser lays it out and draws it.
  const fontOf = (cs: CSSStyleDeclaration) => {
    const key = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    let font = known.get(key)
    if (font) return font
    const line = document.createElement('div')
    line.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;line-height:normal'
    line.style.font = key
    const mark = document.createElement('span')
    mark.style.cssText = 'display:inline-block;width:1px;height:0;vertical-align:baseline'
    line.append('H', mark)
    document.body.append(line)
    const range = document.createRange()
    range.selectNodeContents(line.firstChild!)
    const box = range.getBoundingClientRect()
    context.font = `${cs.fontStyle} ${cs.fontWeight} 1000px ${cs.fontFamily}`
    font = {
      ascent: mark.getBoundingClientRect().top - box.top,
      content: box.height,
      cap: (context.measureText('H').actualBoundingBoxAscent / 1000) * num(cs.fontSize),
    }
    line.remove()
    known.set(key, font)
    return font
  }
  const seen = (el: Element) => {
    const cs = getComputedStyle(el)
    if (cs.visibility !== 'visible') return false
    for (let at: Element | null = el; at; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.opacity === '0') return false
      // Text for screen readers only, in a box of a pixel.
      if (style.overflow === 'hidden' && at.getBoundingClientRect().width <= 1) return false
    }
    return true
  }
  type Run = {
    holder: Element
    left: number
    right: number
    top: number
    bottom: number
    /** The height of its first line. */
    line: number
    mid: number
    wraps: boolean
    text: string
  }
  // Two texts are parts of one block when what holds both is no higher than this.
  const BLOCK = 96
  const oneBlock = (a: Element, b: Element) => {
    let at: Element | null = a
    while (at && !at.contains(b)) at = at.parentElement
    return at !== null && at.getBoundingClientRect().height <= BLOCK
  }
  // The texts in an element, each with the middle of the capitals of its first line.
  const runsIn = (within: Element, icon: Element): Run[] => {
    const runs: Run[] = []
    const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const holder = node.parentElement!
      const text = node.textContent!.trim()
      if (!text || icon.contains(node) || holder.closest('svg, select, textarea') || !seen(holder))
        continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
      const first = lines[0]
      if (!first) continue
      const font = fontOf(getComputedStyle(holder))
      const scale = first.height / font.content
      // A text that its box cuts off ends where the box does.
      const cut = getComputedStyle(holder).overflowX === 'visible' ? undefined : holder
      const edge = cut?.getBoundingClientRect().right ?? Infinity
      runs.push({
        holder,
        left: Math.min(...lines.map((r) => r.left)),
        right: Math.min(edge, Math.max(...lines.map((r) => r.right))),
        top: first.top,
        bottom: Math.max(...lines.map((r) => r.bottom)),
        line: first.height,
        mid: first.top + (font.ascent - font.cap / 2) * scale,
        wraps: lines.some((r) => r.top > first.top + first.height / 2),
        text,
      })
    }
    for (const field of within.querySelectorAll('input, textarea')) {
      const input = field as HTMLInputElement
      const text = input.value || input.placeholder
      if (!text || input.type === 'checkbox' || !seen(input)) continue
      const cs = getComputedStyle(input)
      const r = input.getBoundingClientRect()
      const font = fontOf(cs)
      const top = r.top + num(cs.borderTopWidth) + num(cs.paddingTop)
      const height = input.clientHeight - num(cs.paddingTop) - num(cs.paddingBottom) || font.content
      // A one-line field centers its line in its height; a textarea starts with it at the top.
      // The half of a line's leading above the text is rounded down, as in other text.
      const line = num(cs.lineHeight) || font.content
      const above =
        (input.localName === 'input' ? (height - line) / 2 : 0) +
        Math.floor((line - font.content) / 2)
      runs.push({
        holder: input,
        left: r.left + num(cs.borderLeftWidth) + num(cs.paddingLeft),
        right: r.right,
        top,
        bottom: top + height,
        line: font.content,
        mid: top + above + font.ascent - font.cap / 2,
        wraps: false,
        text,
      })
    }
    return runs
  }
  const CONTROLS =
    'button, a[href], summary, label, [role="button"], [role="option"], [role="tab"], .node-done, .flow-num, .node-num'
  const out: IconBeside[] = []
  for (const icon of document.body.querySelectorAll(by.icons)) {
    const box = icon.getBoundingClientRect()
    if (!box.width || !box.height || !seen(icon)) continue
    const name = `${nameOf(icon.parentElement!)} > ${nameOf(icon)}`
    const matches = by.exceptions.filter((s) => icon.matches(s))
    // One drawn inside another icon goes by that one's box, not by a text.
    const nested = icon.parentElement!.closest(by.icons) !== null
    let child: Element = icon
    let beside = false
    for (let up = 0; !nested && up < 4; up++) {
      // What lies over its parent is beside nothing outside of it.
      const position = getComputedStyle(child).position
      const within = child.parentElement
      if (!within || within === document.body || position === 'fixed') break
      if (up > 0 && (position === 'absolute' || child.matches('.float'))) break
      child = within
      const runs = runsIn(within, icon)
      let best: { run: Run; gap: number } | undefined
      for (const run of runs) {
        const gap = Math.max(run.left - box.right, box.left - run.right)
        const overlap = Math.min(box.bottom, run.bottom) - Math.max(box.top, run.top)
        const half = Math.min(box.height, run.line) / 2
        if (gap < -1 || overlap < half) continue
        if (!best || gap < best.gap) best = { run, gap }
      }
      // A text stacked right over the found one belongs to the same block, whose first line counts.
      for (let over = best?.run; best && over;) {
        const { top, left, right } = best.run
        over = runs.find(
          (r) =>
            r.top < top &&
            Math.abs(top - r.bottom) <= 4 &&
            r.left < right &&
            r.right > left &&
            oneBlock(r.holder, best.run.holder),
        )
        if (over) best.run = { ...over, wraps: true }
      }
      if (best) {
        const { top, bottom, left, right, holder } = best.run
        const under = runs.some(
          (r) =>
            r.top > top &&
            Math.abs(r.top - bottom) <= 4 &&
            r.left < right &&
            r.right > left &&
            oneBlock(r.holder, holder),
        )
        beside = true
        out.push({
          name,
          text: best.run.text.slice(0, 30),
          offset: box.top + box.height / 2 - best.run.mid,
          wraps: best.run.wraps || under,
          alone: !runsIn(icon.closest('button') ?? icon, icon).length,
          matches,
        })
      }
      // The row of the icon is the first element that holds a text: nothing further out is beside it.
      if (runs.length) break
    }
    const control = beside || icon.matches(CONTROLS) ? null : icon.parentElement!.closest(CONTROLS)
    if (control) {
      const around = control.getBoundingClientRect()
      out.push({
        name,
        text: '',
        offset: box.top + box.height / 2 - (around.top + around.height / 2),
        wraps: false,
        alone: true,
        matches,
      })
    }
  }
  return out
}

/** How far the middle of an icon may be from where it belongs. */
const OFF_BY = 0.5

/** The icons that are off the middle of their text or of their control, one line each. */
export function iconProblems(icons: IconBeside[]): string[] {
  const meant = (i: IconBeside) =>
    OFF_CENTER.some((e) => (!e.when || i[e.when]) && i.matches.includes(e.selector))
  return icons
    .filter((i) => Math.abs(i.offset) > OFF_BY && !meant(i))
    .map(
      (i) =>
        `${i.name}: ${px2(Math.abs(i.offset))} ${i.offset > 0 ? 'below' : 'above'} the middle of ${i.text ? `the capitals of \u201c${i.text}\u201d` : 'its control'}`,
    )
}
