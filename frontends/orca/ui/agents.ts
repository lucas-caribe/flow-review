// The sidebar's switch for the skill that teaches agents to write reviews (frontends/orca/src/agents.ts): its state,
// asked of the worker, and its markup. The card offers it until the user chooses; after that the
// footer's switch does.
import type { AgentsState, SetAgentsInput } from '../src/protocol'
import { messageOf, type Ask } from './session'
import { esc, ICON } from './view'

export type Shown = {
  /** Null until the worker answers. */
  agents: AgentsState | null
  busy: boolean
  /** Turning off found a copy the user edited, and waits for their answer. */
  asking: boolean
  error: string
}

export function createSwitch(ask: Ask, draw: () => void) {
  const now: Shown = { agents: null, busy: false, asking: false, error: '' }
  // Counts the answers that are newer than a read under way.
  let turn = 0
  return {
    now,
    async load(): Promise<void> {
      const mine = turn
      try {
        const got = (await ask('review.agents')) as AgentsState
        if (mine !== turn) return
        now.agents = got
        now.error = ''
      } catch (e) {
        if (mine !== turn) return
        now.error = messageOf(e)
      }
      draw()
    },
    /** The worker's word that the skill changed. */
    changed(agents: AgentsState): void {
      turn++
      now.agents = agents
      now.error = ''
      draw()
    },
    /** Turns the skill on or off. Off with an edited copy changes nothing and asks first;
     * `discard` deletes that copy too. */
    async set(on: boolean, discard = false): Promise<void> {
      if (now.busy) return
      turn++
      Object.assign(now, { busy: true, error: '' })
      draw()
      try {
        const input: SetAgentsInput = discard ? { on, discard } : { on }
        now.agents = (await ask('review.setAgents', input)) as AgentsState
        now.asking = !on && !discard && !!now.agents.edited
      } catch (e) {
        now.error = messageOf(e)
        now.asking = false
      }
      now.busy = false
      draw()
    },
    /** Keeps the edited copy: the skill stays on. */
    keep(): void {
      if (now.busy) return
      now.asking = false
      draw()
    },
  }
}

const DIRS = ['~/.claude/skills', '~/.agents/skills']
const WHAT = `The skill orca-flow-review, in ${DIRS[0]} for Claude Code and in ${DIRS[1]} for Codex, Gemini CLI and other agents that read skills. With it, an agent writes a review when you ask for one, updates it, and works through your comments.`

/** Whether the card shows: agents do not have the skill and the user has not chosen. Not when no
 * folder can take it while agents still read a copy out of reach: the footer names that copy. */
export const cardShown = ({ agents }: Shown): boolean =>
  !!agents && !agents.on && !agents.asked && !(agents.problem && agents.stranded?.length)

/** The card that offers the skill. A problem takes the place of Turn on. */
export function cardHtml(s: Shown): string {
  if (!s.agents || !cardShown(s)) return ''
  const off = s.busy ? ' disabled' : ''
  const turnOn = s.agents.problem
    ? `<p class="setup-problem">${esc(s.agents.problem)}</p>`
    : `<button class="btn primary" type="button" data-agents="on"${off}><span>Turn on</span></button>`
  const failed = s.error ? `<p class="setup-error" role="alert">${esc(s.error)}</p>` : ''
  return `<section class="setup" aria-labelledby="setup-title"><h2 class="setup-title" id="setup-title">Let agents write reviews</h2><p class="setup-text">Ask an agent for a flow review of your changes, and it shows here. Turning this on writes one skill, <code>orca-flow-review</code>, in <code>${DIRS[0]}</code> and <code>${DIRS[1]}</code>. The switch at the bottom removes it.</p>${failed}<div class="setup-actions">${turnOn}<button class="btn ghost" type="button" data-agents="later"${off}><span>Not now</span></button></div></section>`
}

/** The footer: whether agents can write reviews, with the switch, then each copy the switch cannot
 * reach and the agents left out. Without a folder to write in there is no switch: the reason shows. */
export function footHtml(s: Shown): string {
  const { agents } = s
  const failed =
    s.error && !cardShown(s) ? `<p class="foot-error" role="alert">${esc(s.error)}</p>` : ''
  if (!agents) return failed
  const line = (body: string, on: boolean) =>
    `<div class="foot-agents${on ? '' : ' is-off'}">${ICON.agent}${body}</div>`
  const more = [...(agents.stranded ?? []), ...(agents.gap ? [agents.gap] : [])]
  let head: string
  if (agents.problem) {
    // The card, while it shows, gives the reason.
    const text =
      more.shift() ??
      (cardShown(s)
        ? "Agents can't write reviews yet"
        : `Agents can't write reviews: ${agents.problem}`)
    head = line(`<span class="foot-agents-text">${esc(text)}</span>`, false)
  } else {
    const text = agents.on ? 'Agents can write reviews' : "Agents can't write reviews yet"
    const tip = agents.on ? 'Removes the skill' : 'Adds the skill'
    head = line(
      `<span class="foot-agents-text" id="foot-agents-text" title="${esc(WHAT)}">${text}</span><button class="switch" type="button" role="switch" aria-checked="${agents.on}" aria-labelledby="foot-agents-text" data-agents="${agents.on ? 'off' : 'on'}" title="${tip}"${s.busy ? ' disabled' : ''}></button>`,
      agents.on,
    )
  }
  return head + more.map((t) => `<p class="foot-gap">${esc(t)}</p>`).join('') + failed
}

/** The question before turning off a skill the user edited. */
export function askHtml({ agents, asking, busy }: Shown): string {
  if (!asking) return ''
  const off = busy ? ' disabled' : ''
  const where = (agents?.edited ?? []).map((d) => `<code>${esc(d)}</code>`).join(' and ')
  return `<div class="dlg-head"><h2 class="dlg-title" id="dialog-title">Turn off the agent skill?</h2></div><div class="dlg-body"><p class="dlg-text">You edited the skill in ${where}. Turning it off deletes your changes.</p></div><div class="dlg-foot"><span class="dlg-actions"><button class="btn ghost" type="button" data-agents="keep"${off}><span>Cancel</span></button><button class="btn primary" type="button" data-agents="discard"${off}><span>Turn off</span></button></span></div>`
}
