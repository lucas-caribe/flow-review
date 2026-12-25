# Visual style

How the sidebar and the review tab look. They follow Orca's own interface. The styles are in
`frontends/orca/ui/`; `frontends/html/viewer.html` is not a reference for looks.
`npm run preview` measures the layout, the icons and the contrast
([what it checks](../frontends/orca/scripts/preview/README.md)).

## The stylesheets

Both pages link every stylesheet, in this order. Of two rules that weigh the same the later one wins, so a rule that
overrides another goes in a stylesheet after it, and moving one can change the look with no error.

| File | Holds |
|---|---|
| `theme.css` | The look that the plugins share: the variables, the fonts, the resets, the common controls |
| `page.css` | The colors that only this plugin has, and what both pages have: the header, the bar over a pane, the strip of changed code |
| `controls.css` | This plugin's own controls and small parts |
| `board.css` | The list of reviews |
| `sidebar.css` | The sidebar: its frame and footer, the overview, the selected step, the tests |
| `chart.css` | The chart of a flow |
| `classes.css` | The class diagram |
| `review.css` | The review tab: its frame and header, the file list, the line of the step, the head of a file |
| `diff.css` | The code |
| `comments.css` | Comments, replies and quoted code |
| `dialogs.css` | What the dialogs hold, and the agent's state |
| `labels.css` | How a label and the icon beside it line up. It overrides the height that an icon has elsewhere, so it is last. |

## The theme

`theme.css` is one file in two repositories: this one, and Agent Kanban's as `ui/theme.css`, byte for byte the same.

- It holds what both plugins need, and names neither. What one of them has goes in its own stylesheets, `--card` too:
  each plugin defines its own.
- A change to it takes a pull request in each repository. `npm run theme:drift` compares it with the copy on the other
  one's `main`, and `npm run theme:drift -- <path>` with a local file. It fails with 1 when they differ, 2 when the other
  side has no copy, and 3 when one cannot be read. It is not part of `npm run check` or CI, since the first of the two
  pull requests always differs. The script, `frontends/orca/scripts/theme-drift.mjs`, is the same in both
  repositories: `package.json` gives it the two files.

## Variables

Colors come from Orca's theme variables (`--orca-*`), with light and dark fallbacks (`--fb-*`). Orca sets the
`light` or `dark` class on `<html>`. Rules use these variables, never a literal theme color, and `theme.css` and `page.css`
have their values.

| Variables | Use |
|---|---|
| `--bg`, `--fg`, `--fg-2` | The page, text, muted text. |
| `--frame` | What stays around the page: headers, the file list, the line of the step, step headings between code, footers, dialogs. |
| `--fg-3` | Icons and marks only, never text. |
| `--placeholder` | Placeholders only. |
| `--field`, `--field-border` | The fill (the page's own) and border of text fields and search boxes. |
| `--card`, `--card-head`, `--card-border` | The fill of cards: requirements, tests, comments, the list of reviews, the selected step; the band under a card's title; a card's border and the lines between its rows. |
| `--border`, `--border-strong` | Hairlines and boxes; an outlined control. |
| `--outline` | The outline of a box in the class diagram, at 3:1. |
| `--hover`, `--active`, `--well` | Hover fill, pressed or selected fill, a segmented control's track. |
| `--menu`, `--menu-border`, `--float-shadow` | Menus. |
| `--float`, `--float-hover`, `--float-border` | A control that floats over content. |
| `--primary`, `--primary-fg`, `--success`, `--danger` | The main button, a confirming button (white text), errors. |
| `--st-pending`, `--st-progress`, `--st-review`, `--st-blocked`, `--st-done`, `--st-note` | Status colors. [Color](#color) has what each says. |
| `--tone`, `--tint` | The color of one tag or notice; how much of a tone goes into a fill. |
| `--flow-1` to `--flow-8`, `--flow-none`, `--flow` | The flows' colors, given in order and reused after eight; lines in no flow; the color of the flow an element belongs to (class `flow-<n>`). |
| `--diff-add`, `--diff-del`, `--diff-*-fill`, `--diff-*-gutter` | Added and removed: marks and counts, a row's fill, its line numbers' fill. |
| `--step-tint` | How much of the flow's color goes over the fill of the selected step's rows. |
| `--code-keyword`, `--code-string`, `--code-comment`, `--code-variable`, `--code-number`, `--code-type`, `--code-function`, `--code-dim` | Syntax colors; the code outside the selected step. Each reaches 4.5:1 on every row fill and flow tint. |
| `--code-font`, `--code-size`, `--code-weight`, `--code-line`, `--code-ligatures`, `--code-features`, `--bar-line` | The code's font and row height, from the editor's settings; the height of a heading or fold between rows. |
| `--text-*`, `--space-*`, `--radius*` | Font sizes, by role; spacing, where `--space-<n>` is n steps of 4px; corners. |
| `--ring`, `--scrollbar`, `--font`, `--mono` | Focus ring, scrollbar width, fonts. |

## Separation

Parts are told apart by the layer they lie on, so a page needs few lines:

- The frame (`--frame`) is around the page (`--bg`), and cards (`--card`) lie on the page. A dialog is a piece of
  frame. The file's own line and the code are page.
- What is typed in, quoted or read as code goes back to `--bg`, inside a card or a dialog too. A selected tab and the
  selected file do the same on the frame, with a `--card-border` ring.
- A card that has a title and content has the title in a band (`--card-head`): a comment, an open requirement, an open
  test. Quoted code runs from edge to edge under the band.
- A part inside a card is indented by 12px. An agent's reply is a tinted box with a 3px edge, so it never reads as the
  reviewer's own words.
- A button that opens a menu has a border. Text that is only read has none.
- A notice (`.sent`, `.setup`, the strip of changed code in the sidebar) is tinted, with a 3px edge and no border, so it
  never looks like a card or a row.
- Titles of sections are 600 and larger than the titles in their cards.

## Color

A color has a meaning, always beside a text, an icon or a shape that says the same. Anything else is gray:

| Color | Says | Where |
|---|---|---|
| Violet, `--st-review` | From an agent | Replies, the Replied tag, the New badge, the offer of the skill. |
| Green, `--st-done` | Done, or new in the code | New, Fixed, Covered, Passed, Finished. |
| Amber, `--st-progress` | Asks for a look, or is going on | Outdated, Question, Partial, changed code, an agent at work. |
| Red, `--st-blocked` | Failed or gone | Missing, Failed, Removed, an agent that waits for the user. |
| Blue, `--st-note` | A fact | Changed, Sent. |
| Gray blue, `--st-pending` | Not meant for this change | A requirement marked Later. |
| The flow's, `--flow` | Belongs to this flow | Its picker, the edge of the step and of the line of the step, its lines in the code. |

A tag, a badge or a state sets only `--tone`: one rule in `controls.css` draws its fill, outline and text from it. A status
(`.status`) colors its icon and its name, and the edge of an open requirement or test.

## Type

The font is Geist, and Geist Mono (`--mono`) for code and paths, both from `frontends/orca/ui/fonts/`. Each size is a variable
of the theme, named by its role:

| Variable | Use |
|---|---|
| `--text-body` | The body, and titles over the parts of the Comments view. |
| `--text-title` | Titles in the sidebar header and over the sections of the overview. |
| `--text-heading` | Titles of the tab header and of dialogs. |
| `--text-control`, `--text-item` | Buttons, labels and notices; tabs, fields and menu items. |
| `--text-option` | The options of a segmented control, quoted code. |
| `--text-hint` | Hints, menu headers, details. |
| `--text-badge`, `--text-key` | Badges and tags; keys. |

Weights are 400 text, 500 controls, 600 titles.

## Spacing and corners

Spacing sits on a 4px grid: 0, `--space-hair`, or steps of 4px, `--space-<n>`. The content edge is `--space-3` in the
sidebar and `--space-5` in the tab. Bordered boxes pad their content `--space-2`, comments `--space-3`; an icon and its
label are `--space-2` apart, `--space-1` in segmented controls and label counts. Controls are 28px high, 32px for fields
and lone buttons, 24px for small icon buttons.

The corner radius is `--radius` on controls, `--radius-sm` on keys, small links and segmented options, `--radius-md` on
menu items, `--radius-lg` on cards, menus, field boxes and error boxes, `--radius-xl` on dialogs, and `--radius-full` on
switches and badges.

Every font size, spacing, inset and corner takes its variable. A plain number, such as a width that has to match another
part, has its reason in a comment right before it. `frontends/orca/ui/tests/spacing.test.ts` checks this in every
stylesheet.

## Controls

The focus ring is `box-shadow: 0 0 0 2px var(--ring)` on `:focus-visible`. A text field draws none of its own: the box
around it (`.search`, `.field`) takes the ring.

Reuse these: `.head`, `.head-title`, `.picker`; `.btn` (`primary`, `success`, `ghost`, `outline`),
`.link-btn`, `.icon-btn` (`sm`); `.search`, `.label`, `.field` with `.input`, `.hint` with `kbd`; `.tabs`, `.tab`;
`.toggle`, `.switch`; `.menu-seg` (a segmented control); `.tick` (a check that marks code as reviewed: none, part or all); `.folds` with `foldHtml` (a card of lines that fold open); `.bar-done` (a progress bar, with its numbers beside it); `.float` (icon buttons over content); `.divider` (a line that is dragged to share the height over and under it); `.target` (a field that opens a menu), `.send-text` (a text to be sent), `.agent-state`, `.sent`
(a notice or receipt); the menu (`frontends/orca/ui/menu.ts`), which can be as wide as its button, for texts that wrap (`wide`); `.dialog`; `.setup` (a card that offers something), `.foot`; `.empty`,
`.error`, `.sk`, `.spinner`. Hover fills with `--hover`; a pressed state fills with `--active`. Disabled
controls fade and stay legible.

## Icons

Icons are line icons on a 16px grid, stroke 1.4, in the current text color (`ICON` in `frontends/orca/ui/view.ts`). No emoji.

A row centers its icon and its label with `align-items: center`. Nothing nudges an icon. The letters are what a line box
holds off its middle: Chromium rounds the space over them down, so the rest lies under them. One rule cuts
a label's box to its capitals (`text-box`) and gives it the same space over and under them, with no change of its
height. A label beside an icon has an element of its own, since loose text in a flex row cannot be cut, and its selector
is in that rule: in `theme.css` for the common controls, in `labels.css` for the rest. An icon beside a text that can wrap is as high as a line (`1lh`) and starts with the first one. The
exceptions are `OFF_CENTER` in `frontends/orca/scripts/preview/layout.ts`, each with its reason.

## Contrast

Contrast meets WCAG 2.2 AA in both themes: 4.5:1 for text (3:1 at 24px, or 18.66px bold), 3:1 for icons that carry
meaning, marks that show a state and focus rings. Placeholders stay lighter than typed text, at 3:1 or more on
`--field`. A field's border takes `--field-border`, which may stay under 3:1, since a label, placeholder, icon or button
identifies the field. Disabled controls are exempt.
