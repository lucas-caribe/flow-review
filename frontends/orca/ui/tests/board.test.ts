// frontends/orca/ui/board.ts: when the sidebar shows the list, what its header and rows say, and when it asks for the
// states of the agents and whether the code changed.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import type { ListedRequest, ListedReview } from '../../src/protocol'
import { ageText, finishedHtml, createBoard, headOf, idHtml, listHtml, viewOf } from '../board'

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
  const finished: ListedReview[] = []
  assert.equal(viewOf('review', { phase: 'loading', finished }), 'review')
  assert.equal(viewOf('review', { phase: 'ready', finished }), 'review')
  assert.equal(viewOf('list', { phase: 'ready', finished }), 'list')
  assert.equal(viewOf('review', { phase: 'empty', finished }), 'list')
  // The finished reviews show while there are any, and one that was deleted gives way to the list.
  assert.equal(viewOf('finished', { phase: 'loading', finished }), 'finished')
  assert.equal(viewOf('finished', { phase: 'ready', finished }), 'list')
  assert.equal(viewOf('finished', { phase: 'empty', finished: [row('a')] }), 'finished')
  assert.equal(viewOf('review', { phase: 'gone', finished: [row('a')] }), 'list')
})

test('the back arrow has a dot, and says it, while another review is new', () => {
  const review = { id: 'a', title: 'A' } as never
  const at = (list: ListedReview[]) =>
    headOf({ list, finished: [], requests: [], review }, 'review')
  assert.equal(at([row('a', { new: true })]).dot, false)
  const dotted = at([row('a'), row('b', { new: true })])
  assert.deepEqual([dotted.back, dotted.dot, dotted.newButton], [true, true, false])
  assert.equal(dotted.backName, 'All reviews, one is new')
  const none = { list: [], finished: [], requests: [], review: null }
  assert.equal(headOf(none, 'list').newButton, false)
  const finished = headOf({ ...none, finished: [row('a')], review }, 'finished')
  assert.deepEqual([finished.title, finished.back, finished.review], ['Finished', true, false])
  const inside = headOf({ ...none, finished: [row('a')], review }, 'review')
  assert.equal(inside.backName, 'Finished reviews')
})

test('a row says what is new, open and changed', () => {
  const now = new Date('2026-01-31T12:00:30.000Z')
  const list = [row('a', { new: true }), row('b', { comments: 3 })]
  const board = { reviews: {}, requests: { 'r-1': 'ended' as const } }
  const html = listHtml({ list, finished: [], requests: [request] }, board, new Set(['b']), now)
  assert.match(html, /rv-new">New/)
  assert.equal(html.match(/3 open/g)?.length, 1)
  assert.equal(html.match(/ open</g)?.length, 1)
  assert.equal(html.match(/Code changed/g)?.length, 1)
  assert.match(html, /No review was saved[^]*data-dismiss="r-1"/)
  assert.equal(ageText('2026-01-31T10:00:00.000Z', now), '2 h ago')
})

test('a row starts with its id, in the list and among the finished, and an open review has it to copy', () => {
  const none = { reviews: {}, requests: {} }
  const state = { list: [row('fr-2')], finished: [row('fr-1')], requests: [] }
  const first = (id: string) => new RegExp(`class="rv-meta"><span class="[^"]*rv-id">${id}</span>`)
  assert.match(listHtml(state, none, new Set()), first('fr-2'))
  assert.match(finishedHtml(state), first('fr-1'))
  const review = { id: 'fr-1', title: 'A' } as never
  assert.equal(headOf({ ...state, review }, 'review').id, 'fr-1')
  assert.equal(headOf({ ...state, review }, 'finished').id, '')
  assert.match(idHtml('fr-1'), /rv-id">fr-1<\/span><svg/)
  assert.ok(!idHtml('fr-1').includes('Copied'))
  assert.match(idHtml('fr-1', true), /fr-1<\/span>.*Copied/)
})

test('an update names its review, and ends like a new one', () => {
  const update = { ...request, update: 'fr-2' }
  const state = { list: [], finished: [row('fr-2')], requests: [update] }
  const html = (is: 'working' | 'ended') =>
    listHtml(state, { reviews: {}, requests: { 'r-1': is } }, new Set())
  assert.match(html('working'), /Updating a review[^]*Working[^]*fr-2[^]*Review fr-2/)
  assert.ok(!html('working').includes('data-dismiss'))
  assert.match(html('ended'), /The review was not updated[^]*data-dismiss="r-1"/)
})

test('a prompt pasted from an HTML page shows as that, and a range of commits by its ends', () => {
  const none = { reviews: {}, requests: {} }
  const list = [row('a', { send: { id: 's', at: '', to: { kind: 'page' } } })]
  const requests = [{ ...request, base: 'v1', head: 'v<2' }]
  const html = listHtml({ list, finished: [], requests }, none, new Set())
  assert.ok(html.includes('HTML page') && !html.includes('State unknown'))
  assert.ok(html.includes('v&lt;2 against v1'))
  assert.ok(!finishedHtml({ finished: list }).includes('HTML page'))
})

test('finished reviews have a row of its own, last, and each review a menu beside its row', () => {
  const none = { reviews: {}, requests: {} }
  const state = { list: [row('a')], finished: [row('b'), row('c')], requests: [] }
  const html = listHtml(state, none, new Set())
  assert.match(html, /data-action="finished">[^]*Finished \(2\)[^]*<\/button><\/div>$/)
  assert.match(html, /data-review="a"[^]*<\/button><button[^>]*data-menu="row:a"/)
  assert.ok(!html.includes('data-review="b"'))
  assert.match(finishedHtml(state), /data-review="b"[^]*data-review="c"/)
  assert.ok(!listHtml({ ...state, finished: [] }, none, new Set()).includes('Finished'))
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
  // Nobody knows the agent of a prompt that was pasted.
  list[0].send = { id: 's', at: '', to: { kind: 'page' } }
  await board.look()
  assert.deepEqual(asked, [])
  state.requests = [request]
  await board.look()
  await board.look()
  assert.deepEqual(asked, ['review.board'])
  clock.now = 60_000
  await board.look()
  assert.equal(asked.filter((a) => a === 'review.board').length, 2)
})
