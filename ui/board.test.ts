// ui/board.ts: when the sidebar shows the list, what its header and rows say, and when it asks for the
// states of the agents and whether the code changed.
import '../src/testenv'
import { assert, test } from 'orca/testing'
import type { ListedRequest, ListedReview } from '../src/protocol'
import { ageText, createBoard, headOf, listHtml, viewOf } from './board'

const row = (id: string, more: Partial<ListedReview> = {}): ListedReview => ({
  id,
  root: '/w',
  title: `Review ${id}`,
  branch: 'main',
  base: { ref: 'HEAD', commit: null },
  diff: 'd',
  updated: '2026-01-31T12:00:00.000Z',
  comments: 0,
  new: false,
  ...more,
})
const request: ListedRequest = {
  id: 'r-1',
  root: '/w',
  base: 'HEAD',
  at: '2026-01-31T12:00:00.000Z',
  to: { kind: 'chat' },
}

test('a workspace keeps the view it had, and with no reviews shows its list', () => {
  assert.equal(viewOf('review', { phase: 'loading' }), 'review')
  assert.equal(viewOf('review', { phase: 'ready' }), 'review')
  assert.equal(viewOf('list', { phase: 'ready' }), 'list')
  assert.equal(viewOf('review', { phase: 'empty' }), 'list')
})

test('the back arrow has a dot, and says it, while another review is new', () => {
  const review = { id: 'a', title: 'A' } as never
  const at = (list: ListedReview[]) => headOf({ list, requests: [], review }, true)
  assert.equal(at([row('a', { new: true })]).dot, false)
  const dotted = at([row('a'), row('b', { new: true })])
  assert.deepEqual([dotted.back, dotted.dot, dotted.newButton], [true, true, false])
  assert.equal(dotted.backName, 'All reviews, one is new')
  assert.equal(headOf({ list: [], requests: [], review: null }, false).newButton, false)
})

test('a row says what is new, open and changed', () => {
  const now = new Date('2026-01-31T12:00:30.000Z')
  const list = [row('a', { new: true }), row('b', { comments: 3 })]
  const board = { reviews: {}, requests: { 'r-1': 'ended' as const } }
  const html = listHtml({ list, requests: [request] }, board, new Set(['b']), now)
  assert.match(html, /rv-new">New/)
  assert.equal(html.match(/3 open/g)?.length, 1)
  assert.equal(html.match(/ open</g)?.length, 1)
  assert.equal(html.match(/Code changed/g)?.length, 1)
  assert.match(html, /No review was saved[^]*data-dismiss="r-1"/)
  assert.equal(ageText('2026-01-31T10:00:00.000Z', now), '2 h ago')
})

test('the code is asked for one review at a time, and Orca only when a row has an agent', async () => {
  const clock = { now: 0 }
  const asked: string[] = []
  const list = [row('a'), row('b')]
  const state = { list, requests: [] as ListedRequest[] }
  const board = createBoard(
    async (name, input) => {
      asked.push(`${name} ${(input as { id?: string }).id ?? ''}`.trim())
      return name === 'review.changed' ? { changed: false } : { reviews: {}, requests: {} }
    },
    () => ({ root: '/w', state }),
    () => {},
    () => clock.now,
  )
  await board.look()
  await board.look()
  await board.look()
  assert.deepEqual(asked, ['review.changed a', 'review.changed b'])
  asked.length = 0
  state.requests = [request]
  await board.look()
  await board.look()
  assert.deepEqual(asked, ['review.board'])
  clock.now = 60_000
  await board.look()
  assert.equal(asked.filter((a) => a === 'review.board').length, 2)
})
