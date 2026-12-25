# The page preview

`npm run preview [name]` builds every state of the sidebar and the tab from the real markup and stylesheets, shoots each one in the dark and the light theme (`-light`), and checks its layout, its icons and its contrast. The optional argument keeps the states whose name contains it.

The shots go to `.preview/`, which git ignores. [AGENTS.md](../../../../AGENTS.md#rules-for-every-change) says when to run it.

## The files

| File | Does |
|---|---|
| `pages.ts` | Builds the states: the list of all of them, the first load, an error, and `controls` |
| `tab.ts` | The states of a review, on both pages, from the stored review in `demo.json` |
| `classes.ts` | The states with the classes of a flow, from the demo's class graph in `classes.json` and flows of a real review in `flows.json` |
| `updating.ts` | The states of an update |
| `shoot.mjs` | Shoots them with Playwright core, over `register.mjs` and `hooks.mjs`, which load the TypeScript |
| `layout.ts`, `contrast.ts` | Measure each page and turn that into problem lines |

`../preview.sh` runs it, and `../chrome.sh` finds the browser: the one `PREVIEW_CHROME` names, then Playwright's headless shell, then `chromium` or Chrome on `PATH`.

A new state of a review goes into `tab.ts`, one with the classes of a flow into `classes.ts`, one of an update into `updating.ts`, and any other state or control into `pages.ts`.

## What it prints

Each shot's path is printed with that page's problems below it, then a line that counts them. The exit status is 1 when there is any.

| Checked | A problem is |
|---|---|
| Layout | Sideways scrolling, an element past the window's edge, or uneven insets around a vertical scroller |
| Icons | An icon whose middle is more than 0.5px from the middle of the capitals of the text beside it, or of its button when it is alone in one |
| Text contrast | What axe-core finds, or cannot measure |
| Other contrast | Icons, drawn marks, switches, pressed options, the focus ring and placeholders under 3:1, by measure |

An exception is listed with its reason in `layout.ts` or `contrast.ts`.

## The states

Most states of the sidebar are shot at 280, 440 and 600px wide, and those of the tab also in narrow windows.

| Name | Shows |
|---|---|
| `sidebar`, `sidebar-error`, `-loading`, `-empty`, `-opening-*`, `-open-error`, `-focus` | The first load, errors, no reviews, the tab opening, the focus |
| `sidebar-list-*`, `sidebar-new-elsewhere` | The list of reviews with New, changed code, each agent state, requests being written or ended, long texts and repository names; the dot on the back arrow |
| `sidebar-new-*` | The New review dialog, its branch and repository menus and receipts |
| `sidebar-new-commits*` | The range of commits in it: empty, counted, counting, nothing in it, a wrong ref, long names, its menus |
| `sidebar-finish-*`, `sidebar-finished-*`, `sidebar-delete-*` | A review's menu, the Undo notice, the finished reviews, a finished one, the question before a deletion with and without its warning |
| `sidebar-overview-*`, `sidebar-repo-*` | The requirements folded and open, the review's id just copied, the repository's name on an open review |
| `sidebar-flows-*`, `sidebar-long-*`, `sidebar-short-*`, `sidebar-left-out*` | The flows, long content, short windows, lines in no flow |
| `sidebar-flow-menu-*`, `sidebar-flow-pick-focus-*` | The menu of the flows: eight flows and the lines in none, long names and texts, a short window |
| `sidebar-split-*`, `sidebar-divider-focus-*` | The divider at both ends of its way |
| `sidebar-room-*` | 403 by 948px with eight flows and the strip of changed code |
| `sidebar-zoomed-*`, `-fitted-*`, `-scrolled-*`, `sidebar-labels-*` | A chart zoomed, fitted and scrolled to a step; long labels on a skip, a loop, a diagonal line and branches |
| `sidebar-classes-*` | The classes of a flow: tests off and on, the largest flow, each kind of class and line, long lists and names, the place the reader went to, a removed class, a file with several boxes, a box pointed at, the focus, short windows, a finished review, lines in no flow, and each reason to have nothing to draw |
| `sidebar-tests-*` | The Tests tab: a test open, all folded, a note that is not saved, commands to copy, replies to a failed test |
| `sidebar-skill-*` | The switch of the skill for agents |
| `review-*` | The tab: empty, every review finished, the review deleted, loading, errors, code, lines in no flow, the panel closed, focus, long content, narrow windows, the line of a class |
| `review-comment*`, `review-composer*`, `review-selected*`, `review-editing`, `review-delete`, `review-save-failed` | Comments under their lines and being written, selected lines, the Comments view |
| `review-replies*` | Replies of each status, to an earlier version, long, under a comment being edited, in the Comments view and the outdated dialog |
| `review-send-*`, `review-sent-*`, `review-agent-*` | The send dialog and its receipts, what was sent, the agent's state, a prompt from an HTML page |
| `review-changed*`, `review-refresh*`, `*-outdated*` | The strip of changed code, refreshing and failed; outdated comments and steps with their dialog |
| `*-mark*`, `*-ranges-*` | Reviewed marks, and the checks of ranges: none, some and all done, a save that failed, the focus, many ranges and long paths, a finished review, an outdated step |
| `*-update-*` | Asking for an update on both pages: the strip in each state, the dialog and its picker |
| `code-colors` | Every syntax color on every fill of a row |
| `controls` | Every control of `theme.css` and `controls.css` |

## The images of the README

`npm run store-images [name]` draws `images/<name>.webp` (1600x1000), which the README and the plugin's page in Orca show, from the same pages over the demo review. It also draws the plugin's icon, `images/icon.png` (256x256), from the panel's icon in the manifest. `../store-images.sh` runs it. In `../store-images/`, `frames.ts` has one frame for each image and `shoot.mjs` shoots them; `tests/frames.test.ts` keeps them in step with the manifest and the README.

Run it after a change to a page that the images show, look at them, and commit them. It needs ImageMagick's `convert` with WebP support. A new image needs a frame in `frames.ts`, an entry in the manifest, and its line in the README with the manifest's alt text.
