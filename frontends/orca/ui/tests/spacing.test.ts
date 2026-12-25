// The sizes in the stylesheets (frontends/orca/ui/*.css) come from the variables of theme.css: every font size,
// corner radius, margin, padding, gap and inset. A plain number of px has its reason in a comment right
// before it. Spacing stays on a 4px grid, reason or not: 0, 2 (a hairline) or a multiple of 4, sign
// ignored, inside calc() too. 1px is free: it makes room for a border.
import { readdirSync, readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const ui = new URL('../', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, ui), 'utf8')
const sheets = readdirSync(ui).filter((f) => f.endsWith('.css'))

const SPACING = /^(margin|padding|inset)(-[a-z-]+)?$|^((row|column)-)?gap$/
/** Each family of variables, and the properties that take it. */
const FAMILIES: [variable: string, property: RegExp][] = [
  ['text', /^font(-size)?$/],
  ['radius', /^border-([a-z]+-)*radius$/],
  ['space', new RegExp(`${SPACING.source}|^(top|right|bottom|left)$`)],
]

/** The variables of theme.css for sizes, as `space 8` to `--space-2`. */
function sizes(theme: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, name, family, px] of theme.matchAll(
    /^ *(--(text|space|radius)[\w-]*): ([\d.]+)px;/gm,
  ))
    found.set(`${family} ${Number(px)}`, name)
  return found
}

type Declaration = { at: string; property: string; value: string; reason: boolean }

/** Each declaration, and whether a comment stands right before it. */
function declarations(css: string): Declaration[] {
  const found: Declaration[] = []
  // A comment can hold what looks like a rule: each one is a mark while the rules are read.
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '@@')
  // Innermost blocks only: a rule inside @media starts after the @media's own brace.
  for (const [, before, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = before.replaceAll('@@', '').trim().replace(/\s+/g, ' ')
    for (const [, reason, property, value] of body.matchAll(/(@@\s*)?([\w-]+)\s*:\s*([^;@]+)/g)) {
      const at = `${selector} { ${property}: ${value.trim().replace(/\s+/g, ' ')} }`
      found.push({ at, property, value, reason: !!reason })
    }
  }
  return found
}

const numbers = (value: string) => [...value.matchAll(/(\d*\.?\d+)px/g)].map((m) => Number(m[1]))

/** Each spacing off the grid. */
const offGrid = (css: string) =>
  declarations(css)
    .filter((d) => SPACING.test(d.property))
    .filter((d) => numbers(d.value).some((n) => n > 2 && n % 4 !== 0) || /\d\.\d+px/.test(d.value))
    .map((d) => d.at)

/** Each plain size without a reason, with the variable that holds it, when one does. */
function plainSizes(css: string, known: Map<string, string>): string[] {
  const found: string[] = []
  for (const { at, property, value, reason } of declarations(css)) {
    const family = FAMILIES.find(([, properties]) => properties.test(property))?.[0]
    if (!family || reason) continue
    // `font` holds the height of the line too, after the slash.
    const sized = property === 'font' ? value.split('/')[0] : value
    for (const n of numbers(sized).filter((n) => n > 1)) {
      const name = known.get(`${family} ${n}`)
      found.push(`${at}: ${name ? `${n}px is var(${name})` : `${n}px needs its reason`}`)
    }
  }
  return found
}

for (const file of sheets) {
  test(`${file}: every margin, padding, gap and inset is 0, 2 or a multiple of 4 px`, () => {
    assert.deepEqual(offGrid(read(file)), [])
  })

  test(`${file}: font sizes, spacing and corners come from the theme, or say why not`, () => {
    assert.deepEqual(plainSizes(read(file), sizes(read('theme.css'))), [])
  })
}

test('the theme has every size that a stylesheet names', () => {
  const known = new Set(sizes(read('theme.css')).values())
  for (const file of sheets)
    for (const [, name] of read(file).matchAll(/var\((--(?:text|space|radius)[\w-]*)/g))
      assert.ok(known.has(name), `${file} names ${name}`)
})

test('the theme names only variables of its own and of Orca, so it stands without the other stylesheets', () => {
  const theme = read('theme.css')
  const own = new Set([...theme.matchAll(/^ *(--[\w-]+):/gm)].map((m) => m[1]))
  for (const [, name] of theme.matchAll(/var\((--[\w-]+)/g))
    assert.ok(own.has(name) || name.startsWith('--orca-'), name)
})

test('both pages link every stylesheet, in the same order: the theme first, the labels last', () => {
  const links = (page: string) =>
    [...read(page).matchAll(/<link rel="stylesheet" href="\.\/([\w-]+\.css)"/g)].map((m) => m[1])
  const linked = links('sidebar.html')
  assert.deepEqual(links('review.html'), linked)
  assert.deepEqual([...linked].sort(), [...sheets].sort())
  assert.equal(linked[0], 'theme.css')
  assert.equal(linked.at(-1), 'labels.css')
})

test('the check of the grid names the selector and the declaration, calc() included', () => {
  const css =
    '.a { margin: 4px -8px; gap: 2px }\n@media (x) { .b, .c { padding: calc(100% - 6px) } }'
  assert.deepEqual(offGrid(css), ['.b, .c { padding: calc(100% - 6px) }'])
  assert.deepEqual(offGrid('.d { inset: 0 3px; column-gap: 1.5px; width: 7px }'), [
    '.d { inset: 0 3px }',
    '.d { column-gap: 1.5px }',
  ])
})

test('the check of plain sizes names the variable, and takes a comment as the reason', () => {
  const known = sizes('  --text-hint: 11px;\n  --space-2: 8px; /* a */\n  --radius: 6px;\n')
  const css = `.a { font: 500 11px/18px var(--mono); width: 8px }
    .b { margin: 0 -8px; border-radius: calc(6px - 1px) }
    .c { /* The arrow. */ padding-left: 36px; top: 36px }`
  assert.deepEqual(plainSizes(css, known), [
    '.a { font: 500 11px/18px var(--mono) }: 11px is var(--text-hint)',
    '.b { margin: 0 -8px }: 8px is var(--space-2)',
    '.b { border-radius: calc(6px - 1px) }: 6px is var(--radius)',
    '.c { top: 36px }: 36px needs its reason',
  ])
})
