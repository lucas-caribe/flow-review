# Flow Review plugin: first version

An Orca plugin for reviewing a change by the runtime flows it touches. An agent writes the review, you read it in a tab, and your comments go back to an agent without copy and paste.

It is a product of its own. It starts from the code of Hercilio's `flow-review` skill (MIT, his copyright notice is kept) but shares no viewer, file format or release with it.

## Included

- **Review tab:** a full tab, opened from the sidebar the way Agent Kanban opens its board. Two views switch the whole tab: **Code** (the file list and the diff at full width) and **Comments** (every line comment and the overall note). Comments also show under their lines in the code. A line above the code names the selected flow and step, with a menu of the flows and buttons for the previous and next step, so a flow can be read with the sidebar closed. The tab's header shows the review's title. With no review picked, the tab shows the newest one and stays on it.
- **Sidebar:** three tabs. **Overview** has the summary of what was built, the requirement coverage and the lines in no flow. Each requirement is a line that folds open: the missing ones come first, then the partial ones, and both start open; **Flows** has the selected flow on one line, with how much of it is reviewed, a picture of it and the selected step with its code references. That line opens a menu with the progress of the whole review, each flow with what it does and its progress, and the lines in no flow. A divider between the picture and the step is dragged, or moved with the arrow keys, to give one of them more room; a double click or Enter puts it back. A switch over the picture shows the flow's steps as a chart, or its classes: the classes and files that the steps point at, and how they connect. The picture is dragged to move it and scrolls with the wheel; Ctrl with the wheel or a pinch zooms it, and so do its buttons, one of which fits it to its space. Each box of the classes lists the functions that any step of the flow touches, and those of the selected step stand out: the box in the flow's color, its functions in bold. Boxes with no line to another come last, and tests show with a switch of their own, off at first. A click on a box or a function shows its code in the review tab, and each file has one check for its ranges; **Tests** has the manual tests, passed or failed with what happened, one open at a time: a pass opens the next one with no result. The sidebar starts on the list of the focused workspace's reviews, and with none it offers **New review**. Coming back to a workspace shows what was left there, the list or the review being read, with the picture of its flows and its height, until Orca restarts. A back arrow leads from a review to the list, which has **New review** and a button that opens the tab. A review saved while another is read does not take its place: it is marked **New** in the list and the back arrow gets a dot.
- **Finish and delete:** a review's `⋯` button in the list or a right-click on its row, and the same button on an open review, have **Finish** and **Delete**. Finish takes the review out of the list at once and offers **Undo**. A finished review keeps the code it was finished with: it says nothing of later changes and offers no Refresh or Update. **Finished** at the end of the list opens the finished reviews, which can be read, reopened and deleted. A review an agent updates comes back to the list as new. Delete asks first: it names the review, counts the comments and test results that go with it, and warns while an agent is at work on it. Agents can finish and reopen a review when asked, never delete one.
- **Ids:** each review has a short id to say to an agent, like `fr-12`. The number counts over all reviews and is never used again. It starts the muted line of a review's row, in the list and among the finished ones, and sits under the title of an open review in the sidebar, where a press copies it.
- **Several repositories:** a workspace can hold or link to more repositories than its own, as one folder with a backend, a frontend and a shared package does. Its list holds the reviews of all of them, and a review of one that is not the workspace's own names it in the list and when open. The agents and the selection stay the workspace's.
- **Reviewed marks:** each range of a step, a run of its lines in a file, has a check: on its heading in the code, with its lines, and in the list of ranges under the selected step, where a click on a range goes to its code. `v` checks the range in view and goes to the next one that is not reviewed. A step is reviewed when all its ranges are, and marking the step, with its button or `r`, checks them all. Steps that show the same change share its check. A file has a check in the file list and above its code, for the selected step's ranges in it, else the flow's, else all of the file's; it shows when only a part is done. The chart shows a check on a reviewed step, a bar shows how many steps are done, for each flow and for the whole review, and the review's count has its ranges too. A mark counts until its own code changes. Lines in no flow have no check.
- **One selection for both:** a review, flow, step or reference chosen in the sidebar or the tab shows in the other. Picking a review in the sidebar's list opens it in the sidebar only. Picking a step, by click, arrow or key, never opens the tab: an open tab follows. A double-click on a step, Enter on the selected one or a click on a reference opens it when it is not in view: the chart says so in its corner while a step is pointed at or has the keyboard's focus, and shows there, as **Open tab** does, that the tab is opening until it has loaded. The tab has a **Show flows** button when the sidebar is not. The tab keeps to its own workspace; the sidebar follows the focused one.
- **Send to agent:** sends the comments, failed tests and overall note to an open chat of the review's workspace or to a new agent, after a preview of what the agent reads. The chat that wrote the review is picked first. A second send holds what is new or edited, with a switch to send everything, and what went is marked "Sent". Nothing is typed into an agent that already runs in a terminal.
- **Light and dark themes**, with text at WCAG 2.2 AA contrast in both.

## Built on Orca

The plugin uses what Orca offers before building its own. Being part of Orca is its main advantage over a standalone page.

- **Open in Orca:** a step, comment or diff line opens the real file in Orca's editor at that line.
- **Sidebar panel:** the flows and charts sit in Orca's own sidebar, beside the tab or on the other side of the window, at the width you give it.
- **Editor font:** the diff uses the font, size and line height set in Orca's editor, and follows changes to them.
- **Live agent status:** the pages show whether the agent is writing the review, working through the comments or waiting on you. The state of the agent the comments went to sits in the tab's header, also when it has finished or is closed, and leads to an agent in a terminal. Orca offers no way to bring a chat into view.
- **Notifications:** a desktop notification when a review is ready, and when the agent finishes the comments it was sent.

Orca has no plugin access to its own diff view: a plugin cannot embed it or add comments to it, and `orca file diff` covers only staged or unstaged changes. The tab therefore draws its own diff.

## Left out

- A status bar item, fixing comments in a separate workspace, and scheduled reviews.
- Posting to GitHub, and reviewing a pull request that is not checked out.
- Reviews that start or are finished on their own.
- Agent runs hidden inside the plugin: every review is written in a chat or terminal you can see.
- The standalone HTML page.

## Visual style

The pages look like Agent Kanban's, which follows Orca's own interface. `ui/app.css` in the Agent Kanban repo is the reference; `viewer.html` is not one for looks.

- **Colors** come from Orca's theme variables (`--orca-*`), with light and dark fallbacks. Diff, code and flow step colors are added to that palette, not taken from the VS Code look of `viewer.html`.
- **Type** is Geist, and Geist Mono for code.
- **Controls** match Agent Kanban's: buttons, menus, dialogs, fields, borders, corner radius, spacing, hover states and focus rings.
- **Icons** are the same line icons, with no emoji in the interface or on flows.

## Starting a review

Two ways, one skill:

- Ask an agent in a chat.
- Press **New review**, pick the repository when the workspace has several, then uncommitted changes or a base branch, and send the prompt to a chat or a new agent.

The branch menu lists a local branch and its remote one while they differ. The default is the up-to-date one: the remote when the local branch is behind it or has diverged from it.

The skill is `orca-flow-review`, so it can sit beside Hercilio's `flow-review`. A card in the sidebar offers to turn it on; until then nothing is written in the skills folders. A switch in the sidebar's footer turns it on and off after that.

The agent reads the diff, writes the review as JSON and runs `flow-review save`. The command checks every code reference, reports the changed lines no flow covers, and stores the review. The open tab and the sidebar then update.

## Where reviews live

- Reviews are kept in `~/.local/share/flow-review`, outside the repos. Each one holds its flows, its own copy of the diff, and the comments, test results and reviewed marks.
- Orca opens tabs only on files inside a workspace, so the tab opens on a small placeholder, `.flow-review/Flow Review`, which keeps itself out of git.
- An answer from the worker to a page is capped at 1 MiB, so the tab loads the diff file by file, and a large file in parts.

## When the code changes

- A review keeps showing the diff it was written for. While the code differs, a strip under the tab's header says "The code has changed since this review." and has the **Refresh** button. An open review in the sidebar has the same line.
- **Refresh** loads the new diff and finds each comment by its code, not its row. The reader's place and what they are typing stay. When it fails, the strip says why and the review stays as it was.
- A review of uncommitted changes keeps comparing with the commit it started from, also after they are committed. A review against a branch follows the point where the work left the branch.
- A comment whose code is gone, or matches several places equally well, is marked "outdated" and keeps its original lines. It is never moved on a guess or dropped, and later refreshes look for it again.
- Outdated comments are never shown under a line. A file with any has a button in its header ("2 outdated") that opens them in a dialog, each with its original lines and with Edit and Delete. The Comments view lists them among the others, also those of files that left the diff.
- Flow steps are marked "outdated" the same way, until an agent updates the review or the code comes back. An outdated reference shows its former lines and leads nowhere.
- A step stays reviewed when none of its own code changed. An agent's update keeps comments, test results and marks by the same rules.
- **Update review**, on both pages, asks an agent to bring the flows and texts to the present code. It is there while the code differs, and after a Refresh until an agent saved the review for that code; the line then says how many steps are outdated and how many changed lines are in no flow. It opens the picker of **New review**, with the chat that wrote the review first when it is open.
- The agent works from a list of what the changed code touches and leaves the rest of the review as it was.
- While the agent works, the line and a row of the list show its state, and a review takes no second update. When it finishes with nothing saved, both say that the review was not updated, with **Dismiss**, and the update can be asked for again.
- A notification says when an update that was asked for is saved. It never takes the place of the review being read. A finished review comes back to the list with it, and deleting a review ends its update, which the confirmation says.

## What carries over

| From | What |
| --- | --- |
| `viewer.html` | What each view holds and how it behaves, chart drawing, code highlighting and the prompt's wording, ported to TypeScript. The look and saving are redone. |
| `build.py` | Diff parsing, reference checks and coverage, still Python with the standard library only. |
| Agent Kanban | The visual style, fonts and icons, Send to agent, the launcher and skill installer, answers in parts, the tab placeholder, the preview checks for layout and contrast, CI and releases. The code is copied, not shared as a package. |
