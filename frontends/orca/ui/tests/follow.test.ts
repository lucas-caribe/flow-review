// The tab and the sidebar on one place (frontends/orca/ui/follow.ts, frontends/orca/src/shown.ts): two pages on the real worker
// and the saved answers of the command, with the worker's posts handed to both.
import { Repo, temp, test } from '../../../../tests/testenv'
import { assert, mockHost, mountWorker } from 'orca/testing'
import type { ShownPost } from '../../src/protocol'
import { cli, save } from '../../../../tests/testreview'
import * as main from '../../src/worker'
import { createFollower, type Cause, type Follower, type Hooks } from '../follow'

const flow = (id: string, ...steps: string[]) => ({
  id,
  name: `Flow ${id}`,
  steps: steps.map((s) => ({
    id: s,
    label: s,
    refs: [
      { file: 'a.txt', lines: [1, 1] },
      { file: 'b.txt', lines: [1, 1] },
    ],
  })),
})
const review = (title: string) => ({ title, flows: [flow('f', 's', 't', 'u'), flow('g', 'x')] })

function changed(): Repo {
  const repo = new Repo().write('a.txt', 'one\n').write('b.txt', 'one\n')
  repo.commit()
  return repo.write('a.txt', 'two\n').write('b.txt', 'two\n')
}

/** A worker that can start again, and pages that hear its posts. */
async function shared() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  let worker = await mountWorker(main, { host: mockHost() })
  let sent = 0
  let waiting = 0
  const pages: Follower[] = []
  const counts: Record<string, number> = {}
  const fail = { choose: false }
  function relay() {
    for (; sent < worker.posts.length; sent++) {
      const { event, payload } = worker.posts[sent]
      if (event === 'review.shown') for (const p of pages) p.heard(payload as ShownPost)
    }
  }
  function page(on: 'tab' | 'sidebar', root: string, more: Partial<Hooks> = {}) {
    const moves: Cause[] = []
    const follower = createFollower(
      async (name, input) => {
        counts[name] = (counts[name] ?? 0) + 1
        if (fail.choose && name === 'review.choose') throw new Error('no worker')
        waiting++
        try {
          const got = await worker.request(name, input as never)
          relay()
          return got
        } finally {
          waiting--
        }
      },
      on,
      root,
      { draw: () => {}, move: (_, cause) => moves.push(cause), ...more },
    )
    pages.push(follower)
    return Object.assign(follower, { moves })
  }
  /** Waits until no request is under way and none has started for a while. */
  const settled = async () => {
    for (
      let last = -1;
      waiting || last !== sum();
      await new Promise((done) => setTimeout(done, 180))
    )
      last = sum()
  }
  const sum = () => Object.values(counts).reduce((a, b) => a + b, 0)
  return {
    store,
    page,
    settled,
    counts,
    fail,
    async restart() {
      await worker.deactivate()
      worker = await mountWorker(main, { host: mockHost() })
      sent = 0
    },
    close: () => worker.deactivate(),
  }
}
const at = (p: Follower) => [p.review?.title, p.where.flow, p.where.step, p.where.file]

test('each page follows what the other chooses, and nothing echoes', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await Promise.all([tab.poll(), side.poll()])
  await all.settled()
  assert.deepEqual(at(tab), ['First', 'f', 's', 'a.txt'])
  assert.deepEqual(at(side), at(tab))

  all.counts['review.choose'] = 0
  side.selectStep('t')
  await all.settled()
  assert.deepEqual(at(tab), ['First', 'f', 't', 'a.txt'])
  assert.deepEqual(tab.moves.at(-1), 'there')
  tab.openFile('b.txt')
  await all.settled()
  assert.deepEqual(at(side), ['First', 'f', 't', 'b.txt'])
  tab.selectFlow('g')
  await all.settled()
  assert.deepEqual(at(side), ['First', 'g', 'x', 'b.txt'])
  side.goToRef(0)
  await all.settled()
  assert.deepEqual(tab.where, { flow: 'g', step: 'x', file: 'a.txt', ref: 0, at: null })
  // Going to the same place again moves the other page again.
  const moves = tab.moves.length
  side.goToRef(0)
  await all.settled()
  assert.equal(tab.moves.length, moves + 1)
  assert.equal(all.counts['review.choose'], 5)
  await all.close()
})

test('a line of a file goes to the other page, and one of another diff goes nowhere', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await Promise.all([tab.poll(), side.poll()])
  await all.settled()
  const line = { diff: side.review!.diff, side: 'new' as const, line: 1 }
  assert.equal(side.goToLine('b.txt', line), true)
  await all.settled()
  assert.deepEqual(tab.where, { flow: 'f', step: 's', file: 'b.txt', ref: null, at: line })
  // Going there again moves the other page again: its reader may have scrolled away.
  const moves = tab.moves.length
  side.goToLine('b.txt', line)
  await all.settled()
  assert.equal(tab.moves.length, moves + 1)

  assert.equal(side.goToLine('gone.txt', line), false)
  assert.equal(side.goToLine('a.txt', { ...line, diff: '0'.repeat(16) }), false)
  await all.settled()
  assert.equal(tab.moves.length, moves + 1)
  // Any other choice leaves the line.
  tab.openFile('a.txt')
  await all.settled()
  assert.equal(side.where.at, null)
  await all.close()
})

test('of two choices at once the last one the worker heard shows on both', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await tab.poll()
  await side.poll()
  tab.selectStep('t')
  side.selectStep('u')
  await all.settled()
  assert.deepEqual(at(tab), at(side))
  // A run of choices, as from a held key, is sent in a few requests and ends on the last.
  all.counts['review.choose'] = 0
  for (let i = 0; i < 31; i++) side.moveStep(1)
  await all.settled()
  assert.deepEqual(at(tab), at(side))
  assert.ok(all.counts['review.choose'] <= 3)
  await all.close()
})

test('a page that opens late, and one that outlives the worker, show the same', async () => {
  const all = await shared()
  const repo = changed()
  const first = save(all.store, repo.dir, review('First'))
  save(all.store, repo.dir, review('Second'))
  const side = all.page('sidebar', repo.dir)
  await side.poll()
  await side.pick(first)
  side.selectFlow('g')
  await all.settled()
  const tab = all.page('tab', repo.dir)
  assert.equal(tab.picked, false)
  await tab.poll()
  await all.settled()
  assert.deepEqual(at(tab), ['First', 'g', 'x', 'a.txt'])
  assert.equal(tab.picked, true)

  await all.restart()
  const late = all.page('tab', repo.dir)
  await tab.poll()
  await late.poll()
  assert.deepEqual(at(late), at(side))
  // The choice of a page that could not reach the worker is sent when it can.
  all.fail.choose = true
  side.selectFlow('f')
  await all.settled()
  assert.equal(tab.where.flow, 'g')
  all.fail.choose = false
  await all.restart()
  await tab.poll()
  await side.poll()
  await all.settled()
  assert.deepEqual(at(tab), ['First', 'f', 's', 'a.txt'])
  assert.deepEqual(at(late), at(tab))
  await all.close()
})

test('a save shows on both, with the place kept, whichever page hears of it first', async () => {
  const all = await shared()
  const repo = changed()
  const id = save(all.store, repo.dir, review('First'))
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await tab.poll()
  await side.poll()
  side.selectStep('u')
  await all.settled()
  save(all.store, repo.dir, review('Updated'), '--update', id)
  await tab.poll()
  await side.poll()
  await all.settled()
  assert.deepEqual(at(side), ['Updated', 'f', 'u', 'a.txt'])
  // A new review takes the place of the one on screen on neither page, until it is picked.
  const second = save(all.store, repo.dir, review('Second'))
  side.selectStep('t')
  await Promise.all([tab.poll(), all.settled()])
  await side.poll()
  await all.settled()
  assert.equal(tab.review?.title, 'Updated')
  assert.deepEqual(at(side), at(tab))
  assert.equal(side.state.list.find((r) => r.id === second)?.new, true)
  await side.pick(second)
  await all.settled()
  assert.equal(tab.review?.title, 'Second')
  assert.deepEqual(at(side), at(tab))
  const before = { ...all.counts }
  await tab.poll()
  await side.poll()
  await all.settled()
  assert.equal(all.counts['review.choose'], before['review.choose'])
  assert.equal(all.counts['review.list'], before['review.list'])
  await all.close()
})

test('after a restart, a page that opens before the others ask again does not undo the choice', async () => {
  const all = await shared()
  const repo = changed()
  const first = save(all.store, repo.dir, review('First'))
  save(all.store, repo.dir, review('Second'))
  const tab = all.page('tab', repo.dir)
  await tab.poll()
  await tab.pick(first)
  tab.selectStep('u')
  await all.settled()
  await all.restart()
  const late = all.page('sidebar', repo.dir)
  await late.poll()
  await all.settled()
  await tab.poll()
  await all.settled()
  assert.deepEqual(at(tab), ['First', 'f', 'u', 'a.txt'])
  assert.deepEqual(at(late), at(tab))
  await all.close()
})

test('a review being picked is not lost to a newer one the other page brings in', async () => {
  const all = await shared()
  const repo = changed()
  const first = save(all.store, repo.dir, review('First'))
  save(all.store, repo.dir, review('Second'))
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await tab.poll()
  await side.poll()
  await all.settled()
  const third = save(all.store, repo.dir, review('Third'))
  const reviews = JSON.parse(cli(all.store, ['list', '--repo', repo.dir, '--json']).out)
  const picking = tab.pick(first)
  const shown = { ...tab.where, review: third, newest: `${third} ${reviews[0].updated}` }
  tab.heard({ root: repo.dir, shown: { ...shown, picked: false, rev: Date.now() } })
  await picking
  await all.settled()
  await side.poll()
  await all.settled()
  assert.equal(tab.review?.title, 'First')
  assert.deepEqual(at(side), at(tab))
  await all.close()
})

test('two workspaces do not affect each other', async () => {
  const all = await shared()
  const one = changed()
  const two = changed()
  save(all.store, one.dir, review('One'))
  save(all.store, two.dir, review('Two'))
  const a = all.page('tab', one.dir)
  const b = all.page('tab', two.dir)
  const side = all.page('sidebar', two.dir)
  for (const p of [a, b, side]) await p.poll()
  side.selectStep('t')
  await all.settled()
  assert.deepEqual(at(b), ['Two', 'f', 't', 'a.txt'])
  assert.deepEqual(at(a), ['One', 'f', 's', 'a.txt'])
  assert.deepEqual(a.moves, [])
  await all.close()
})

test('a page knows whether the review panel is in view', async () => {
  const all = await shared()
  const repo = changed()
  const tab = all.page('tab', repo.dir)
  const side = all.page('sidebar', repo.dir)
  await tab.poll()
  assert.equal(tab.sidebar, null)
  await side.poll()
  await tab.poll()
  assert.equal(tab.sidebar, true)
  await side.poll(true)
  await tab.poll()
  assert.equal(tab.sidebar, false)
  await all.close()
})

test('a sidebar on its list chooses nothing, and only a review in view stops being new', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  const side = all.page('sidebar', repo.dir, {
    shows: () => ({ view: 'list' }),
    showing: () => false,
  })
  await side.poll()
  await all.settled()
  assert.equal(all.counts['review.choose'], undefined)
  save(all.store, repo.dir, review('Second'))
  const tab = all.page('tab', repo.dir, { showing: () => true })
  await tab.poll()
  await all.settled()
  assert.equal(tab.review?.title, 'Second')
  await side.poll()
  await all.settled()
  assert.deepEqual(
    side.state.list.map((r) => [r.title, r.new]),
    [
      ['Second', false],
      ['First', true],
    ],
  )
  await all.close()
})

test('a pick on the list of the review it has loaded reaches a tab that opens later', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  let list = true
  const side = all.page('sidebar', repo.dir, {
    shows: () => ({ view: list ? 'list' : 'review' }),
    showing: () => !list,
  })
  await side.poll()
  await all.settled()
  save(all.store, repo.dir, review('Second'))
  await side.poll()
  await all.settled()
  assert.equal(side.review?.title, 'First')
  await side.pick(side.review!.id)
  list = false
  await all.settled()
  const tab = all.page('tab', repo.dir, { showing: () => true })
  await tab.poll()
  await all.settled()
  assert.equal(tab.review?.title, 'First')
  assert.equal(side.review?.title, 'First')
  await all.close()
})

test('a sidebar whose page loads again comes back to the review it was on', async () => {
  const all = await shared()
  const repo = changed()
  save(all.store, repo.dir, review('First'))
  const first = all.page('sidebar', repo.dir, {
    shows: () => ({ view: 'review' }),
    showing: () => true,
  })
  await first.poll()
  await all.settled()
  await first.pick(first.review!.id)
  save(all.store, repo.dir, review('Second'))
  await first.poll(true)
  await all.settled()
  const again = all.page('sidebar', repo.dir, {
    shows: () => ({ view: 'review' }),
    showing: () => true,
  })
  await again.poll()
  await all.settled()
  assert.equal(again.review?.title, 'First')
  await all.close()
})
