// The diff's font (frontends/orca/ui/typography.ts).
import { assert, test } from 'orca/testing'
import { codeStyle, followTypography, type CodeStyle, type Typography } from '../typography'

const font = (more: Partial<Typography> = {}): Typography => ({
  cssFontFamily: '"Fira Code", monospace',
  fontSize: 14,
  fontWeight: '450',
  lineHeight: 22,
  fontLigatures: true,
  ...more,
})
/** Lets the promises that are ready run. */
const settle = () => new Promise((done) => setTimeout(done, 0))

test("the editor's font, size, weight, line height and ligatures become the code's", () => {
  assert.deepEqual(codeStyle(font()), {
    rowHeight: 22,
    vars: {
      '--code-font': '"Fira Code", monospace',
      '--code-size': '14px',
      '--code-weight': '450',
      '--code-line': '22px',
      '--code-ligatures': 'normal',
      '--code-features': 'normal',
    },
  })
  assert.equal(codeStyle(font({ fontLigatures: false }))!.vars['--code-ligatures'], 'none')
})

test('a line height of 0 is automatic, a small one multiplies the size', () => {
  assert.equal(codeStyle(font({ lineHeight: 0 }))!.rowHeight, 19)
  assert.equal(codeStyle(font({ lineHeight: 0 }), true)!.rowHeight, 21)
  assert.equal(codeStyle(font({ lineHeight: 2 }))!.rowHeight, 28)
  assert.equal(codeStyle(font({ fontSize: 0 })), null)
})

test('the font is applied when the page opens and after each change', async () => {
  let change = (_: Typography) => {}
  const got: CodeStyle[] = []
  await followTypography(
    {
      host: { has: () => true, call: async () => font() },
      on: (_, handler) => (change = handler),
    },
    (s) => got.push(s),
  )
  change(font({ fontSize: 18, lineHeight: 30 }))
  assert.deepEqual(
    got.map((s) => [s.vars['--code-size'], s.rowHeight]),
    [
      ['14px', 22],
      ['18px', 30],
    ],
  )
})

test('a change that comes before the first answer wins over it', async () => {
  let answer = (_: Typography) => {}
  let change = (_: Typography) => {}
  const got: number[] = []
  const done = followTypography(
    {
      host: { has: () => true, call: () => new Promise((r) => (answer = r)) },
      on: (_, handler) => (change = handler),
    },
    (s) => got.push(s.rowHeight),
  )
  change(font({ lineHeight: 30 }))
  answer(font())
  await done
  await settle()
  assert.deepEqual(got, [30])
})

test('an Orca without the call keeps the font of the stylesheet', async () => {
  await followTypography(
    {
      host: { has: () => false, call: () => Promise.reject(new Error('not asked')) },
      on: () => assert.fail('no event to listen to'),
    },
    () => assert.fail('no font to apply'),
  )
})
