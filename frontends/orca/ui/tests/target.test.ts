// The picker of an agent and the receipt of a prompt (frontends/orca/ui/target.ts).
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import type { Sent, Target, TargetsResult } from '../../src/protocol'
import * as worker from '../../src/send'
import {
  choiceOf,
  EXTRA_MAX,
  extraHtml,
  needsReading,
  picked,
  pickerHtml,
  pickerMenu,
  pickerOf,
  receiptHtml,
  TERMINALS_NOTE,
} from '../target'

const chat = (id: string, more: Partial<Extract<Target, { kind: 'chat' }>> = {}): Target => ({
  kind: 'chat',
  key: `chat ${id}`,
  sessionId: id,
  label: `Chat ${id}`,
  agent: 'claude',
  state: 'idle',
  workspaceId: 'folder:here',
  workspace: 'here',
  ...more,
})
const fresh = (agent: string): Target =>
  ({ kind: 'new', key: `new ${agent}`, agent, agentName: agent, label: `New ${agent}` }) as Target
const got = (targets: Target[], more: Partial<TargetsResult> = {}): TargetsResult => ({
  targets,
  agent: null,
  surface: 'chat',
  canChat: true,
  terminals: false,
  chatError: null,
  ...more,
})
const set = { pick: () => {}, surface: () => {} }

test('the chat that wrote the review is picked, else the new agent used last, and a choice stays', () => {
  const all = [chat('a'), chat('b', { wrote: true }), fresh('claude'), fresh('codex')]
  assert.equal(pickerOf(got(all)).choice, 'chat b')
  const none = [chat('a'), fresh('claude'), fresh('codex')]
  assert.equal(pickerOf(got(none, { agent: 'codex' })).choice, 'new codex')
  assert.equal(pickerOf(got(none, { agent: 'gone' })).choice, 'new claude')
  const was = { ...pickerOf(got(all)), choice: 'chat a', surface: 'terminal' as const }
  assert.equal(pickerOf(got(all), was).choice, 'chat a')
  assert.equal(pickerOf(got(all), was).surface, 'terminal')
  assert.equal(pickerOf(got([fresh('claude')]), was).choice, 'new claude')
  assert.equal(picked(pickerOf(got([]))), undefined)
  assert.equal(pickerOf(got(all, { canChat: false })).surface, 'terminal')
})

test('the request names a chat by its session, and a new agent with where it opens', () => {
  const p = pickerOf(got([chat('a'), fresh('claude')]))
  assert.deepEqual(choiceOf(p, p.targets[0]), { target: { kind: 'chat', sessionId: 'a' } })
  assert.deepEqual(choiceOf(p, p.targets[1]), {
    target: { kind: 'new', agent: 'claude' },
    surface: 'chat',
  })
})

test('the menu says why a running terminal agent is not in it', () => {
  const targets = [chat('a'), fresh('claude')]
  assert.equal(pickerMenu(pickerOf(got(targets, { terminals: true })), set).note, TERMINALS_NOTE)
  assert.equal(pickerMenu(pickerOf(got(targets)), set).note, undefined)
  const menu = pickerMenu(pickerOf(got(targets, { chatError: 'no answer' })), set)
  assert.match(menu.note!, /could not be read: no answer/)
  assert.deepEqual(
    menu.groups!.map((g) => g.label),
    ['Open chats', 'New agent'],
  )
})

test("names from Orca are escaped, and the field's limit is the worker's", () => {
  const bad = '<img src=x onerror=1>'
  const target = chat('a', { label: bad })
  assert.ok(!pickerHtml(pickerOf(got([target])), 'm', false).includes('<img'))
  const sent = {
    changed: false,
    target,
    delivery: 'delivered',
    surface: 'chat',
    why: bad,
    note: bad,
  } as unknown as Sent
  assert.ok(!receiptHtml(sent).includes('<img'))
  assert.equal(EXTRA_MAX, worker.EXTRA_MAX)
  assert.ok(extraHtml().includes(`maxlength="${EXTRA_MAX}"`))
})

test('a receipt says what is known, and only a plain one needs no reading', () => {
  const of = (delivery: string, more: object = {}) =>
    ({
      changed: false,
      target: chat('a'),
      delivery,
      surface: 'chat',
      why: '',
      note: '',
      ...more,
    }) as unknown as Sent
  assert.match(receiptHtml(of('delivered')), /Sent to Chat a/)
  const busy = of('delivered', { target: chat('a', { state: 'working' }) })
  assert.match(receiptHtml(busy), /Queued for Chat a.*after its turn/)
  assert.match(receiptHtml(of('unknown')), /is-warn.*may have reached Chat a/)
  assert.match(
    receiptHtml(of('not-delivered', { target: fresh('claude') })),
    /without the prompt.*nothing counts as sent/,
  )
  assert.deepEqual(
    ['delivered', 'pending', 'unconfirmed', 'unknown', 'not-delivered'].map((d) =>
      needsReading(of(d)),
    ),
    [false, false, true, true, true],
  )
  assert.equal(needsReading(of('delivered', { why: 'No chat' })), true)
})
