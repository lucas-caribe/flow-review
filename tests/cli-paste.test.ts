// `flow-review paste` and the rounds of a review on the HTML page: what the page hands back is stored, and the
// next page has it. The page's own script writes the prompts here (tests/testpage.ts).
import { Repo, temp } from './testenv'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { exported, open } from './testpage'
import { cli, contents, save, show } from './testreview'
import { text } from './testrefresh'

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`)
const FENCE = '```flow-review-state'

/** A review with a step of two ranges (`f/two`: lines 10 and 40 of a.txt), one of one range (`f/one`: b.txt), one with no
 *  code (`f/none`), lines in no flow (c.txt) and two tests. */
function start(...args: string[]) {
  const store = temp()
  const repo = new Repo()
  for (const f of ['a.txt', 'b.txt', 'c.txt']) repo.write(f, text(...numbered(60)))
  repo.commit()
  const change = (file: string, lines: Record<number, string>) => {
    const all = numbered(60)
    for (const [n, line] of Object.entries(lines)) all[Number(n) - 1] = line
    repo.write(file, text(...all))
  }
  change('a.txt', { 10: 'first', 40: 'second' })
  change('b.txt', { 5: 'bee' })
  change('c.txt', { 5: 'sea' })
  const steps = [
    {
      id: 'two',
      label: 'Two',
      refs: [
        { file: 'a.txt', lines: [1, 20] },
        { file: 'a.txt', lines: [30, 60] },
      ],
    },
    { id: 'one', label: 'One', refs: [{ file: 'b.txt', lines: [5, 5] }] },
    { id: 'none', label: 'None' },
  ]
  const tests = ['t1', 't2'].map((id) => ({ id, title: `Test ${id}`, flow: 'f' }))
  const review = { title: 'A change', flows: [{ id: 'f', name: 'Flow', steps }], tests }
  const id = save(store, repo.dir, review, ...args)
  const paste = (what: string) => {
    const done = cli(store, ['paste', '-'], what)
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  /** Loads the present code into the review, with the same references. */
  const update = () => save(store, repo.dir, review, '--update', id)
  const page = () => open(exported(store, id))
  const feedback = () => show(store, id).feedback
  return { store, repo, id, change, paste, update, page, feedback }
}
const blockOf = (prompt: string) =>
  JSON.parse(prompt.slice(prompt.lastIndexOf(FENCE) + FENCE.length, prompt.lastIndexOf('```')))
const promptOf = (block: unknown) => `${FENCE}\n${JSON.stringify(block)}\n\`\`\`\n`

/** What a reviewer does in a first round. */
function review(page: ReturnType<typeof open>) {
  page.mark('f/one')
  page.markRange('f/two', 0)
  page.mark('u:c.txt')
  page.test('t1', 'pass')
  page.test('t2', 'fail', 'It broke.')
  page.comment('a.txt', 'second', 'Why?')
  page.comment('b.txt', 'line 7', 'Two lines', 'line 8')
  page.note('Nearly there.')
}

test('a second round has the marks, results, comments, drafts and replies of the first', () => {
  const s = start()
  const first = s.page()
  review(first)
  const out = s.paste(first.submit())
  assert.ok(out.includes(`read: round 1 of review ${s.id}`), out)
  assert.ok(out.includes('2 comments, 1 failed check'), out)
  const send = /--send (\S+)/.exec(out)![1]
  // A comment written after Submit comes back by Copy state, as a draft.
  first.comment('a.txt', 'line 12', 'A draft')
  assert.ok(s.paste(first.copyState()).includes('progress only: 1 draft comment'))
  const replies = [
    { n: 1, status: 'fixed', text: 'Done' },
    { n: 'F1', status: 'question', text: 'Which card?' },
  ]
  const replied = cli(s.store, ['reply', s.id, '-', '--send', send], replies)
  assert.equal(replied.code, 0, replied.err)
  const second = s.page()
  assert.equal(second.round(), 2)
  assert.deepEqual(second.steps(), { 'f/two': '', 'f/one': '✓', 'f/none': '', 'u:c.txt': '✓' })
  assert.deepEqual(second.ranges('f/two'), [
    ['a.txt:6\u201316', true],
    ['a.txt:36\u201344', false],
  ])
  assert.deepEqual(second.results(), { t1: 'pass', t2: 'fail' })
  assert.deepEqual(second.comments(), [['A draft', 'a.txt L12', false]])
  assert.deepEqual(second.answered(), [
    ['1', 'Why?', true, 'fixed: Done'],
    ['2', 'Two lines', true, null],
  ])
  assert.deepEqual(second.run('return PRIOR.failed'), [
    { f: '1', id: 't2', note: 'It broke.', reply: { status: 'question', text: 'Which card?' } },
  ])
})

test('a changed range alone loses its mark, and the steps say what changed', () => {
  const s = start()
  const first = s.page()
  first.mark('f/two')
  first.mark('f/one')
  first.test('t1', 'pass')
  s.paste(first.submit())
  s.change('a.txt', { 10: 'first', 40: 'another' })
  s.update()
  const second = s.page()
  assert.deepEqual(second.steps(), { 'f/two': 'stale', 'f/one': '✓', 'f/none': '', 'u:c.txt': '' })
  assert.deepEqual(second.ranges('f/two'), [
    ['a.txt:6\u201314', true],
    ['a.txt:36\u201344', false],
  ])
  assert.deepEqual(second.results(), { t1: 'was pass', t2: '' })
})

test('lines that only moved keep their marks and their comments', () => {
  const s = start()
  const first = s.page()
  first.mark('f/one')
  first.comment('b.txt', 'bee', 'Here')
  s.paste(first.submit())
  s.repo.write('b.txt', text('new', 'top', ...numbered(60).map((l, i) => (i === 4 ? 'bee' : l))))
  const steps = show(s.store, s.id).flows[0].steps
  assert.equal(steps[1].refs[0].lines[0], 5)
  assert.equal(cli(s.store, ['refresh', s.id]).code, 0)
  const second = s.page()
  assert.equal(second.steps()['f/one'], '✓')
  assert.deepEqual(second.answered(), [['1', 'Here', true, null]])
})

test('what is taken back on the page is taken back in the store', () => {
  const s = start()
  const first = s.page()
  review(first)
  first.mark('f/none')
  s.paste(first.copyState())
  const again = s.page()
  assert.equal(again.steps()['f/none'], '✓')
  again.mark('f/one')
  again.mark('f/none')
  again.markRange('f/two', 0)
  again.test('t1', '')
  again.remove('Why?')
  again.note('')
  s.paste(again.copyState())
  const last = s.page()
  assert.deepEqual(last.steps(), { 'f/two': '', 'f/one': '', 'f/none': '', 'u:c.txt': '✓' })
  assert.deepEqual(last.results(), { t1: '', t2: 'fail' })
  assert.deepEqual(last.comments(), [['Two lines', 'b.txt L7-8', false]])
  assert.equal(s.feedback().overall, '')
})

test('a comment that was sent stays, whatever a page removes', () => {
  const s = start()
  const first = s.page()
  first.comment('b.txt', 'bee', 'Here')
  const prompt = first.submit()
  s.paste(prompt)
  const [{ id }] = s.feedback().comments
  s.paste(promptOf({ ...blockOf(s.page().copyState()), removed: [id] }))
  assert.equal(s.feedback().comments.length, 1)
})

test('the same paste twice changes nothing', () => {
  const s = start()
  const page = s.page()
  review(page)
  const prompt = page.submit()
  s.paste(prompt)
  const before = contents(s.store)
  assert.ok(s.paste(prompt).startsWith('read already: round 1'))
  // The words around the block do not make it another one.
  assert.ok(s.paste(`Here:\r\n${prompt.replaceAll('\n', '\r\n')}`).startsWith('read already'))
  assert.deepEqual(contents(s.store), before)
})

test('the whole prompt, the fenced block and the block alone store the same', () => {
  const s = start()
  const page = s.page()
  review(page)
  const prompt = page.submit()
  const block = blockOf(prompt)
  const answers = [prompt, promptOf(block), JSON.stringify(block)].map((form) => {
    const t = start()
    const { id, diff } = show(t.store, t.id)
    const own = (what: string) => what.replaceAll(s.id, id).replaceAll(block.diff, diff)
    t.paste(own(form))
    const { feedback } = show(t.store, t.id)
    assert.equal(feedback.sends.length, 1)
    assert.deepEqual(Object.keys(feedback.sends[0].numbers), ['1', '2', 'F1'])
    return {
      comments: feedback.comments.map((c: Record<string, unknown>) => [
        c.text,
        c.file,
        c.lines,
        c.code,
      ]),
      ranges: feedback.ranges.map((r: Record<string, unknown>) => [r.file, r.rows]),
      tests: Object.values(feedback.tests as Record<string, { result: string }>).map(
        (t) => t.result,
      ),
      overall: feedback.overall,
    }
  })
  assert.deepEqual(answers[1], answers[0])
  assert.deepEqual(answers[2], answers[0])
  assert.equal(answers[0].comments.length, 2)
})

test('a file with a byte order mark is read, and one that is not text or not there is refused', () => {
  const s = start()
  const file = join(temp(), 'prompt.md')
  writeFileSync(file, `\ufeff${s.page().submit()}`)
  assert.equal(cli(s.store, ['paste', file]).code, 0)
  writeFileSync(file, new Uint8Array([0xff, 0xfe, 0]))
  assert.ok(cli(s.store, ['paste', file]).err.includes('is not UTF-8 text'))
  assert.ok(cli(s.store, ['paste', join(temp(), 'none')]).err.includes('cannot read'))
})

test('a prompt that quotes a block is read by its own block, the last one', () => {
  const s = start()
  const page = s.page()
  const quoted = `Look at this:\n${FENCE}\n{"v": 2}\n\`\`\`\nwell?`
  page.comment('b.txt', 'bee', quoted)
  s.paste(page.submit())
  assert.equal(s.feedback().comments[0].text, quoted)
})

test('a paste that is no page prompt, or a changed one, stores nothing', () => {
  const s = start()
  const page = s.page()
  review(page)
  const prompt = page.submit()
  const good = blockOf(prompt)
  const before = contents(s.store)
  const [comment] = good.comments
  const having = (part: object) => promptOf({ ...good, ...part })
  const without = (key: string) =>
    promptOf(Object.fromEntries(Object.entries(good).filter(([k]) => k !== key)))
  const bad: [string, RegExp][] = [
    ['', /no flow-review-state block/],
    ['Please fix it', /no flow-review-state block/],
    [`${FENCE}\nnot json\n\`\`\``, /JSON/i],
    [prompt.slice(0, prompt.lastIndexOf('"failed"')), /JSON/i],
    [promptOf([]), /not an object/],
    [promptOf({ ...good, v: 1 }), /earlier flow-review/],
    [having({ v: 3 }), /version/],
    [having({ v: '2' }), /version/],
    [having({ review: '../../etc' }), /"review"/],
    [having({ diff: "x' OR 1" }), /"diff"/],
    [having({ round: 0 }), /"round"/],
    [having({ round: 1e99 }), /"round"/],
    [having({ sent: 'yes' }), /"sent"/],
    [having({ steps: { a: 1 } }), /"steps"/],
    [having({ reviewed: [1] }), /"reviewed"/],
    [having({ ranges: [['a.txt', -1, 2]] }), /"ranges"/],
    [having({ ranges: [['a.txt', 1]] }), /"ranges"/],
    [having({ comments: ['x'] }), /comment/],
    [having({ comments: [{ ...comment, id: '../x' }] }), /comment/],
    [having({ comments: [comment, comment] }), /one id/],
    [having({ comments: [{ ...comment, text: ' ' }] }), /no text/],
    [having({ comments: [{ ...comment, text: '\ud800' }] }), /no text/],
    [having({ comments: [{ ...comment, code: [] }] }), /"code"/],
    [having({ comments: [{ ...comment, code: [['*', 1, 1, 'x']] }] }), /"code"/],
    [having({ comments: [{ ...comment, rows: [1] }] }), /"rows"/],
    [having({ comments: [{ ...comment, rows: [0, 10 ** 8] }] }), /./],
    [having({ comments: [{ ...comment, rows: [5, 2] }] }), /./],
    [having({ ranges: [['a.txt', 0, 10 ** 8]] }), /./],
    [having({ tests: { t1: { result: 'maybe', note: '', fp: '' } } }), /"result"/],
    [having({ failed: [{ id: 't1', title: 'x' }] }), /not failed/],
    [having({ removed: [5] }), /"removed"/],
    [having({ overall: 5 }), /"overall"/],
    ...['steps', 'comments', 'tests', 'failed', 'removed'].map((k): [string, RegExp] => [
      without(k),
      new RegExp(`"${k}"`),
    ]),
  ]
  for (const [what, why] of bad) {
    const done = cli(s.store, ['paste', '-'], what)
    assert.equal(done.code, 1, `${what.slice(-300)}\n${done.out}${done.err}`)
    assert.match(done.err, why)
    assert.ok(!done.err.includes('Traceback'), done.err)
  }
  assert.deepEqual(contents(s.store), before)
})

test('a review the store does not have is refused', () => {
  const s = start()
  const done = cli(temp(), ['paste', '-'], s.page().submit())
  assert.notEqual(done.code, 0)
  assert.ok(!done.err.includes('Traceback'), done.err)
})

test('a paste of an earlier page goes to where its code is, and never on a guess', () => {
  const s = start()
  const early = s.page()
  early.mark('f/two')
  early.mark('f/one')
  early.comment('a.txt', 'first', 'Moves')
  early.comment('a.txt', 'second', 'Gone')
  s.repo.write(
    'a.txt',
    text('new', ...numbered(60).map((l, i) => (i === 9 ? 'first' : i === 39 ? 'other' : l))),
  )
  assert.equal(cli(s.store, ['refresh', s.id]).code, 0)
  const out = s.paste(early.submit())
  assert.ok(out.includes('an earlier version of the code'), out)
  const page = s.page()
  assert.equal(page.steps()['f/one'], '✓')
  assert.equal(page.steps()['f/two'], 'stale')
  assert.deepEqual(
    page.ranges('f/two').map(([, on]) => on),
    [true],
  )
  assert.deepEqual(page.answered(), [
    ['1', 'Moves', true, null],
    ['2', 'Gone', false, null],
  ])
})

test('a paste of a diff the store no longer has keeps the comments with their code', () => {
  const s = start()
  const page = s.page()
  review(page)
  const block = {
    ...blockOf(page.submit()),
    diff: `${blockOf(page.submit()).diff.slice(0, -4)}0000`,
  }
  const out = s.paste(promptOf(block))
  assert.ok(out.includes('left out:'), out)
  const { comments } = s.feedback()
  assert.deepEqual(
    comments.map((c: { text: string }) => c.text),
    ['Why?', 'Two lines'],
  )
  assert.equal(comments[0].code[0][3], block.comments[0].code[0][3])
  assert.equal(s.page().comments().length + s.page().answered().length, 2)
})

test('the browser that wrote the first round and a new one show the same second round', () => {
  const s = start()
  const browser = new Map<string, string>()
  const first = open(exported(s.store, s.id), browser)
  review(first)
  s.paste(first.submit())
  s.change('a.txt', { 10: 'changed again', 40: 'second' })
  s.update()
  const html = exported(s.store, s.id)
  const look = (page: ReturnType<typeof open>) => [
    page.steps(),
    page.ranges('f/two'),
    page.results(),
    page.comments(),
    page.answered(),
    page.round(),
  ]
  assert.deepEqual(look(open(html, browser)), look(open(html)))
})

test('the page and Orca share one store: an answer of one is on the other', () => {
  const s = start()
  const answer = { do: 'overall', text: 'From the tab' }
  const done = cli(s.store, ['answer', s.id], answer)
  assert.equal(done.code, 0, done.err)
  assert.ok(s.page().submit().includes('**Overall:** From the tab'))
})
