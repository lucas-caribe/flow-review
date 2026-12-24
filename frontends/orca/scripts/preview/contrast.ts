// The preview's contrast check. Text contrast (WCAG 1.4.3) comes from axe-core's `color-contrast`
// rule, run in the page by `runAxe`; non-text contrast (WCAG 1.4.11: icons, switches, pressed
// toggles (a segmented control's picked option), focus rings) and placeholders, which axe does not
// check, are measured by `collectMarks`. Both run inside a page and return plain data; `contrastProblems` and
// `markProblems` turn it into one text line per problem, so the rules are tested on hand-made data
// (contrast.test.ts).

/** Text that axe cannot measure (it reports it as "needs review") and whose contrast was checked by
 * hand. An element that matches a selector, or sits inside one, is left out of the review lines. */
export const CONTRAST_BY_DESIGN: readonly { selector: string; why: string }[] = [
  {
    selector: '.sep',
    why: 'a middle dot between two key hints, which axe cannot place; it takes --fg-2 like the hint text around it, which axe measures',
  },
  {
    selector: '.menu-pop .menu-note',
    why: 'the open menu\u2019s last line can sit over a text field, whose box axe counts as another element behind it; its text is --fg-2 on the menu\u2019s --menu fill, which passes AA when the field is not behind it',
  },
  {
    selector: '.undo',
    why: 'the notice of an archived review stays over the rows that scroll under it, which axe counts as behind it; the list that is not scrolled measures it',
  },
  {
    selector: '.chart-in .node-label',
    why: 'the box around a line that goes around steps reaches over them, which axe counts as another element behind their labels; a label has its step\u2019s fill under it, which axe measures where no such line runs',
  },
  {
    selector: '.chart-in .class-node, .class-apart',
    why: 'the box around a line that goes around classes can end within a text, and a large diagram fitted to the panel is so small that boxes and texts round into each other; the same texts on the same fills are measured where neither happens',
  },
  {
    selector: '.class-unlit',
    why: 'the boxes it lies over count as behind it for axe; its text is --fg on its own --float fill, which axe measures in the hint of the chart',
  },
  {
    selector: '.flow-more',
    why: 'its fill fades out above its text, which axe reads as a gradient; the text is --fg-2 where the fill is solid --bg, a pair axe measures elsewhere',
  },
  {
    selector: '.show-files .diff',
    why: 'in a narrow window the file list opens over the code; the same code is measured with the list closed',
  },
]

/** Elements drawn over other text on purpose. Text they cover is hidden, so axe's review of it is
 * left out; the same text is measured in the states where it is in view. */
export const COVERS: readonly { selector: string; why: string }[] = [
  {
    selector: '.menu-pop',
    why: 'a menu drawn open covers what lies under it, which the closed-menu states measure',
  },
  {
    selector: '#undo',
    why: 'the notice of an archived review covers the rows that scroll under it; the list that is not scrolled measures them',
  },
  {
    selector: '.chart-hint',
    why: 'the hint lies over the corner of the chart, whose parts under it other states measure in view',
  },
  {
    selector: '.class-unlit',
    why: 'the notice lies over the corner of the diagram, whose parts under it other states measure in view',
  },
  {
    selector: '.zoom',
    why: 'the buttons float over the chart, whose parts under them other states measure in view',
  },
  {
    selector: '.flow-more',
    why: 'the end of the flow list fades under the button there; the same rows are measured above it and in the states whose list fits',
  },
]

/** Boxes that clip what they hold. axe counts the parts past their edges as drawn over what is there,
 * so whatever crosses an edge is hidden while axe runs. */
export const CLIPPED: readonly { selector: string; parts: string }[] = [
  {
    selector: '.chart',
    parts: '.chart-in, .node, .edge-label, .edges, .class-node, .class-node *, .class-apart',
  },
  {
    selector: '.step-body',
    parts: '.step-title, p, .step-kind, .tag, .ref, .muted, .ranges-head, .ranges-head span',
  },
]

/** Marks whose non-text contrast is not checked, each for its reason. An element is left out when it
 * matches a selector itself. */
export const MARKS_BY_DESIGN: readonly { selector: string; why: string }[] = []

/** Drawn marks that carry meaning: what paints each, and whether it lies on its own fill (a stripe on
 * a row) or on what is behind it. A `shadow` is the color of its box shadow. */
export const GRAPHICS: readonly {
  selector: string
  paint: 'stroke' | 'background' | 'shadow'
  on: 'own' | 'behind'
}[] = [
  { selector: '.shape, .shape-line, .edge', paint: 'stroke', on: 'behind' },
  { selector: '.class-node', paint: 'shadow', on: 'behind' },
  {
    selector: '.flow-dot, .flow-num, .node-num, .ruler i, .bar-done i',
    paint: 'background',
    on: 'behind',
  },
  { selector: '.row.held .gut', paint: 'shadow', on: 'own' },
  {
    selector: '.agent-state:not([data-state="closed"], [data-state="unknown"]) .agent-dot',
    paint: 'background',
    on: 'behind',
  },
  { selector: '[data-state="closed"] .agent-dot', paint: 'shadow', on: 'behind' },
  { selector: '[data-state="unknown"] .agent-dot', paint: 'shadow', on: 'behind' },
  { selector: '.tr-steps', paint: 'shadow', on: 'behind' },
]

/** Field boxes: the element that draws a text field's ring while the field has focus. */
export const FIELDS = '.search, .field'

/** One element axe flagged, with what its check measured. */
export type AxeNode = {
  /** axe's selector for the element. */
  target: string
  /** axe's own explanation, used for the elements it could not measure. */
  message: string
  /** The elements axe names as the cause, such as the one that overlaps it. */
  related: string[]
  fgColor?: string
  bgColor?: string
  contrastRatio?: number
  expectedContrastRatio?: string
  fontSize?: string
  fontWeight?: string
  /** The element drawn over part of it, if any. */
  cover?: string
  /** It matches one of CONTRAST_BY_DESIGN or sits inside one, or one of COVERS lies over it. */
  byDesign: boolean
}

export type AxeSummary = { violations: AxeNode[]; incomplete: AxeNode[] }

/** Runs axe's color-contrast rule on the page (axe.min.js already injected). Runs in the page: it
 * must not use anything outside its body. */
export async function runAxe({
  byDesign,
  covers,
  clipped,
}: {
  byDesign: readonly string[]
  covers: readonly string[]
  clipped: readonly { selector: string; parts: string }[]
}): Promise<AxeSummary> {
  type Check = {
    message: string
    data?: Record<string, unknown> | null
    relatedNodes?: { target: unknown[] }[]
  }
  type Node = { target: unknown[]; any: Check[] }
  type Run = (
    ctx: Document,
    opts: object,
  ) => Promise<{ violations: { nodes: Node[] }[]; incomplete: { nodes: Node[] }[] }>
  const axe = (window as unknown as { axe: { run: Run } }).axe
  const held: HTMLElement[] = []
  for (const { selector, parts } of clipped)
    for (const box of document.querySelectorAll(selector)) {
      const b = box.getBoundingClientRect()
      for (const el of box.querySelectorAll<HTMLElement>(parts)) {
        const r = el.getBoundingClientRect()
        const cut = r.left < b.left || r.top < b.top || r.right > b.right || r.bottom > b.bottom
        // Named on each one: a part in view can be inside one that crosses an edge.
        el.style.visibility = cut ? 'hidden' : 'visible'
        held.push(el)
      }
    }
  const res = await axe.run(document, {
    runOnly: { type: 'rule', values: ['color-contrast'] },
    // One character (a count, a separator) is text like any other.
    checks: { 'color-contrast': { options: { ignoreLength: true } } },
    resultTypes: ['violations', 'incomplete'],
  })
  for (const el of held) el.style.visibility = ''
  const any = byDesign.join(',')
  const coverAny = covers.join(',')
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  const shown = (c: Element) => {
    const cs = getComputedStyle(c)
    return cs.visibility !== 'hidden' && Number(cs.opacity) > 0
  }
  /** What lies over part of `el`: one of COVERS whose box meets its box (a fade lets the pointer
   * through, so it is found by its box), or else the topmost element at its centre or near a corner
   * that is not `el`, inside it or around it. */
  const coverOf = (el: Element | null) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (coverAny !== '') {
      for (const c of document.querySelectorAll(coverAny)) {
        if (c.contains(el) || !shown(c)) continue
        const b = c.getBoundingClientRect()
        const meets = b.width > 0 && b.height > 0
        if (meets && b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom) {
          return c
        }
      }
    }
    const xs = [r.left + 2, (r.left + r.right) / 2, r.right - 2]
    const ys = [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2]
    for (const x of xs) {
      for (const y of ys) {
        const top = document.elementFromPoint(x, y)
        if (top && !el.contains(top) && !top.contains(el)) return top
      }
    }
    return null
  }
  const nodes = (rules: { nodes: Node[] }[]): AxeNode[] =>
    rules.flatMap((rule) =>
      rule.nodes.map((n) => {
        const target = n.target.map(String).join(' ')
        const check = n.any[0] ?? { message: '' }
        const d = check.data ?? {}
        const el = document.querySelector(target)
        const cover = coverOf(el)
        return {
          target,
          message: check.message,
          related: (check.relatedNodes ?? []).map((r) => r.target.map(String).join(' ')),
          fgColor: d.fgColor as string | undefined,
          bgColor: d.bgColor as string | undefined,
          contrastRatio: d.contrastRatio as number | undefined,
          expectedContrastRatio: d.expectedContrastRatio as string | undefined,
          fontSize: d.fontSize as string | undefined,
          fontWeight: d.fontWeight as string | undefined,
          cover: cover ? nameOf(cover) : undefined,
          byDesign:
            (any !== '' && el?.closest(any) != null) ||
            (coverAny !== '' && cover?.closest(coverAny) != null),
        }
      }),
    )
  return { violations: nodes(res.violations), incomplete: nodes(res.incomplete) }
}

/** The text contrast problems axe found, one line each: every violation, and every element it
 * could not measure that is not listed in CONTRAST_BY_DESIGN. */
export function contrastProblems(s: AxeSummary): string[] {
  const out: string[] = []
  for (const n of s.violations) {
    const font = [n.fontSize, n.fontWeight].filter(Boolean).join(' ')
    out.push(
      `${n.target}: text contrast ${n.contrastRatio}:1, needs ${n.expectedContrastRatio} (${n.fgColor} on ${n.bgColor}${font ? `, ${font}` : ''})`,
    )
  }
  for (const n of s.incomplete) {
    if (n.byDesign) continue
    const causes = [...n.related, ...(n.cover ? [`under ${n.cover}`] : [])]
    const by = causes.length ? ` (${causes.join(', ')})` : ''
    out.push(`${n.target}: text contrast needs review: ${n.message}${by}`)
  }
  return out
}

/** A colour as the browser computes it, and its alpha after the opacity of it and its ancestors. */
export type Paint = { color: string; opacity: number }

/** One mark: an icon, a drawn mark (`GRAPHICS`), a switch's knob, a pressed toggle's ring, a focus ring, or a placeholder. */
export type Mark = {
  kind: 'icon' | 'graphic' | 'switch' | 'pressed' | 'ring' | 'placeholder'
  /** A short selector: the tag, then the id or the classes, and the nearest named ancestor. */
  name: string
  /** The icon's stroke, the knob, the ring, or the placeholder; its
   * colour is '' for a segmented control's picked option that has no ring. */
  paint: Paint
  /** The backgrounds under the mark, nearest first, up to the page's. */
  behind: Paint[]
}

/** Measures the page's icons, switches, pressed toggles, focus ring and placeholders. Runs in the page: it must not use anything outside its body. */
export function collectMarks({
  fields,
  graphics,
  skip,
}: {
  fields: string
  graphics: typeof GRAPHICS
  skip: readonly string[]
}): Mark[] {
  const skipAny = skip.join(',')
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  /** The element's name, with its nearest named ancestor's. */
  const named = (el: Element, own = nameOf(el)) => {
    const up = el.parentElement?.closest('[id], [class]:not(svg *)')
    return up ? `${own} in ${nameOf(up)}` : own
  }
  const opacity = (el: Element | null) => {
    let o = 1
    for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity)
    return o
  }
  const behind = (el: Element | null): Paint[] => {
    const out: Paint[] = []
    for (let e = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor
      out.push({ color: bg, opacity: opacity(e) })
    }
    // The canvas Chromium paints under the page.
    const dark = getComputedStyle(document.documentElement).colorScheme.includes('dark')
    out.push({ color: dark ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)', opacity: 1 })
    return out
  }
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && opacity(el) > 0
  }
  // Disabled controls are exempt from WCAG's contrast rules.
  const exempt = (el: Element) =>
    el.closest(':disabled, [aria-disabled="true"]') != null ||
    (skipAny !== '' && el.matches(skipAny))
  const marks: Mark[] = []
  for (const el of document.querySelectorAll('svg.i')) {
    if (!shown(el) || exempt(el)) continue
    marks.push({
      kind: 'icon',
      name: named(el),
      paint: { color: getComputedStyle(el).stroke, opacity: opacity(el) },
      behind: behind(el.parentElement),
    })
  }
  for (const g of graphics)
    for (const el of document.querySelectorAll(g.selector)) {
      if (!shown(el) || exempt(el)) continue
      const cs = getComputedStyle(el)
      const color =
        g.paint === 'stroke'
          ? cs.stroke
          : g.paint === 'background'
            ? cs.backgroundColor
            : (/^(rgba?\([^)]*\)|color\([^)]*\))/.exec(cs.boxShadow)?.[1] ?? '')
      marks.push({
        kind: 'graphic',
        name: named(el),
        paint: { color, opacity: opacity(el) },
        behind: behind(g.on === 'own' ? el : el.parentElement),
      })
    }
  // A switch's knob, whose place shows whether it is on, against its track.
  for (const el of document.querySelectorAll('.switch, .toggle-track')) {
    if (!shown(el) || exempt(el)) continue
    if (el.matches('.toggle-track') && el.parentElement?.querySelector('input:disabled')) continue
    marks.push({
      kind: 'switch',
      name: named(el),
      paint: { color: getComputedStyle(el, '::after').backgroundColor, opacity: opacity(el) },
      behind: behind(el),
    })
  }
  // The picked option of a segmented control, whose ring shows that it is on, against what lies
  // around it. A picked option must have a ring.
  for (const el of document.querySelectorAll('.menu-seg-opt[aria-pressed="true"]')) {
    if (!shown(el) || exempt(el)) continue
    const inset = /(rgba?\([^)]*\)|color\([^)]*\)) 0px 0px 0px [\d.]+px inset/.exec(
      getComputedStyle(el).boxShadow,
    )
    marks.push({
      kind: 'pressed',
      name: named(el),
      paint: { color: inset?.[1] ?? '', opacity: opacity(el) },
      behind: behind(el.parentElement),
    })
  }
  // A placeholder, which shows while its field is empty, against the field's own background.
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!el.placeholder || el.value !== '' || !shown(el) || exempt(el)) continue
    marks.push({
      kind: 'placeholder',
      name: nameOf(el),
      paint: { color: getComputedStyle(el, '::placeholder').color, opacity: opacity(el) },
      behind: behind(el),
    })
  }
  // The focus ring: drawn by the focused element, or by the field box around a focused text field.
  const focused = document.activeElement
  if (focused && focused !== document.body) {
    const owner = focused.matches('input, textarea') ? focused.closest(fields) : focused
    if (owner && shown(owner) && !exempt(owner)) {
      const cs = getComputedStyle(owner)
      // The outermost solid ring of the box shadow, the one that meets the background.
      let ring = ''
      let spread = 0
      const color = String.raw`(rgba?\([^)]*\)|color\([^)]*\))`
      for (const m of cs.boxShadow.matchAll(new RegExp(`${color} 0px 0px 0px ([\\d.]+)px`, 'g'))) {
        if (Number(m[2]) > spread) [ring, spread] = [m[1], Number(m[2])]
      }
      if (!ring && cs.outlineStyle !== 'none' && Number.parseFloat(cs.outlineWidth) > 0) {
        ring = cs.outlineColor
      }
      if (ring) {
        marks.push({
          kind: 'ring',
          name: nameOf(owner),
          paint: { color: ring, opacity: opacity(owner) },
          behind: behind(owner.parentElement),
        })
      }
    }
  }
  return marks
}

type Rgba = [number, number, number, number]

/** Parses a computed colour: `rgb()`, `rgba()` or `color(srgb ...)`. Null for anything else. */
export function parseColor(s: string): Rgba | null {
  const n = (v: string) => Number.parseFloat(v)
  let m = /^rgba?\(([^)]*)\)$/.exec(s.trim())
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean)
    return [n(r), n(g), n(b), a.endsWith('%') ? n(a) / 100 : n(a)]
  }
  m = /^color\(srgb ([^)]*)\)$/.exec(s.trim())
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[\s/]+/).filter(Boolean)
    return [n(r) * 255, n(g) * 255, n(b) * 255, a.endsWith('%') ? n(a) / 100 : n(a)]
  }
  return null
}

/** `top` painted over the opaque colour `under`. */
const over = (top: Rgba, under: Rgba): Rgba => {
  const a = top[3]
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as Rgba
}

const withOpacity = (p: Paint): Rgba | null => {
  const c = parseColor(p.color)
  return c && [c[0], c[1], c[2], c[3] * p.opacity]
}

/** The opaque colour the backgrounds add up to, nearest first; null when one cannot be parsed. */
export function flatten(layers: readonly Paint[]): Rgba | null {
  let i = layers.findIndex((p) => withOpacity(p)?.[3] === 1)
  if (i < 0) i = layers.length - 1
  let c = withOpacity(layers[i])
  if (!c) return null
  c = [c[0], c[1], c[2], 1]
  for (let j = i - 1; j >= 0; j--) {
    const top = withOpacity(layers[j])
    if (!top) return null
    c = over(top, c)
  }
  return c
}

const luminance = ([r, g, b]: Rgba) => {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** The WCAG contrast ratio of two opaque colours. */
export function ratio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const hex = (c: Rgba) =>
  '#' +
  c
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')

/** The ratio every mark needs: WCAG 1.4.11's for non-text, and the floor placeholders keep (the one
 * text left lighter than 4.5:1, so it does not read as typed). */
const MIN_RATIO = 3

const fmt = (r: number) => `${Math.floor(r * 100) / 100}:1`

/** The contrast problems the marks show, one line each. */
export function markProblems(marks: readonly Mark[]): string[] {
  const out: string[] = []
  for (const m of marks) {
    if (m.kind === 'pressed' && !m.paint.color) {
      out.push(`${m.name}: pressed contrast, no ring on the picked option`)
      continue
    }
    const bg = flatten(m.behind)
    const paint = withOpacity(m.paint)
    if (!bg || !paint) {
      out.push(`${m.name}: ${m.kind} contrast unmeasured, colour not parsed (${m.paint.color})`)
      continue
    }
    const fg = over(paint, bg)
    const r = ratio(fg, bg)
    if (r >= MIN_RATIO) continue
    out.push(
      `${m.name}: ${m.kind} contrast ${fmt(r)}, needs ${MIN_RATIO}:1 (${hex(fg)} on ${hex(bg)})`,
    )
  }
  return out
}
