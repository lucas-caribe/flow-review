// What the reviewer adds, from the pages (frontends/orca/ui/feedback.ts, frontends/orca/ui/follow.ts) through the real worker
// and the saved answers of the command into the store, and back.
import { Repo, temp, test } from '../../../tests/testenv'
import { assert, mockHost, mountWorker } from 'orca/testing'
import type { Change, FeedbackPost, ShownPost, StepMarks, StepRange } from '../src/protocol'
import { cli, rewrite, save, show, text } from '../../../tests/testreview'
import * as main from '../src/worker'
import { createFeedback, feedbackByRoot } from './feedback'
import { createFollower } from './follow'
import { SIDE_TABS, tabAfterPick } from './panes'
import { fileMarks, marking, rangesDone, stepMarks, withMark } from './ranges'
import { createSession } from './session'

const review = (title = 'A change') => ({
  title,
  flows: [
    {
      id: 'f',
      name: 'Flow',
      steps: [
        { id: 's', label: 'First', refs: [{ file: 'a.txt', lines: [1, 1] }] },
        { id: 't', label: 'Second', refs: [{ file: 'b.txt', lines: [1, 1] }] },
      ],
    },
  ],
  tests: [{ id: 't1', title: 'Works', expect: 'It does' }],
})

/** A store with `of`, a review of `code`: the files before the change and after it. */
async function shared(
  of: object = review(),
  code = [
    { 'a.txt': 'one\ntwo\n', 'b.txt': 'one\n' },
    { 'a.txt': 'one\nTWO\n', 'b.txt': 'two\n' },
  ],
) {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const repo = new Repo()
  const write = (files: object) => {
    for (const [name, content] of Object.entries(files)) repo.write(name, content as string)
  }
  write(code[0])
  repo.commit()
  write(code[1])
  const id = save(store, repo.dir, of)
  const { diff } = show(store, id)
  let worker = await mountWorker(main, { host: mockHost() })
  const asked: string[] = []
  const hold = { answer: null as Promise<void> | null }
  const pages: ReturnType<typeof page>[] = []
  let sent = 0
  function relay() {
    for (; sent < worker.posts.length; sent++) {
      const { event, payload } = worker.posts[sent]
      for (const p of pages) {
        if (event === 'review.shown') p.heard(payload as ShownPost)
        if (event === 'review.feedback') p.noted(payload as FeedbackPost)
      }
    }
  }
  const ask = async (name: string, input?: unknown) => {
    asked.push(name)
    if (name === 'review.answer') await hold.answer
    const got = await worker.request(name, input as never)
    relay()
    return got
  }
  function page(on: 'tab' | 'sidebar') {
    const moved: string[] = []
    const drawn: boolean[] = []
    const follower = createFollower(ask, on, repo.dir, {
      draw: (_, fresh) => drawn.push(fresh),
      move: (_, cause) => moved.push(cause),
    })
    return Object.assign(follower, { moved, drawn })
  }
  async function open(on: 'tab' | 'sidebar' = 'tab') {
    const p = page(on)
    pages.push(p)
    await p.poll()
    await until(() => !!p.feedback.data)
    return p
  }
  return {
    store,
    repo,
    id,
    diff,
    asked,
    hold,
    ask,
    open,
    stored: () => show(store, id).feedback,
    async restart() {
      await worker.deactivate()
      worker = await mountWorker(main, { host: mockHost() })
      sent = 0
      pages.length = 0
    },
    close: () => worker.deactivate(),
  }
}
async function until(done: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 20))
  }
}
const rows = { file: 'a.txt', first: 0, last: 2, code: [] }

test('what a page adds is stored, edited, removed, and read by a new worker and a new page', async () => {
  const all = await shared()
  const tab = await all.open()
  const { feedback } = tab

  feedback.select({ diff: all.diff, ...rows, flow: 'f', step: 's' })
  feedback.write('Why upper case?')
  assert.equal(await feedback.add(), true)
  assert.equal(feedback.draft, null)
  assert.equal(all.stored().comments[0].context, 'Flow › First')
  const [comment] = feedback.data!.comments
  feedback.edit(comment)
  feedback.rewrite(comment.id, 'Why?\nReally.\n')
  assert.equal(await feedback.keep(comment.id), true)
  assert.equal(feedback.edits.size, 0)

  feedback.type({ kind: 'overall' }, 'Good', all.diff)
  await feedback.flush()
  await feedback.result('t1', all.diff, 'fail')
  feedback.type({ kind: 'note', test: 't1' }, 'Broke', all.diff)
  await feedback.flush()
  await feedback.mark('f', 's', all.diff, true)

  await all.restart()
  const again = (await all.open()).feedback
  const data = again.data!
  assert.deepEqual(
    data.comments.map((c) => c.text),
    ['Why?\nReally.'],
  )
  assert.equal(data.overall, 'Good')
  assert.deepEqual([data.tests.t1.result, data.tests.t1.note], ['fail', 'Broke'])
  assert.equal(data.reviewed.f.s.diff, all.diff)
  assert.deepEqual(again.field({ kind: 'overall' }), {
    value: 'Good',
    status: 'saved',
    error: null,
  })

  await again.removeComment(data.comments[0].id)
  again.type({ kind: 'overall' }, ' ', all.diff)
  await again.flush()
  await again.result('t1', all.diff, null)
  await again.removeTest('t1')
  await again.mark('f', 's', all.diff, false)
  const { overallUpdated, ...left } = all.stored()
  assert.ok(overallUpdated)
  assert.deepEqual(left, {
    format: 1,
    overall: '',
    comments: [],
    tests: {},
    reviewed: {},
    sends: [],
  })
  await all.close()
})

test('a change reaches the other page and leaves the review, its rows and the place alone', async () => {
  const all = await shared()
  const tab = await all.open()
  const side = await all.open('sidebar')
  tab.selectStep('t')
  await until(() => side.where.step === 't')
  const file = tab.review!.files[0]
  const read = await tab.rows(file)
  const held = [tab.review, side.review, { ...tab.where }, { ...side.where }]
  const before = [tab.moved.length, side.moved.length, tab.drawn.filter(Boolean).length]
  const shows = all.asked.filter((n) => n === 'review.show').length

  await side.feedback.mark('f', 's', all.diff, true)
  await until(() => !!tab.feedback.data?.reviewed.f?.s)
  // A change made outside the pages is heard by the poll.
  cli(all.store, ['answer', all.id], { do: 'overall', text: 'From a terminal' })
  await tab.poll()
  await side.poll()
  assert.equal(tab.feedback.data!.overall, 'From a terminal')
  assert.equal(side.feedback.data!.overall, 'From a terminal')

  assert.equal(tab.review, held[0])
  assert.equal(side.review, held[1])
  assert.deepEqual([{ ...tab.where }, { ...side.where }], held.slice(2))
  assert.deepEqual([tab.moved.length, side.moved.length, tab.drawn.filter(Boolean).length], before)
  assert.equal(await tab.rows(file), read)
  assert.equal(all.asked.filter((n) => n === 'review.show').length, shows)
  await all.close()
})

test('a session keeps its review when only the feedback changed', async () => {
  const all = await shared()
  let changes = 0
  const session = createSession(all.ask, all.repo.dir, () => changes++)
  await session.load()
  const review = session.state.review
  cli(all.store, ['answer', all.id], { do: 'overall', text: 'x' })
  await session.load()
  assert.equal(session.state.review, review)
  assert.equal(changes, 1)
  await all.close()
})

test('two changes at once both stay, and a comment sent twice is one', async () => {
  const all = await shared()
  const tab = await all.open()
  const side = await all.open('sidebar')
  await Promise.all([
    tab.feedback.result('t1', all.diff, 'pass'),
    side.feedback.mark('f', 't', all.diff, true),
  ])
  assert.equal(all.stored().tests.t1.result, 'pass')
  assert.equal(all.stored().reviewed.f.t.diff, all.diff)

  tab.feedback.select({ diff: all.diff, ...rows })
  tab.feedback.write('Once')
  const draft = tab.feedback.draft!
  const change = {
    do: 'comment-add',
    id: draft.id,
    diff: all.diff,
    file: 'a.txt',
    rows: [0, 2],
    text: 'Once',
  }
  await all.ask('review.answer', { root: all.repo.dir, id: all.id, change })
  await tab.feedback.add()
  assert.equal(all.stored().comments.length, 1)
  await all.close()
})

test('a field saves one change after another, and the last text wins', async () => {
  const all = await shared()
  const { feedback } = await all.open()
  let release = () => {}
  all.hold.answer = new Promise((done) => (release = done))
  const overall = { kind: 'overall' } as const
  feedback.type(overall, 'a', all.diff)
  const first = feedback.flush()
  feedback.type(overall, 'ab', all.diff)
  feedback.type(overall, 'abc', all.diff)
  const second = feedback.flush()
  assert.deepEqual(feedback.field(overall), { value: 'abc', status: 'saving', error: null })
  all.hold.answer = null
  release()
  await Promise.all([first, second])
  assert.equal(all.stored().overall, 'abc')
  assert.equal(all.asked.filter((n) => n === 'review.answer').length, 2)
  assert.deepEqual(feedback.field(overall), { value: 'abc', status: 'saved', error: null })

  // It saves on its own once typing stops.
  feedback.type(overall, 'abcd', all.diff)
  await until(() => feedback.field(overall).status === 'saved')
  assert.equal(all.stored().overall, 'abcd')
  await all.close()
})

test('a refused change keeps the text and says why', async () => {
  const all = await shared()
  const { feedback } = await all.open()
  feedback.select({ diff: all.diff, ...rows })
  feedback.write('Mine')
  await feedback.add()
  const [comment] = feedback.data!.comments
  feedback.edit(comment)
  feedback.rewrite(comment.id, 'Mine, longer')
  cli(all.store, ['answer', all.id], { do: 'comment-remove', id: comment.id })
  assert.equal(await feedback.keep(comment.id), false)
  const edit = feedback.edits.get(comment.id)!
  assert.equal(edit.text, 'Mine, longer')
  assert.match(edit.error!, /not in the review any more/)
  assert.equal(await feedback.removeComment(comment.id), false)
  assert.match(feedback.failure!, /not in the review any more/)

  // A store that cannot be written: the field keeps its text, and saves it when asked again.
  rewrite(all.store, 'feedback', all.id, 'not JSON')
  feedback.type({ kind: 'overall' }, 'Kept', all.diff)
  await feedback.flush()
  assert.equal(feedback.field({ kind: 'overall' }).status, 'failed')
  assert.equal(feedback.field({ kind: 'overall' }).value, 'Kept')
  rewrite(all.store, 'feedback', all.id, { format: 1 })
  await feedback.flush()
  assert.equal(all.stored().overall, 'Kept')
  await all.close()
})

test('an update keeps what was added, and a draft stays', async () => {
  const all = await shared()
  const tab = await all.open()
  await tab.feedback.mark('f', 's', all.diff, true)
  tab.feedback.select({ diff: all.diff, ...rows })
  tab.feedback.write('Half a thought')
  all.repo.write('a.txt', 'zero\none\nTWO\n')
  save(all.store, all.repo.dir, review('Updated'), '--update', all.id)
  await tab.poll()
  assert.equal(tab.review!.title, 'Updated')
  assert.equal(tab.feedback.draft!.text, 'Half a thought')
  assert.equal(tab.feedback.data!.reviewed.f.s.diff, all.diff)
  await all.close()
})

test('leaving a workspace saves the note being typed, and one that failed is there on return', async () => {
  const all = await shared()
  const other = new Repo().write('a.txt', 'one\n')
  other.commit()
  const stores = feedbackByRoot(all.ask, () => {})
  const note = { kind: 'note', test: 't1' } as const
  const here = stores.go(all.repo.dir)!
  const page = createFollower(
    all.ask,
    'sidebar',
    all.repo.dir,
    { draw: () => {}, move: () => {} },
    here,
  )
  await page.poll()
  await until(() => !!here.data)
  await here.result('t1', all.diff, 'fail')

  // Saved on the way out, before its own timer.
  here.type(note, 'Nothing happened', all.diff)
  const answers = () => all.asked.filter((name) => name === 'review.answer').length
  const before = answers()
  stores.go(other.dir)
  await until(() => answers() > before, 500)
  await until(() => all.stored().tests.t1.note === 'Nothing happened')

  assert.equal(stores.go(all.repo.dir), here)
  all.hold.answer = Promise.reject(new Error('the store is held'))
  all.hold.answer.catch(() => {})
  here.type(note, 'It charged twice', all.diff)
  stores.go(null)
  await until(() => here.field(note).status === 'failed')
  stores.go(other.dir)

  const back = stores.go(all.repo.dir)!
  assert.deepEqual(back.field(note), {
    value: 'It charged twice',
    status: 'failed',
    error: 'the store is held',
  })
  all.hold.answer = null
  await back.flush(note)
  assert.equal(all.stored().tests.t1.note, 'It charged twice')
  await all.close()
})

test('a step picked or a review coming in brings the flows, unless the reader is on the classes or the tests', () => {
  assert.deepEqual(SIDE_TABS.map(tabAfterPick), ['flows', 'flows', 'classes', 'tests'])
})

test('a field reads as typed at every change while it saves', async () => {
  const all = await shared()
  const overall = { kind: 'overall' } as const
  const seen = new Set<string>()
  let typed = false
  const feedback: ReturnType<typeof createFeedback> = createFeedback(all.ask, all.repo.dir, () => {
    if (typed) seen.add(feedback.field(overall).value)
  })
  feedback.show(all.id)
  await until(() => !!feedback.data)
  feedback.type(overall, 'Typed', all.diff)
  typed = true
  await feedback.flush()
  assert.deepEqual([...seen], ['Typed'])
  await all.close()
})

/* The marks on ranges. Lines 2 and 20 of a.txt changed, and line 1 of b.txt. Step `both` has the two in
 * a.txt, `top` the first of them with a line more, `other` b.txt, and `none` points at no code. */

const long = (changed: Record<number, string>) =>
  text(...Array.from({ length: 24 }, (_, i) => changed[i + 1] ?? `line ${i + 1} of the file`))
const RANGED = {
  title: 'Ranges',
  flows: [
    {
      id: 'f',
      name: 'Flow',
      steps: [
        {
          id: 'both',
          label: 'Both',
          refs: [
            { file: 'a.txt', lines: [2, 2] },
            { file: 'a.txt', lines: [20, 20] },
          ],
        },
        { id: 'top', label: 'Top', refs: [{ file: 'a.txt', lines: [1, 3] }] },
        { id: 'other', label: 'Other', refs: [{ file: 'b.txt', lines: [1, 1] }] },
        { id: 'none', label: 'None', refs: [] },
      ],
    },
  ],
}
const ranged = () =>
  shared(RANGED, [
    { 'a.txt': long({}), 'b.txt': 'one\n' },
    { 'a.txt': long({ 2: 'second changed', 20: 'twentieth changed' }), 'b.txt': 'two\n' },
  ])
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof ranged>>['open']>>
const marksIn = (p: Page, step: string): StepMarks =>
  stepMarks(p.feedback.data, p.review!, 'f', step)!
const rangesIn = (p: Page, step: string): readonly StepRange[] => marksIn(p, step).ranges
/** Each step with its ranges' marks, and + when it counts as reviewed. */
const stateOf = (p: Page) =>
  p.feedback
    .data!.steps!.flows[0].steps.map(
      (s) =>
        `${s.id}${s.reviewed ? '+' : '-'}${s.ranges.map((r) => (r.reviewed ? 'x' : '.')).join('')}`,
    )
    .join(' ')

test('a range is marked on both pages, for every step with that change, and taken back', async () => {
  const all = await ranged()
  const tab = await all.open()
  const side = await all.open('sidebar')
  const both = async (said: string) => {
    await until(() => stateOf(side) === stateOf(tab))
    assert.equal(stateOf(tab), said)
  }
  await both('both-.. top-. other-. none-')
  assert.deepEqual(rangesDone(tab.feedback.data, tab.review!), [0, 3])

  // The change that `both` and `top` share: `top` is done, `both` in part.
  await tab.feedback.markRanges(all.diff, [rangesIn(tab, 'both')[0]], true)
  await both('both-x. top+x other-. none-')
  assert.deepEqual(rangesDone(side.feedback.data, side.review!), [1, 3])
  assert.equal(marking(side.feedback.data, side.review!, 'f', 'top'), 'yes')
  assert.equal(all.stored().reviewed.f.top.diff, all.diff)

  // The step, from the other page.
  await side.feedback.markRanges(all.diff, rangesIn(side, 'both'), true)
  await both('both+xx top+x other-. none-')
  await side.feedback.markRanges(all.diff, rangesIn(side, 'both'), false)
  await both('both-.. top-. other-. none-')
  assert.deepEqual(all.stored().reviewed.f ?? {}, {})

  // A file: what its check stands for, by what is selected.
  const file = fileMarks(tab.feedback.data, tab.review!, 'f', 'other').get('a.txt')!
  assert.deepEqual([file.of, file.done, file.ranges.length], ['flow', 0, 2])
  await tab.feedback.markRanges(all.diff, file.ranges, true)
  await both('both+xx top+x other-. none-')

  // A step with no code goes by its own mark.
  await tab.feedback.mark('f', 'none', all.diff, true)
  await both('both+xx top+x other-. none+')
  await all.close()
})

test('a change of marks shows at once, as the store then has it', async () => {
  const all = await ranged()
  const tab = await all.open()
  const [first, second] = rangesIn(tab, 'both').map((r) => ({ file: r.file, rows: r.core }))
  const { diff } = all
  const step = { flow: 'f', diff }
  const changes = [
    { do: 'range-mark', diff, ranges: [first] },
    { do: 'range-mark', diff, ranges: [second] },
    { do: 'range-unmark', diff, ranges: [first] },
    { do: 'range-mark', diff, ranges: [first, second] },
    { do: 'range-unmark', diff, ranges: [first, second] },
    { do: 'mark', ...step, step: 'both' },
    { do: 'mark', ...step, step: 'top' },
    // `top` keeps the range it shares.
    { do: 'unmark', flow: 'f', step: 'both' },
    { do: 'unmark', flow: 'f', step: 'top' },
    { do: 'mark', ...step, step: 'none' },
    { do: 'unmark', flow: 'f', step: 'none' },
  ] as Extract<Change, { do: 'mark' | 'unmark' | 'range-mark' | 'range-unmark' }>[]
  const told = (data: NonNullable<Page['feedback']['data']>) => ({
    steps: data.steps,
    own: Object.keys(data.reviewed.f ?? {}).sort(),
  })
  for (const change of changes) {
    const shown = told(withMark(tab.feedback.data!, change))
    await all.ask('review.answer', { root: all.repo.dir, id: all.id, change })
    await tab.feedback.reload()
    assert.deepEqual(shown, told(tab.feedback.data!), JSON.stringify(change))
  }
  await all.close()
})

test('a mark that is not saved goes back and says why, all of its ranges with it', async () => {
  const all = await ranged()
  const tab = await all.open()
  await tab.feedback.markRanges(all.diff, [rangesIn(tab, 'both')[1]], true)
  const before = stateOf(tab)
  assert.equal(before, 'both-.x top-. other-. none-')

  let refuse = (_: Error) => {}
  all.hold.answer = new Promise((_, reject) => (refuse = reject))
  const saving = tab.feedback.markRanges(all.diff, rangesIn(tab, 'both'), true)
  assert.equal(stateOf(tab), 'both+xx top+x other-. none-')
  refuse(new Error('the store is held'))
  assert.equal(await saving, false)
  assert.equal(stateOf(tab), before)
  assert.match(tab.feedback.failure!, /the store is held/)

  all.hold.answer = null
  assert.equal(await tab.feedback.markRanges(all.diff, rangesIn(tab, 'both'), true), true)
  assert.equal(tab.feedback.failure, null)
  assert.equal(stateOf(tab), 'both+xx top+x other-. none-')
  await all.close()
})

test('an outdated step goes by its own mark, and the ranges follow the code on screen', async () => {
  const all = await ranged()
  const tab = await all.open()
  await tab.feedback.markRanges(all.diff, rangesIn(tab, 'both'), true)
  all.repo.write('a.txt', long({ 2: 'second changed', 20: 'twentieth again' }))
  assert.equal(cli(all.store, ['refresh', all.id]).code, 0)
  await tab.poll()
  await until(() => tab.review!.diff !== all.diff && !!tab.feedback.data?.steps)
  await until(() => tab.feedback.data!.steps!.diff === tab.review!.diff)

  // Line 20 is outdated: what is left of `both` is marked, and the step is not.
  assert.equal(stateOf(tab), 'both-x top+x other-. none-')
  assert.equal(marksIn(tab, 'both').alone, true)
  assert.equal(marking(tab.feedback.data, tab.review!, 'f', 'both'), 'earlier')
  await tab.feedback.mark('f', 'both', tab.review!.diff, true)
  assert.equal(stateOf(tab), 'both+x top+x other-. none-')
  await all.close()
})
