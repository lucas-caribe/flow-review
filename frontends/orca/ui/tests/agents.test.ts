// The sidebar's switch for the agent skill (frontends/orca/ui/agents.ts): its state over a stand-in worker, and what
// its card, footer and question hold.
import { assert, test } from 'orca/testing'
import type { AgentsState } from '../../src/protocol'
import { askHtml, cardHtml, createSwitch, footHtml, type Shown } from '../agents'

const UNASKED: AgentsState = { on: false, problem: null, asked: false }
const ON: AgentsState = { on: true, problem: null, asked: true }
const OFF: AgentsState = { ...ON, on: false }
const EDITED: AgentsState = { ...ON, edited: ['~/.claude/skills'] }

const shown = (agents: AgentsState | null, more: Partial<Shown> = {}): Shown => ({
  agents,
  busy: false,
  asking: false,
  error: '',
  ...more,
})

/** A switch whose worker gives `answers` in turn; an Error is a refusal. */
function mounted(...answers: (AgentsState | Error)[]) {
  const sent: unknown[] = []
  const drawn: Shown[] = []
  const it = createSwitch(
    async (name, input) => {
      sent.push([name, input])
      const next = answers.shift()!
      if (next instanceof Error) throw next
      return next
    },
    () => drawn.push({ ...it.now }),
  )
  return { it, sent, drawn }
}

test('the card shows until the user chooses; the footer always has the switch', () => {
  assert.match(
    cardHtml(shown(UNASKED)),
    /data-agents="on"><span>Turn on.*data-agents="later"><span>Not now/,
  )
  assert.match(footHtml(shown(UNASKED)), /aria-checked="false"/)
  for (const state of [null, ON, OFF]) assert.equal(cardHtml(shown(state)), '')
  assert.match(footHtml(shown(ON)), /aria-checked="true".*data-agents="off"/)
  assert.match(footHtml(shown(OFF)), /aria-checked="false".*data-agents="on"/)
  assert.equal(footHtml(shown(null)), '')
})

test('an error and a problem show once: in the card while it is there, else in the footer', () => {
  const failed = shown(UNASKED, { error: 'no <room>' })
  assert.match(cardHtml(failed), /no &lt;room&gt;/)
  assert.ok(!footHtml(failed).includes('room'))
  assert.match(footHtml(shown(OFF, { error: 'no <room>' })), /no &lt;room&gt;/)

  const problem = 'it is <blocked>'
  assert.match(cardHtml(shown({ ...UNASKED, problem })), /&lt;blocked&gt;/)
  assert.ok(!cardHtml(shown({ ...UNASKED, problem })).includes('Turn on<'))
  assert.ok(!footHtml(shown({ ...UNASKED, problem })).includes('blocked'))
  const foot = footHtml(shown({ ...OFF, problem }))
  assert.match(foot, /&lt;blocked&gt;/)
  assert.ok(!foot.includes('role="switch"'))
})

test('the footer names the copies out of reach and the agents left out', () => {
  const state = { ...ON, stranded: ['copy A', 'copy B'], gap: 'left out' }
  for (const text of ['copy A', 'copy B', 'left out', 'role="switch"'])
    assert.ok(footHtml(shown(state)).includes(text), text)
  // With no folder to write in, agents still read those copies: no card, and no "can't write".
  const stuck = shown({ ...UNASKED, problem: 'blocked', stranded: ['copy A'] })
  assert.equal(cardHtml(stuck), '')
  assert.ok(!footHtml(stuck).includes("can't"))
})

test('turning on and off asks the worker once at a time, with the controls off meanwhile', async () => {
  const { it, sent, drawn } = mounted(UNASKED, ON, OFF)
  await it.load()
  const press = it.set(true)
  assert.match(cardHtml(it.now), /data-agents="on" disabled/)
  await it.set(false)
  await press
  assert.deepEqual(it.now, shown(ON))
  await it.set(false)
  assert.deepEqual(it.now, shown(OFF))
  assert.deepEqual(sent, [
    ['review.agents', undefined],
    ['review.setAgents', { on: true }],
    ['review.setAgents', { on: false }],
  ])
  assert.equal(drawn.at(-1)!.busy, false)
})

test('turning off an edited copy asks first: Cancel keeps it, Turn off deletes it', async () => {
  const { it, sent } = mounted(EDITED, EDITED, EDITED, OFF)
  await it.load()
  assert.equal(askHtml(it.now), '')
  await it.set(false)
  assert.match(askHtml(it.now), /<code>~\/\.claude\/skills<\/code>/)
  it.keep()
  assert.deepEqual(it.now, shown(EDITED))
  await it.set(false)
  await it.set(false, true)
  assert.deepEqual(it.now, shown(OFF))
  assert.deepEqual(sent.at(-1), ['review.setAgents', { on: false, discard: true }])
})

test('a refusal shows its message and closes the question', async () => {
  const { it } = mounted(EDITED, EDITED, new Error('disk full'))
  await it.load()
  await it.set(false)
  await it.set(false, true)
  assert.deepEqual(it.now, shown(EDITED, { error: 'disk full' }))
})

test('a read that began before a change does not undo it', async () => {
  let answer: (state: AgentsState) => void = () => {}
  const it = createSwitch(
    () => new Promise((done) => (answer = done)),
    () => {},
  )
  const reading = it.load()
  it.changed(ON)
  answer(OFF)
  await reading
  assert.deepEqual(it.now, shown(ON))
})
