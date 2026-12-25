// frontends/orca/src/shown.ts: what the worker accepts as a selection, and when it opens the tab.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import type { Selection, WhoPost } from '../protocol'
import { createShown } from '../shown'

const selection = (step: string, more: Partial<Selection> = {}): Selection => ({
  review: 'fr-12',
  flow: 'f',
  step,
  file: 'a.txt',
  ref: null,
  at: null,
  picked: true,
  ...more,
})

function made() {
  const posts: [string, unknown][] = []
  const opened: string[] = []
  const clock = { now: 1000 }
  const deleted = new Set<string>()
  const shown = createShown(
    (event, payload) => posts.push([event, payload]),
    async (root) => opened.push(root),
    () => clock.now,
    (id) => !deleted.has(id),
  )
  return { shown, posts, opened, clock, deleted }
}

test('a choice always counts, a quiet one only when nothing newer is known', () => {
  const { shown, posts } = made()
  const first = shown.choose({ root: '/w', selection: selection('a'), known: 0 }).shown
  const second = shown.choose({ root: '/w', selection: selection('b'), known: 0 }).shown
  assert.ok(second.rev > first.rev)
  const quiet = { root: '/w', selection: selection('c'), known: first.rev, quiet: true }
  assert.equal(shown.choose(quiet).shown, second)
  assert.equal(shown.choose({ ...quiet, selection: selection('b') }).shown, second)
  assert.equal(posts.length, 2)
  assert.equal(shown.choose({ ...quiet, known: second.rev }).shown.step, 'c')
  // A page that saw a later number than the clock gives still gets a higher one.
  const ahead = shown.choose({ root: '/v', selection: selection('a'), known: 9_000_000 }).shown
  assert.equal(ahead.rev, 9_000_001)
})

test('the worker learns the latest selection from the pages', () => {
  const { shown } = made()
  const mine = (step: string, rev: number) => ({
    on: 'tab',
    root: '/w',
    mine: { ...selection(step), rev },
  })
  assert.equal(shown.meet(mine('a', 5)).shown?.step, 'a')
  assert.equal(shown.meet(mine('b', 7)).shown?.step, 'b')
  assert.equal(shown.meet(mine('a', 5)).shown?.step, 'b')
  assert.equal(shown.meet({ on: 'tab', root: '/other' }).shown, null)
})

test('a deleted review is no longer the selection, and cannot be chosen', () => {
  const { shown, deleted } = made()
  const good = { root: '/w', selection: selection('a'), known: 0 }
  const chosen = shown.choose(good).shown
  deleted.add(chosen.review)
  assert.equal(shown.meet({ on: 'tab', root: '/w', mine: chosen }).shown, null)
  assert.throws(() => shown.choose(good), /was deleted/)
})

const line = { diff: 'a'.repeat(16), side: 'new' as const, line: 7 }
test('a line goes with the selection, and only what belongs to it', () => {
  const { shown } = made()
  const at = { ...line, more: 'x' }
  const chosen = shown.choose({ root: '/w', selection: selection('a', { at }), known: 0 }).shown
  assert.deepEqual(chosen.at, line)
  // Another line is another selection.
  const next = { root: '/w', selection: selection('a', { at: { ...line, line: 8 } }), known: 0 }
  assert.ok(shown.choose(next).shown.rev > chosen.rev)
})

test('what is not a selection is refused', () => {
  const { shown, posts } = made()
  const good = { root: '/w', selection: selection('a'), known: 0 }
  for (const bad of [
    null,
    { ...good, root: 'w' },
    { ...good, root: '/w\0' },
    { ...good, known: 1.5 },
    { ...good, selection: selection('a', { review: '../x' }) },
    { ...good, selection: selection('x'.repeat(5000)) },
    { ...good, selection: selection('a', { ref: -1 }) },
    { ...good, selection: selection('a', { at: { ...line, line: 0 } }) },
    { ...good, selection: selection('a', { at: { ...line, diff: 'x' } }) },
    { ...good, selection: selection('a', { at: { ...line, side: 'both' as never } }) },
    { ...good, selection: { ...selection('a'), step: undefined } },
  ])
    assert.throws(() => shown.choose(bad), /Invalid/)
  assert.throws(() => shown.meet({ root: '/w' }), /Invalid/)
  assert.deepEqual(posts, [])
})

test('the tab opens only when none in view answers', async () => {
  const { shown, posts, opened } = made()
  const asked = shown.reveal({ root: '/w' })
  shown.seen({ ask: (posts[0][1] as WhoPost).ask })
  assert.deepEqual(await asked, { opened: false })
  assert.deepEqual(opened, [])
  assert.deepEqual(await shown.reveal({ root: '/w' }), { opened: true })
  assert.deepEqual(opened, ['/w'])
})

test('the tab opens at once when none was lately in view', async () => {
  const { shown, posts, opened, clock } = made()
  const tab = { on: 'tab', root: '/w' }
  clock.now += 10_000
  assert.deepEqual(await shown.reveal({ root: '/w' }), { opened: true })
  shown.meet(tab)
  shown.meet({ ...tab, hidden: true })
  await shown.reveal({ root: '/w' })
  shown.meet(tab)
  shown.meet({ ...tab, root: '/v' })
  clock.now += 5000
  await shown.reveal({ root: '/w' })
  assert.deepEqual(posts, [])
  assert.deepEqual(opened, ['/w', '/w', '/w'])
  // One that asked a moment ago may be in view: it is asked.
  shown.meet(tab)
  const asked = shown.reveal({ root: '/w' })
  shown.seen({ ask: (posts[0][1] as WhoPost).ask })
  assert.deepEqual(await asked, { opened: false })
})

test('a page can wait until the tab it opened has loaded', async () => {
  const { shown, clock } = made()
  const tab = { on: 'tab', root: '/w' }
  shown.meet(tab)
  clock.now += 10
  await shown.open('/w')
  let landed = false
  const waits = shown.landed({ root: '/w' }).then((r) => {
    landed = r.landed
  })
  // The page before the opening, a hidden one and one of another workspace do not count.
  shown.meet({ ...tab, hidden: true })
  shown.meet({ ...tab, root: '/v' })
  await Promise.resolve()
  assert.equal(landed, false)
  shown.meet(tab)
  await waits
  assert.equal(landed, true)
  // One that loaded before the question is not waited for.
  assert.deepEqual(await shown.landed({ root: '/w' }), { landed: true })
  await assert.rejects(shown.landed({ root: 'w' }), /Invalid/)
})

test('the sidebar is told once that the tab asked for it, when it is in view', () => {
  const { shown } = made()
  shown.want('/w')
  assert.equal(shown.meet({ on: 'tab', root: '/w' }).open, undefined)
  assert.equal(shown.meet({ on: 'sidebar', root: '/w', hidden: true }).open, undefined)
  assert.equal(shown.meet({ on: 'sidebar', root: '/w' }).open, true)
  assert.equal(shown.meet({ on: 'sidebar', root: '/w' }).open, undefined)
})

test('what the sidebar showed of a workspace is kept, from a choice and from a stamp', () => {
  const { shown } = made()
  assert.equal(shown.viewOf('/w'), undefined)
  shown.view({ root: '/w', view: 'review' })
  shown.meet({ on: 'sidebar', root: '/v', view: 'list', picture: 'classes', split: 93 })
  shown.meet({ on: 'tab', root: '/w' })
  assert.deepEqual(shown.viewOf('/w'), { view: 'review' })
  assert.deepEqual(shown.viewOf('/v'), { view: 'list', picture: 'classes', split: 93 })
  assert.throws(() => shown.view({ root: '/w', view: 'tab' }), /Invalid/)
  assert.throws(() => shown.view({ root: '/w', view: 'list', picture: 'code' }), /Invalid/)
  for (const split of [-1, 0.5, '93', null])
    assert.throws(() => shown.view({ root: '/w', view: 'list', split }), /Invalid/)
  assert.throws(() => shown.view({ root: 'w', view: 'list' }), /Invalid/)
  assert.deepEqual(shown.viewOf('/w'), { view: 'review' })
  shown.view({ root: '/v', view: 'list', picture: 'classes' })
  assert.deepEqual(shown.viewOf('/v'), { view: 'list', picture: 'classes' })
})
