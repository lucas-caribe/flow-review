// What agents answered to a comment or a failed test, under it. No DOM.
import type { Feedback, Reply, Send } from '../src/protocol'
import { timeText } from './panes'
import { esc, ICON, richHtml } from './view'

export type RepliesTo = 'comment' | 'test'

const STATUS: Record<Reply['status'], string> = {
  fixed: 'Fixed',
  replied: 'Replied',
  question: 'Question',
}
/** What a reply that answers another version of its text says. */
const EARLIER: Record<RepliesTo, string> = {
  comment: 'To an earlier version of this comment',
  test: 'To an earlier result',
}

const idOf = (r: Reply, kind: RepliesTo): string | undefined =>
  (r as { comment?: string; test?: string })[kind]

/** Who answered: the one the send of the reply went to. A reply can come without a send. */
function whoOf(send: Send | undefined): string {
  if (send?.to.kind === 'page') return 'Agent of the pasted prompt'
  return send?.to.label || 'An agent'
}

/** The replies to comment or test `id`, oldest first. `updated` is that of its text as it is now. */
export function repliesHtml(
  data: Pick<Feedback, 'replies' | 'sends'>,
  kind: RepliesTo,
  id: string,
  updated: string,
  now = new Date(),
): string {
  const found = (data.replies ?? []).filter((r) => idOf(r, kind) === id)
  if (!found.length) return ''
  const rows = [...found]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((r) => {
      const who = esc(whoOf(data.sends.find((s) => s.id === r.send)))
      const earlier =
        r.of === updated
          ? ''
          : `<span class="earlier">${ICON.later}<span>${EARLIER[kind]}</span></span>`
      return `<li class="reply"><div class="reply-head"><span class="tag is-${r.status}">${STATUS[r.status]}</span><span class="reply-who" title="${who}">${who}</span><time class="reply-time" datetime="${esc(r.at)}">${esc(timeText(r.at, now))}</time>${earlier}</div><p class="reply-text">${richHtml(r.text)}</p></li>`
    })
  return `<ul class="replies" aria-label="Replies">${rows.join('')}</ul>`
}
