// Every state of the plugin's pages, built as static HTML from the real render functions in
// frontends/orca/ui/view.ts and frontends/orca/ui/menu.ts and the real shells in frontends/orca/ui/*.html, plus a page that shows every control
// of the stylesheets. `npm run preview` photographs them; the test renders them without a browser.
import { readFileSync } from 'node:fs'
import {
  menuFooterHtml,
  menuListHtml,
  menuNoteHtml,
  menuTopHtml,
  type MenuGroup,
} from '../../ui/menu'
import { foldHtml, statusTag } from '../../ui/panes'
import * as v from '../../ui/view'
import { fill, sidebarStates, swap, tabStates } from './tab'

export type Page = {
  name: string
  width: number
  height: number
  /** A string the page's markup must contain: the element the state exists to show. */
  key: string
  html: string
  /** Pixels the page is scrolled down when shot. */
  scroll?: number
}

const ui = (file: string) => readFileSync(new URL(`../../ui/${file}`, import.meta.url), 'utf8')

// Orca's theme variables. Orca passes these to a plugin's frames; the stand-in values are the
// `:root` (light) and `.dark` blocks of Orca's renderer stylesheet (--background, --foreground,
// --muted-foreground, --border, --ring, --primary, --primary-foreground). Compare them with
// those blocks when Orca's theme changes. The CSS fallbacks (--fb-*) apply only outside Orca.
const THEME =
  '<style>html.dark{--orca-background:#0a0a0a;--orca-foreground:#f0f0f0;--orca-muted-foreground:#acacac;--orca-border:#ffffff12;--orca-ring:#737373;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717}html.light{--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-muted-foreground:#696969;--orca-border:#e5e5e5;--orca-ring:#a1a1a1;--orca-primary:#171717;--orca-primary-foreground:#fafafa}</style>'

/** Focuses the element the body's `data-focus` selects, so the shot shows its ring. */
const FOCUS_SCRIPT = `<script>addEventListener('load',()=>{const at=document.body.dataset.focus;if(at)document.querySelector(at).focus({focusVisible:true})})</script>`

const options: MenuGroup[] = [
  {
    label: 'Recent',
    items: [
      { value: 'a', label: 'Current option', detail: 'A second, muted line', icon: v.ICON.file },
      { value: 'b', label: 'Another option', badge: 'New', icon: v.ICON.chat },
      { value: 'c', label: 'Disabled option', disabled: true, icon: v.ICON.terminal },
    ],
  },
]

/** A menu as frontends/orca/ui/menu.ts draws it, laid out in the flow of the page. */
const menu = () =>
  `<div class="menu-pop" style="position:static;width:280px">${menuListHtml('m', { label: 'Options', groups: options, current: 'a' }, 1)}${menuFooterHtml(
    {
      label: 'Open in',
      value: 'one',
      set: () => {},
      options: [
        { value: 'one', label: 'One', icon: v.ICON.chat },
        { value: 'two', label: 'Two' },
        { value: 'three', label: 'Off', disabled: true },
      ],
    },
  )}${menuNoteHtml('A note under the menu.')}</div>`

/** The same as wide as its button, with a part over the list. */
const wideMenu = () => {
  const items = [
    {
      value: 'a',
      label: 'Current option, with a name that wraps',
      text: 'A muted text that is never cut, with <code>code</code> in it.',
      tail: '<span class="flow-done"><span>1/2</span></span>',
      icon: v.ICON.file,
    },
    { value: 'b', label: 'Another option', tail: '0/2', icon: v.ICON.chat },
  ]
  return `<div class="menu-pop" style="position:static;width:280px">${menuTopHtml('Over the list')}${menuListHtml('w', { label: 'Wide', groups: [{ items }], current: 'a', wide: true }, 1)}</div>`
}

const iconButtons = Object.values(v.ICON)
  .map(
    (icon) =>
      `<button class="icon-btn" type="button" aria-label="Icon" style="display:inline-grid">${icon}</button>`,
  )
  .join('')

/** Every control of theme.css and controls.css (frontends/orca/ui/), one block each. */
const controls = () =>
  [
    `<header class="head"><h1 class="head-title">${v.ICON.file}Controls</h1><div class="head-actions"><button class="picker" type="button" aria-haspopup="listbox" aria-expanded="false"><span class="picker-label">Picker</span>${v.ICON.chevron}</button><button class="icon-btn" type="button" aria-label="Search" aria-pressed="true">${v.ICON.search}</button><button class="icon-btn sm" type="button" aria-label="Close">${v.ICON.close}</button><button class="icon-btn" type="button" aria-label="Refresh" disabled>${v.ICON.refresh}</button></div></header>`,
    `<p><button id="focused" class="btn primary" type="button">${v.ICON.check}<span>Primary</span></button> <button class="btn success" type="button"><span>Success</span></button> <button class="btn ghost" type="button"><span>Ghost</span></button> <button class="btn outline" type="button"><span>Outline</span></button> <button class="link-btn" type="button">Link</button></p>`,
    `<p><button class="btn primary" type="button" disabled><span>Primary</span></button> <button class="btn success" type="button" disabled><span>Success</span></button> <button class="btn ghost" type="button" disabled><span>Ghost</span></button> <button class="btn outline" type="button" disabled><span class="spinner"></span><span>Outline</span></button></p>`,
    `<div>${iconButtons}</div>`,
    `<p>${['New', 'Changed', 'Removed', 'Outdated', 'Sent', 'Replied', 'Fixed', 'Question'].map((t) => `<span class="tag is-${t.toLowerCase()}">${t}</span>`).join(' ')}</p>`,
    `<p>${(['no', 'part', 'yes'] as const).map((is) => v.checkHtml(is, `Check: ${is}`, '')).join(' ')}</p>`,
    `<label class="search">${v.ICON.search}<input type="search" placeholder="Search" aria-label="Search" /><kbd>/</kbd></label>`,
    `<label class="search">${v.ICON.search}<input type="search" value="Typed text" aria-label="Search" /></label>`,
    `<div><label class="label" for="f1">Field <span class="n">optional</span></label><div class="field"><textarea class="input" id="f1" rows="2" placeholder="Placeholder"></textarea></div></div>`,
    `<div class="field"><textarea class="input" aria-label="Read only" rows="2" readonly>Read only text</textarea></div>`,
    `<p><span class="hint"><span class="nw"><kbd>Enter</kbd> to confirm<span class="sep" aria-hidden="true">·</span></span><span class="nw"><kbd>Esc</kbd> to cancel</span></span></p>`,
    `<div class="toolbar"><div class="tabs" role="tablist" aria-label="Show"><button class="tab" type="button" role="tab" aria-selected="true"><span>Selected</span><span class="n">3</span></button><button class="tab" type="button" role="tab" aria-selected="false"><span>Other</span><span class="n">0</span></button></div></div>`,
    `<p><label class="toggle"><input type="checkbox" /><span class="toggle-track" aria-hidden="true"></span><span class="toggle-name">Off</span></label> <label class="toggle"><input type="checkbox" checked /><span class="toggle-track" aria-hidden="true"></span><span class="toggle-name">On</span></label> <label class="toggle"><input type="checkbox" disabled /><span class="toggle-track" aria-hidden="true"></span><span class="toggle-name">Disabled</span></label> <button class="switch" type="button" role="switch" aria-checked="false" aria-label="Off"></button> <button class="switch" type="button" role="switch" aria-checked="true" aria-label="On"></button> <button class="switch" type="button" role="switch" aria-checked="false" aria-label="Disabled" disabled></button></p>`,
    menu(),
    wideMenu(),
    `<div class="divider" role="separator" aria-orientation="horizontal" aria-label="Height" aria-valuenow="50" tabindex="0"><i></i></div>`,
    `<div class="dialog-box"><div class="dlg-head"><h2 class="dlg-title">Dialog</h2></div><div class="dlg-body"><p class="dlg-text">What the dialog asks.</p>${v.errorHtml('An error in a dialog.', 'dismiss')}</div><div class="dlg-foot"><span class="hint"><kbd>Esc</kbd> to cancel</span><span class="dlg-actions"><button class="btn ghost" type="button"><span>Cancel</span></button><button class="btn primary" type="button"><span>Confirm</span></button></span></div></div>`,
    `<div class="folds"><div>${foldHtml('', true, '', 'Open line', '')}<div class="fold-body"><p>What it opens.</p></div></div><div>${foldHtml('', false, '', 'Folded line', statusTag('covered', v.ICON.checkCircle, 'Status'))}</div></div>`,
    v.errorHtml('Something failed.', 'retry'),
    `<div class="empty">${v.ICON.inbox}<p class="empty-title">Nothing here</p><p class="empty-sub">A second line about it.</p><button class="btn outline" type="button"><span>Action</span></button></div>`,
    v.skeletonHtml('Loading'),
  ].join('')

/** The markup of a page's shell in the dark theme, with its icons and without its script. `uiUrl` is the
 *  folder of the stylesheets it links. */
export const shellOf = (uiUrl: string) => (name: 'sidebar' | 'review') =>
  ui(`${name}.html`)
    .replace('<html lang="en">', '<html lang="en" class="dark">')
    .replace(/href="\.\/([\w-]+\.css)"/g, (_, file: string) => `href="${uiUrl}/${file}"`)
    .replace('</head>', () => `${THEME}</head>`)
    .replace(/<script type="module"[^>]*><\/script>/, '')
    .replace(/<span data-icon="(\w+)"><\/span>/g, (_, k: keyof typeof v.ICON) => v.ICON[k])

export function renderPages(uiUrl: string): Page[] {
  const shell = shellOf(uiUrl)

  const blank = shell('sidebar').replace(
    /<main class="app"[^>]*>[\s\S]*<\/main>/,
    () => '<main id="controls" class="app" style="display:grid;gap:16px"></main>',
  )
  const pages: Page[] = [
    { name: 'sidebar', width: 320, height: 320, key: 'id="open-tab"', html: shell('sidebar') },
    {
      name: 'sidebar-error',
      width: 320,
      height: 320,
      key: 'role="alert"',
      html: fill(
        shell('sidebar'),
        'error-slot',
        v.errorHtml('Reviews are local only: this workspace is on another host', 'dismiss'),
      ),
    },
    ...sidebarStates(shell('sidebar')),
    ...tabStates(shell('review')),
    {
      name: 'controls',
      width: 480,
      height: 1880,
      key: 'class="menu-pop"',
      html: swap(
        fill(blank, 'controls', controls()),
        '<body class="surface-sidebar"',
        '<body class="surface-sidebar" data-focus="#focused"',
      ),
    },
  ]
  return pages
    .map((p) => ({ ...p, html: swap(p.html, '</body>', `${FOCUS_SCRIPT}</body>`) }))
    .flatMap((p) => [
      p,
      { ...p, name: `${p.name}-light`, html: swap(p.html, 'class="dark"', 'class="light"') },
    ])
}
