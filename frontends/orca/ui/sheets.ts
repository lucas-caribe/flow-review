// The markup of what the reviewer adds: the comments under their lines and in the tab's Comments view,
// the box a comment is written in, and the sidebar's manual tests. frontends/orca/ui/cards.ts puts the boxes on the
// page.
import type { Comment, Requirement, Row, TestCase, TestEntry } from '../src/protocol'
import { linesLabel } from './comments'
import type { Field, FieldStatus } from './feedback'
import { count, type View } from './model'
import { flowClass, foldHtml, outdatedTag, statusTag } from './panes'
import { blocksHtml, esc, ICON, richHtml } from './view'

/** The rows of code a comment shows in the Comments view, and an outdated one in its dialog, which is
 * the only place its code is still in. */
export const SNIPPET = 3
export const OUTDATED_ROWS = 20

/** The box a comment is written or edited in. `draft` names it: `new`, or the comment's id. The
 * text, the error, whether it can be saved and the replies are set on the page. A box already on the page takes
 * its `where` there too, so that its text field stays when the lines move. */
export function editorHtml(draft: string, save: string, where = ''): string {
  return `<div class="note is-editing"><div class="note-head"><span class="note-where">${esc(where)}</span></div><div class="field"><textarea class="input note-input" data-draft="${esc(draft)}" rows="2" aria-label="${esc(`Comment, ${where}`)}" placeholder="Leave a comment"></textarea></div><p class="note-problem" role="alert" hidden></p><div class="note-foot"><span class="hint"><span class="nw"><kbd>Ctrl</kbd><kbd>Enter</kbd> to save<span class="sep" aria-hidden="true">·</span></span><span class="nw"><kbd>Esc</kbd> to cancel</span></span><span class="note-buttons"><button class="btn ghost" type="button" data-act="cancel"><span>Cancel</span></button><button class="btn primary" type="button" data-act="save"><span>${save}</span></button></span></div><div class="note-replies"></div></div>`
}

export type CommentMarks = {
  /** The file is in the review and can be opened. */
  open: boolean
  /** The reader asked to delete it and has not answered. */
  confirming: boolean
  /** An agent was sent it as it is now. */
  sent: boolean
}
/** Marks what an agent was sent. */
export const sentTag = (): string =>
  '<span class="tag is-sent" title="Sent to an agent as it is now">Sent</span>'
function actionsHtml(c: Comment, m: CommentMarks): string {
  if (m.confirming)
    return `<span class="note-confirm"><span>Delete this comment?</span><button class="btn ghost" type="button" data-act="keep"><span>Keep</span></button><button class="btn outline is-danger" type="button" data-act="delete"><span>Delete</span></button></span>`
  const where = `${c.file} ${linesLabel(c.code)}`
  const button = (act: string, name: string, icon: string) =>
    `<button class="icon-btn sm" type="button" data-act="${act}" aria-label="${esc(`${name}: ${where}`)}" title="${name}">${icon}</button>`
  return `<span class="note-actions">${button('edit', 'Edit', ICON.edit)}${m.open ? button('open', 'Open in Orca', ICON.openFile) : ''}${button('ask-delete', 'Delete', ICON.trash)}</span>`
}
const contextHtml = (c: Comment) =>
  c.context
    ? `<span class="note-context" title="${esc(c.context)}">${esc(c.context)}</span>`
    : '<span class="note-context"></span>'

/** A saved comment under its lines. `replies`: the markup of what agents answered. */
export function commentHtml(c: Comment, m: CommentMarks, replies = ''): string {
  return `<div class="note"><div class="note-head"><span class="note-where">${esc(linesLabel(c.code))}</span>${m.sent ? sentTag() : ''}${contextHtml(c)}${actionsHtml(c, m)}</div><p class="note-body">${esc(c.text)}</p>${replies}</div>`
}

function snippetHtml(code: readonly Row[], most: number): string {
  const lines = code
    .slice(0, most)
    .map(([type, old, now, text]) => {
      const cls = type === '+' ? ' add' : type === '-' ? ' del' : ''
      return `<span class="snip${cls}"><span class="snip-no">${now ?? old}</span><span class="snip-sign">${type === ' ' ? '' : type}</span><span class="snip-text">${esc(text.slice(0, 200))}</span></span>`
    })
    .join('')
  const more = code.length - most
  return `<span class="snips">${lines}${more > 0 ? `<span class="snip-more">${count(more, 'more line')}</span>` : ''}</span>`
}

export type ListMarks = CommentMarks & {
  /** On the diff the review is about, so it has a place in the code. One that is not is outdated. */
  current: boolean
  /** The most rows of its code to show. */
  rows?: number
}
/** A comment in the Comments view: where it is and its code, which lead there, then its text and
 * `replies`. With `editor` that takes the place of both. */
export function entryHtml(c: Comment, m: ListMarks, editor = '', replies = ''): string {
  const inner = `<span class="note-where">${m.current ? '' : 'was '}${esc(linesLabel(c.code))}</span>${m.current ? '' : outdatedTag('This code changed since the comment was made')}${m.sent ? sentTag() : ''}${contextHtml(c)}`
  const where = m.current
    ? `<button class="note-goto" type="button" data-act="goto" title="Go to these lines">${inner}</button>`
    : `<span class="note-goto">${inner}</span>`
  return `<div class="note"><div class="note-head">${where}${editor ? '' : actionsHtml(c, m)}</div>${snippetHtml(c.code, m.rows ?? SNIPPET)}${editor || `<p class="note-body">${esc(c.text)}</p>${replies}`}</div>`
}

export const fileGroupHtml = (file: string): string =>
  `<h3 class="note-file" title="${esc(file)}">${ICON.file}<span>${esc(file)}</span></h3>`

export const noCommentsHtml = (): string =>
  `<div class="empty">${ICON.chat}<p class="empty-title">No comments yet</p><p class="empty-sub">Select lines in the Code view to add one.</p></div>`

export const noTestsHtml = (): string =>
  `<div class="empty">${ICON.test}<p class="empty-title">This review has no manual tests</p></div>`

const testId = (id: string) => `note-${id}`
/** What happened in a failed test: its field and whether it is saved, then the slot for the replies. */
const noteHtml = (id: string) =>
  `<div class="test-note" hidden><label class="label" for="${esc(testId(id))}">What happened</label><div class="field"><textarea class="input" id="${esc(testId(id))}" data-note="${esc(id)}" rows="2" placeholder="What did you see instead?"></textarea></div><p class="save-state" role="status"></p></div><div class="test-replies"></div>`

/** A test's line, with the slots for its result and for a note that is not saved. */
const testLine = (n: string, title: string) =>
  foldHtml(
    'data-act="fold"',
    false,
    `<span class="test-num">${n}</span>`,
    title,
    '<span class="fold-state"></span><span class="fold-problem"></span>',
  )

/** The result on a test's line. `diff`: the review's, which an earlier result is not of. `field`: the
 * state of its note while the test is folded. */
export function resultHtml(
  entry: TestEntry | undefined,
  diff: string,
  field: FieldStatus,
  gone = false,
): string {
  const saving = field === 'unsaved' || field === 'saving' ? 'Saving note' : ''
  const earlier =
    entry?.result && entry.diff !== diff && !gone
      ? `<span class="fold-earlier" title="Set on an earlier version">${ICON.later}<span class="menu-sr">Set on an earlier version</span></span>`
      : ''
  if (entry?.result === 'pass')
    return `${earlier}${statusTag('covered', ICON.checkCircle, saving || 'Passed')}`
  if (entry?.result === 'fail')
    return `${earlier}${statusTag('missing', ICON.missing, saving || 'Failed')}`
  return saving || gone ? statusTag('later', ICON.later, saving || 'No result') : ''
}
/** What a folded test says of a note that could not be saved. */
export const noteLostHtml = (field: FieldStatus): string =>
  field === 'failed' ? `${ICON.warn}<span>Note not saved</span>` : ''

/** A text of a test: a paragraph, or paragraphs and blocks of code. */
function textHtml(text: string, cls = ''): string {
  const blocks = blocksHtml(text)
  return blocks === null
    ? `<p${cls && ` class="${cls}"`}>${richHtml(text)}</p>`
    : `<div class="${`test-text ${cls}`.trim()}">${blocks}</div>`
}

/** One test. Whether it is open, its result, the note, its state and the replies are set on the page. */
export function testHtml(
  t: TestCase,
  n: number,
  requirements: readonly Requirement[],
  views: readonly View[],
): string {
  const covers = t.covers
    .map((id) => {
      const r = requirements.find((x) => x.id === id)
      return `<li class="req-id" title="${esc(r?.title ?? id)}">${esc(id)}</li>`
    })
    .join('')
  const flow = views.find((v) => v.id === t.flow)
  const link = flow
    ? `<button class="flow-link ${flowClass(flow)}" type="button" data-act="flow" data-flow="${esc(flow.id)}"><span class="flow-dot"></span><span>${esc(flow.name)}</span></button>`
    : ''
  const part = (label: string, html: string) =>
    html ? `<div class="test-part"><h4>${label}</h4>${html}</div>` : ''
  return `<div class="test">${testLine(String(n), t.title)}<div class="fold-body" hidden>${part('Setup', t.setup ? textHtml(t.setup) : '')}${part('Steps', t.steps.length ? `<ol>${t.steps.map((s) => `<li>${blocksHtml(s) ?? richHtml(s)}</li>`).join('')}</ol>` : '')}${part('Expect', t.expect ? textHtml(t.expect) : '')}${part('Example', t.example ? textHtml(t.example, 'example') : '')}${part('Covers', covers ? `<ul class="test-covers">${covers}</ul>` : '')}<div class="test-act"><button class="btn outline result is-pass" type="button" data-act="pass" aria-pressed="false">${ICON.check}<span>Pass</span></button><button class="btn outline result is-fail" type="button" data-act="fail" aria-pressed="false">${ICON.close}<span>Fail</span></button><span class="earlier" hidden>${ICON.later}<span>Set on an earlier version</span></span>${link}</div>${noteHtml(t.id)}</div></div>`
}

/** A result of a test the review no longer has. */
export const goneTestHtml = (id: string, entry: TestEntry): string =>
  `<div class="test is-gone">${testLine('', entry.title || id)}<div class="fold-body" hidden><p class="muted">This test is not in the review any more.</p>${noteHtml(id)}<div class="test-act"><button class="btn outline" type="button" data-act="remove">${ICON.trash}<span>Remove result</span></button></div></div></div>`

/** Whether a field's text is saved, in words. */
export function statusHtml(field: Pick<Field, 'status' | 'error'>): string {
  switch (field.status) {
    case 'saving':
      return 'Saving…'
    case 'unsaved':
      return 'Not saved yet'
    case 'saved':
      return `${ICON.check}<span>Saved</span>`
    case 'failed':
      return `<span class="save-failed">${ICON.warn}<span>Not saved: ${esc(field.error)}</span></span><button class="link-btn" type="button" data-act="retry-save">Retry</button>`
    default:
      return ''
  }
}
