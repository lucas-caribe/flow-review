// The markup both surfaces draw, as HTML strings. Pure functions, so the tests read them in Node;
// sidebar.ts and review.ts put them on the page. Text from outside always goes through `esc`.
import type { StepKind } from '../src/protocol'

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const esc = (text: unknown): string =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ESC[ch])

const svg = (body: string, size = 16) =>
  `<svg class="i" viewBox="0 0 ${size} ${size}" aria-hidden="true">${body}</svg>`

/** Line icons, 16px grid, drawn with the current text colour. */
export const ICON = {
  back: svg('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
  chevron: svg('<path d="m4.5 6.25 3.5 3.5 3.5-3.5"/>'),
  chevronUp: svg('<path d="m4.5 9.75 3.5-3.5 3.5 3.5"/>'),
  chevronLeft: svg('<path d="M9.75 4.5 6.25 8l3.5 3.5"/>'),
  chevronRight: svg('<path d="m6.25 4.5 3.5 3.5-3.5 3.5"/>'),
  search: svg('<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25"/>'),
  refresh: svg('<path d="M13 8a5 5 0 1 1-1.47-3.54"/><path d="M13 2.75v3h-3"/>'),
  openTab: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M2.5 6h11M6 3v3"/>'),
  openFile: svg(
    '<path d="M7 3.5H4.5A1.5 1.5 0 0 0 3 5v6.5A1.5 1.5 0 0 0 4.5 13H11a1.5 1.5 0 0 0 1.5-1.5V9"/><path d="M9.5 3H13v3.5M13 3 7.5 8.5"/>',
  ),
  zoomIn: svg(
    '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25M7 5.25v3.5M5.25 7h3.5"/>',
  ),
  zoomOut: svg('<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25M5.25 7h3.5"/>'),
  image: svg(
    '<rect x="2.25" y="3" width="11.5" height="10" rx="1.75"/><circle cx="5.75" cy="6.25" r="1"/><path d="m2.75 11.5 3.25-2.75 2 1.5 2.75-2.75 2.75 2.5"/>',
  ),
  close: svg('<path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5"/>'),
  ticket: svg(
    '<path d="M2.5 5.25V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.75a1.75 1.75 0 0 0 0 3.5v2.75a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8.75a1.75 1.75 0 0 0 0-3.5Z"/><path d="M9.5 3.5v9" stroke-dasharray="1.25 1.25"/>',
  ),
  file: svg('<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>'),
  repo: svg(
    '<circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5.5v5M11.5 7.5c0 2-2 2.5-5.5 3.25"/>',
  ),
  you: svg(
    '<circle cx="8" cy="5.5" r="2.5"/><path d="M3.25 13.25c.6-2.4 2.5-3.75 4.75-3.75s4.15 1.35 4.75 3.75"/>',
  ),
  chat: svg(
    '<path d="M3 4.75A1.75 1.75 0 0 1 4.75 3h6.5A1.75 1.75 0 0 1 13 4.75v4.5A1.75 1.75 0 0 1 11.25 11H7.5L4.5 13.25V11h.25A1.75 1.75 0 0 1 3 9.25z"/>',
  ),
  agent: svg(
    '<rect x="3" y="5" width="10" height="7.5" rx="2"/><path d="M8 5V2.75M6 8.5v.5M10 8.5v.5"/>',
  ),
  link: svg(
    '<path d="M7 9a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.5.5"/><path d="M9 7a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.5-.5"/>',
  ),
  parent: svg('<path d="M4 2.75v5.5a2 2 0 0 0 2 2h6.5"/><path d="m10 7.75 2.5 2.5-2.5 2.5"/>'),
  check: svg('<path d="m3.5 8.25 3 3 6-6.5"/>'),
  copy: svg(
    '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M2.5 10.5v-7a1 1 0 0 1 1-1h7"/>',
  ),
  send: svg('<path d="M13.25 2.75 2.75 7l4.5 1.75L9 13.25z"/><path d="m7.25 8.75 6-6"/>'),
  minus: svg('<path d="M3.5 8h9"/>'),
  fit: svg('<path d="M2.75 6V2.75H6M10 2.75h3.25V6M13.25 10v3.25H10M6 13.25H2.75V10"/>'),
  plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
  checkCircle: svg('<circle cx="8" cy="8" r="5.75"/><path d="m5.6 8.1 1.7 1.7 3.2-3.5"/>'),
  inbox: svg(
    '<path d="M2.5 9.5 4.25 3.5h7.5l1.75 6v3h-11z"/><path d="M2.5 9.5h3.25l.75 1.5h3l.75-1.5h3.25"/>',
  ),
  terminal: svg(
    '<rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="m5.5 7 1.75 1.5L5.5 10M8.75 10.25H10.5"/>',
  ),
  warn: svg('<path d="M8 2.75 14 13H2z"/><path d="M8 6.75v2.75M8 11.25v.25"/>'),
  board: svg(
    '<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M6.25 3v10M10 3v6.5"/>',
  ),
  arrowUp: svg('<path d="M8 12.75v-9.5M4.5 6.75 8 3.25l3.5 3.5"/>'),
  arrowDown: svg('<path d="M8 3.25v9.5M4.5 9.25 8 12.75l3.5-3.5"/>'),
  unfold: svg('<path d="M5 5.5 8 2.5l3 3M5 10.5l3 3 3-3M3 8h10"/>'),
  panel: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M9.5 3v10"/>'),
  sidebar: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M6.5 3v10"/>'),
  folder: svg(
    '<path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h2.25l1.5 2H12A1.5 1.5 0 0 1 13.5 6v5.5A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5Z"/>',
  ),
  branch: svg(
    '<circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11" cy="4" r="1.5"/><path d="M5 5.5v5M11 5.5c0 2.75-6 1.75-6 4.5"/>',
  ),
  entry: svg(
    '<path d="M9 3h2.5A1.5 1.5 0 0 1 13 4.5v7a1.5 1.5 0 0 1-1.5 1.5H9"/><path d="M2.5 8H9M6.5 5.25 9.25 8 6.5 10.75"/>',
  ),
  step: svg('<rect x="3" y="4.5" width="10" height="7" rx="1.75"/>'),
  decision: svg('<path d="M8 2.75 13.25 8 8 13.25 2.75 8z"/>'),
  data: svg(
    '<ellipse cx="8" cy="4.25" rx="4.75" ry="1.75"/><path d="M3.25 4.25v7.5c0 1 2.1 1.75 4.75 1.75s4.75-.75 4.75-1.75v-7.5M3.25 8c0 1 2.1 1.75 4.75 1.75S12.75 9 12.75 8"/>',
  ),
  config: svg(
    '<path d="M2.75 5h5.5M11.25 5h2M2.75 11h2M7.75 11h5.5"/><circle cx="9.75" cy="5" r="1.5"/><circle cx="6.25" cy="11" r="1.5"/>',
  ),
  output: svg(
    '<path d="M7 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7"/><path d="M6.5 8h7M10.75 5.25 13.5 8l-2.75 2.75"/>',
  ),
  test: svg(
    '<path d="M6.25 2.75v4L3.4 11.6a1.1 1.1 0 0 0 1 1.65h7.2a1.1 1.1 0 0 0 1-1.65L9.75 6.75v-4M5.25 2.75h5.5M5 9.75h6"/>',
  ),
  partial: svg('<circle cx="8" cy="8" r="5.75"/><path d="M5.5 8h5"/>'),
  missing: svg('<circle cx="8" cy="8" r="5.75"/><path d="m6 6 4 4m0-4-4 4"/>'),
  later: svg('<circle cx="8" cy="8" r="5.75"/><path d="M8 4.75V8l2.25 1.5"/>'),
  edit: svg(
    '<path d="m3 13 .75-3L10.5 3.25a1.4 1.4 0 0 1 2 2L5.75 12z"/><path d="m9.25 4.5 2.25 2.25"/>',
  ),
  trash: svg(
    '<path d="M3 4.5h10M6.25 4.5V3h3.5v1.5M4.5 4.5l.5 8.5h6l.5-8.5M6.75 7v3.5M9.25 7v3.5"/>',
  ),
  archive: svg(
    '<rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v5.5A1.5 1.5 0 0 0 5 13h6a1.5 1.5 0 0 0 1.5-1.5V6M6.5 8.5h3"/>',
  ),
  restore: svg(
    '<path d="M3 6.5h6.25a3.25 3.25 0 0 1 0 6.5H6.5"/><path d="M5.75 3.75 3 6.5l2.75 2.75"/>',
  ),
  more: svg(
    '<circle cx="3.75" cy="8" r=".5"/><circle cx="8" cy="8" r=".5"/><circle cx="12.25" cy="8" r=".5"/>',
  ),
  circle: svg('<circle cx="8" cy="8" r="5.75"/>'),
  filter: svg('<path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/>'),
}

/** The kinds of a flow's step. */
export const KIND: Record<StepKind, { icon: string; name: string }> = {
  entry: { icon: ICON.entry, name: 'Entry' },
  step: { icon: ICON.step, name: 'Step' },
  decision: { icon: ICON.decision, name: 'Decision' },
  data: { icon: ICON.data, name: 'Data' },
  config: { icon: ICON.config, name: 'Config' },
  output: { icon: ICON.output, name: 'Output' },
  test: { icon: ICON.test, name: 'Test' },
}

export type Checked = 'yes' | 'part' | 'no'
/** How much of `all` is `done`. */
export const checkedOf = (done: number, all: number): Checked =>
  !done ? 'no' : done < all ? 'part' : 'yes'
export const CHECK: Record<Checked, [icon: string, aria: string]> = {
  yes: [ICON.checkCircle, 'true'],
  part: [ICON.partial, 'mixed'],
  no: [ICON.circle, 'false'],
}
/** A check that marks code as reviewed. `name` says of which code, and `names` is its data attribute.
 * `stop`: Tab reaches it; the places that go by other keys leave it out. `key`: the key that does the
 * same. */
export function checkHtml(
  is: Checked,
  name: string,
  names: string,
  { stop = false, key = '' } = {},
): string {
  const [icon, aria] = CHECK[is]
  const title = `${name}. ${is === 'yes' ? 'Reviewed: take the mark back' : 'Mark as reviewed'}${key ? ` (${key})` : ''}`
  return `<button class="tick is-${is}" type="button" role="checkbox" aria-checked="${aria}"${stop ? '' : ' tabindex="-1"'} ${names} aria-label="${esc(name)}" title="${esc(title)}">${icon}</button>`
}

/** A fenced code block, with the indentation of its opening fence. */
const FENCED = /([ \t]*)(`{3,})([^\n`]*\n)?([\s\S]*?)\n?[ \t]*\2(?!`)/g

/** A block of code to paste somewhere, with its Copy button. */
export function commandHtml(code: string): string {
  const name = esc(`Copy: ${code.trim().split('\n')[0].slice(0, 80)}`)
  return `<div class="cmd"><pre><code>${esc(code)}</code></pre><button class="icon-btn sm" type="button" data-act="copy" aria-label="${name}" title="Copy">${ICON.copy}</button></div>`
}

/** Review text with its fenced code as blocks between paragraphs. Null when it has none. */
export function blocksHtml(text: string): string | null {
  const out: string[] = []
  const say = (piece: string) => {
    if (piece.trim()) out.push(`<p>${richHtml(piece.trim())}</p>`)
  }
  let from = 0
  let found = false
  for (const m of text.matchAll(FENCED)) {
    const [all, indent, , first, inner] = m
    if (!inner.trim()) continue
    found = true
    say(text.slice(from, m.index))
    from = m.index + all.length
    out.push(
      commandHtml(
        first ? inner.replace(new RegExp(`^[ \\t]{0,${indent.length}}`, 'gm'), '') : inner,
      ),
    )
  }
  if (!found) return null
  say(text.slice(from))
  return out.join('')
}

/** Review text: `code` and **bold**, the rest escaped. */
export const richHtml = (text: string): string =>
  text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .map((piece, i) =>
      i % 2 === 0
        ? esc(piece)
        : piece[0] === '`'
          ? `<code>${esc(piece.slice(1, -1))}</code>`
          : `<b>${richHtml(piece.slice(2, -2))}</b>`,
    )
    .join('')

export function errorHtml(message: string, action?: 'retry' | 'dismiss'): string {
  const button = !action
    ? ''
    : action === 'retry'
      ? '<button class="link-btn" type="button" data-action="retry">Retry</button>'
      : `<button class="icon-btn sm" type="button" data-action="dismiss" aria-label="Dismiss" title="Dismiss">${ICON.close}</button>`
  return `<div class="error" role="alert">${ICON.warn}<span class="error-text">${esc(message)}</span>${button}</div>`
}

/** Rows standing in for a list while it loads. */
export function skeletonHtml(label: string): string {
  const row =
    '<div class="sk-row"><span class="sk sk-icon"></span><span class="sk-lines"><span class="sk sk-line"></span><span class="sk sk-line sk-short"></span></span></div>'
  return `<div class="skeleton" aria-busy="true" aria-label="${esc(label)}"><span class="sk sk-head"></span>${row.repeat(4)}</div>`
}

/** The tab with no review to show. */
export const noReviewsHtml = (archived = 0): string =>
  archived
    ? `<div class="empty">${ICON.inbox}<p class="empty-title">Every review is archived</p><p class="empty-sub">Open one from the Flow Review sidebar.</p></div>`
    : `<div class="empty">${ICON.inbox}<p class="empty-title">No reviews yet</p></div>`

/** The tab once the review it showed was deleted. */
export const goneHtml = (title: string): string =>
  `<div class="empty">${ICON.trash}<p class="empty-title">This review was deleted</p><p class="empty-sub"><b class="gone-name">${esc(title)}</b></p><p class="empty-sub">Pick another one in the Flow Review sidebar.</p></div>`
