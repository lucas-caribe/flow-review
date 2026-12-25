// The replies under a comment and a failed test (frontends/orca/ui/replies.ts).
import { assert, test } from 'orca/testing'
import type { Reply, Send } from '../../src/protocol'
import { repliesHtml } from '../replies'

const NOW = new Date('2026-01-31T12:00:00.000Z')
const LAST = '2026-01-31T09:00:00.000Z'
const send = (id: string, to: Send['to']): Send => ({
  id,
  at: LAST,
  outcome: 'delivered',
  to,
  comments: {},
  tests: {},
})
const reply = (more: Partial<Reply> & object): Reply =>
  ({ comment: 'c1', of: LAST, status: 'fixed', text: 'Done.', at: LAST, ...more }) as Reply
const sends = [
  send('s-1', { kind: 'chat', label: 'Fix the <retries>' }),
  send('s-2', { kind: 'page', label: 'the agent of the pasted prompt' }),
]
const of = (replies: Reply[], kind: 'comment' | 'test' = 'comment', id = 'c1') =>
  repliesHtml({ replies, sends }, kind, id, LAST, NOW)

test('each kind of reply is named in words, with who answered and the text escaped', () => {
  const html = of([
    reply({ send: 's-1', text: 'Made `a<b` <i>safe</i>' }),
    reply({ send: 's-2', status: 'replied' }),
    reply({ status: 'question' }),
  ])
  assert.deepEqual(
    [...html.matchAll(/class="tag is-(\w+)">(\w+)</g)].map((m) => [m[1], m[2]]),
    [
      ['fixed', 'Fixed'],
      ['replied', 'Replied'],
      ['question', 'Question'],
    ],
  )
  assert.deepEqual(
    [...html.matchAll(/class="reply-who" title="[^"]*">([^<]*)</g)].map((m) => m[1]),
    ['Fix the &lt;retries&gt;', 'Agent of the pasted prompt', 'An agent'],
  )
  assert.ok(html.includes('Made <code>a&lt;b</code> &lt;i&gt;safe&lt;/i&gt;'))
  assert.ok(html.includes(`datetime="${LAST}"`))
})

test('replies of several sends come oldest first, and one to an earlier version says so', () => {
  const before = '2026-01-30T09:00:00.000Z'
  const html = of([
    reply({ text: 'Second' }),
    reply({ text: 'First', at: before, of: before, status: 'question' }),
  ])
  const [first, second] = html.split('<li ').slice(1)
  assert.ok(first.includes('First') && first.includes('To an earlier version of this comment'))
  assert.ok(second.includes('Second') && !second.includes('earlier'))
})

test('a comment and a test of one id have their own replies, and none draws nothing', () => {
  const both = [
    reply({ text: 'To the comment' }),
    { ...reply({ text: 'To the test' }), comment: undefined, test: 'c1', of: '' } as never,
  ]
  assert.ok(!of(both).includes('To the test'))
  const html = of(both, 'test')
  assert.ok(html.includes('To the test') && html.includes('To an earlier result'))
  assert.ok(!html.includes('To the comment'))
  assert.equal(of(both, 'comment', 'c2'), '')
  assert.equal(repliesHtml({ sends }, 'comment', 'c1', LAST), '')
})
