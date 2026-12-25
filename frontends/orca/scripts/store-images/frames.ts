// One 1600x1000 HTML frame per store image: the headline and the mock chat are plain HTML and CSS
// here, and each panel is a real page of the plugin over the demo review, shown in an iframe at its
// own scale, so its text stays sharp. tests/frames.test.ts keeps the frames and the manifest in step.
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Comment, Feedback, Reply, Target } from '../../src/protocol'
import { sendPrompt } from '../../src/sends'
import type { Sending } from '../../ui/send'
import { esc } from '../../ui/view'
import { home } from '../../ui/zoom'
import { shellOf } from '../preview/pages'
import { demo, none, sidebarPage, swap, tabPage, type Shown } from '../preview/tab'

export const WIDTH = 1600
export const HEIGHT = 1000

/** A frame, and the pages it shows, which are written next to it. */
export type Frame = { name: string; html: string; pages: { file: string; html: string }[] }
type Box = { left: number; top: number; width: number; height: number }
/** The page's window in CSS pixels, and the scale it is drawn at. */
type View = { width: number; height: number; scale: number }

// Apostrophes may appear in a file URL but would end the quoted strings it goes into.
const FRAME_CSS = pathToFileURL(
  fileURLToPath(new URL('./frame.css', import.meta.url)),
).href.replace(/'/g, '%27')
const MANIFEST = JSON.parse(
  readFileSync(new URL('../../../../orca-plugin.json', import.meta.url), 'utf8'),
)
const GLYPH: string = MANIFEST.contributes.panels[0].icon.path

/** The plugin's icon, a square of ICON_SIZE pixels. Orca rounds its corners. */
export const ICON_SIZE = 256
export const iconHtml = () =>
  `<!doctype html><html lang="en" style="--frame-w:${ICON_SIZE}px;--frame-h:${ICON_SIZE}px"><head><meta charset="utf-8"><title>icon</title><link rel="stylesheet" href="${FRAME_CSS}"></head><body class="icon"><svg viewBox="0 0 24 24"><path d="${esc(GLYPH)}"/></svg></body></html>`

/** A picture shows a page at rest, so no menu or dialog is caught part way through its fade. */
const STILL =
  '<style>*,::before,::after{animation:none!important;transition:none!important}</style>'

const headline = (text: string, at: string) => `<h1 style="${at}">${esc(text)}</h1>`

/** Draws one image: `make` gets what puts a page of the plugin in the frame. A box may reach past
 * the frame's edge, which crops it. */
function image(
  name: string,
  make: (at: {
    sidebar: (s: Shown, box: Box, view: View) => string
    tab: (s: Shown, box: Box, view: View) => string
  }) => string,
) {
  return (uiUrl: string): Frame => {
    const pages: Frame['pages'] = []
    const shell = shellOf(uiUrl)
    const panel = (html: string, box: Box, view: View) => {
      const file = `${name}-${pages.length + 1}.html`
      pages.push({ file, html: swap(html, '</head>', `${STILL}</head>`) })
      return `<div class="panel" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"><iframe src="./${file}" width="${view.width}" height="${view.height}" style="transform:scale(${view.scale})" scrolling="no"></iframe></div>`
    }
    const body = make({
      sidebar: (s, box, view) =>
        panel(sidebarPage(shell('sidebar'), demo(), s, view.width, view.height), box, view),
      tab: (s, box, view) => panel(tabPage(shell('review'), demo(), s), box, view),
    })
    // The size reaches frame.css as custom properties, so the constants stay its only source.
    const html = `<!doctype html><html lang="en" style="--frame-w:${WIDTH}px;--frame-h:${HEIGHT}px"><head><meta charset="utf-8"><title>${esc(name)}</title><link rel="stylesheet" href="${FRAME_CSS}"></head><body>${body}</body></html>`
    return { name, html, pages }
  }
}

const CHARGE = 'app/payments/charge.py'
const MADE = '2026-01-31T09:40:00.000Z'
const FAILED = 'The order went to failed. The gateway returned the cached decline.'
const CHAT = { kind: 'chat' as const, chat: 'one', label: 'Retry soft declines once' }
const step = { flow: 'checkout', step: 'charge' }

/** What the reviewer said of the demo: two comments, a passed test and a failed one. */
function said(): Feedback {
  const { review, rows } = demo()
  const comment = (id: string, file: string, line: number, context: string, text: string) => {
    const code = rows[file].filter((r) => r[2] === line)
    return {
      id,
      diff: review.diff,
      file,
      side: 'new',
      lines: [line, line],
      code,
      context,
      text,
      created: MADE,
      updated: MADE,
    } satisfies Comment
  }
  const { diff } = review
  return {
    ...none(),
    overall: 'Nice and small. One real bug: the shared idempotency key.',
    overallUpdated: MADE,
    comments: [
      comment(
        'key',
        CHARGE,
        19,
        'Declined card at checkout › charge(): paid or declined?',
        'Use a key per attempt, or the retry just replays the first decline.',
      ),
      comment(
        'delay',
        CHARGE,
        25,
        'Declined card at checkout › Queue the retry (+10 min)',
        'Why 10 minutes?',
      ),
    ],
    tests: {
      soft: { result: 'pass', note: '', diff, updated: MADE },
      'retry-ok': { result: 'fail', note: FAILED, diff, updated: MADE },
    },
  }
}

/** The same, with the agent's answers. */
function answered(): Feedback {
  const reply = (comment: string, status: Reply['status'], text: string): Reply => ({
    comment,
    status,
    text,
    of: MADE,
    at: '2026-01-31T10:12:00.000Z',
    send: 's-1',
  })
  return {
    ...said(),
    sends: [
      {
        id: 's-1',
        at: MADE,
        outcome: 'delivered',
        to: CHAT,
        comments: { key: MADE, delay: MADE },
        tests: { 'retry-ok': MADE },
        overall: MADE,
      },
    ],
    replies: [
      reply('key', 'fixed', 'The key now holds the attempt: `order.id:charge:2` for the retry.'),
      reply('delay', 'replied', 'SHOP-42 asks for it: most soft declines clear within minutes.'),
    ],
  }
}

function sending(): Sending {
  const text = `Please work through my code review of the uncommitted changes in \`shop\` (branch \`master\`). Each comment is pinned to a file and a line range, with the code I selected.

**Overall:** Nice and small. One real bug: the shared idempotency key.

### 1. \`${CHARGE}\` L19

**Comment:** Use a key per attempt, or the retry just replays the first decline.
`
  const view = { key: 'k', text, comments: 2, tests: 1, note: true }
  const chat: Target = {
    kind: 'chat',
    key: 'one',
    sessionId: 'one',
    agent: 'claude',
    state: 'idle',
    label: CHAT.label,
    workspaceId: 'w',
    workspace: 'shop',
    wrote: true,
  }
  return {
    root: '/shop',
    id: 'fr-12',
    loading: false,
    busy: false,
    doc: {
      send: 's-1',
      prompt: sendPrompt('~/.local/share/flow-review/bin/flow-review', 'fr-12', 's-1'),
      new: view,
      all: view,
    },
    scope: 'new',
    picker: {
      targets: [chat],
      choice: chat.key,
      surface: 'chat',
      canChat: true,
      terminals: false,
      chatError: null,
    },
    extra: '',
    error: '',
    changed: false,
    sent: null,
  }
}

export const FRAMES: Record<string, (uiUrl: string) => Frame> = {
  cover: image(
    'cover',
    ({ sidebar }) =>
      `<svg class="glyph" viewBox="0 0 24 24" width="130" height="130" style="left:111px;top:249px"><path d="${GLYPH}"/></svg>` +
      `<div class="title" style="left:106px;top:420px">Flow Review</div>` +
      `<div class="tagline" style="left:112px;top:552px">Review code by the flows it changes,<br>not file by file</div>` +
      sidebar(
        { ...step, tab: 'flows' },
        { left: 850, top: 90, width: 660, height: 960 },
        { width: 440, height: 760, scale: 1.5 },
      ),
  ),

  ask: image(
    'ask',
    ({ sidebar }) =>
      headline('Ask for a review, see what was built', 'left:100px;top:82px;width:640px') +
      `<div class="win" style="left:100px;top:330px;width:700px;height:350px">` +
      `<div class="win-bar"><span class="dot"></span><b>Agent</b><span>in shop</span></div>` +
      `<div class="chat"><div class="bubble">flow review my changes</div>` +
      `<p>I read the diff and the story, SHOP-42, and saved the review as <code>fr-12</code>.</p>` +
      `<p>Two flows cover every changed line. One requirement has no code yet: nothing emails the customer.</p>` +
      `<p>It is in the Flow Review sidebar.</p></div></div>` +
      sidebar(
        { opened: true },
        { left: 880, top: 70, width: 620, height: 980 },
        { width: 440, height: 696, scale: 1.409 },
      ),
  ),

  flows: image(
    'flows',
    ({ sidebar, tab }) =>
      headline('Click a step, read the code behind it', 'left:100px;top:82px') +
      tab(
        step,
        { left: 100, top: 220, width: 960, height: 830 },
        { width: 960, height: 830, scale: 1 },
      ) +
      sidebar(
        { ...step, tab: 'flows' },
        { left: 1080, top: 220, width: 460, height: 830 },
        { width: 418, height: 755, scale: 1.1 },
      ),
  ),

  classes: image(
    'classes',
    ({ sidebar }) =>
      headline(
        'See which classes a step touches, and what they use',
        'left:100px;top:322px;width:600px',
      ) +
      sidebar(
        { ...step, tab: 'flows', classes: {}, place: home },
        { left: 800, top: 70, width: 700, height: 980 },
        { width: 500, height: 1000, scale: 1.4 },
      ),
  ),

  tests: image(
    'tests',
    ({ sidebar }) =>
      headline('Know what to try by hand', 'left:100px;top:322px;width:520px') +
      sidebar(
        { tab: 'tests', feedback: said(), open: 'retry-ok' },
        { left: 740, top: 70, width: 760, height: 980 },
        { width: 475, height: 613, scale: 1.6 },
      ),
  ),

  send: image(
    'send',
    ({ tab }) =>
      headline('Send your comments to the agent', 'left:100px;top:322px;width:420px') +
      tab(
        { ...step, feedback: said(), sending: sending() },
        { left: 560, top: 70, width: 1000, height: 980 },
        { width: 769, height: 754, scale: 1.3 },
      ),
  ),

  replies: image(
    'replies',
    ({ tab }) =>
      headline('Get an answer to each comment', 'left:100px;top:82px') +
      tab(
        { ...step, view: 'comments', feedback: answered() },
        { left: 100, top: 220, width: 1400, height: 830 },
        { width: 1000, height: 593, scale: 1.4 },
      ),
  ),
}
