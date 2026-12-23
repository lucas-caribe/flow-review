// Which of the command's packages may import which: `core` stands alone, so any frontend can use it.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MAY: Record<string, string[]> = {
  core: [],
  guide: [],
  store: ['core'],
  cli: ['core', 'guide', 'store'],
}

for (const [name, may] of Object.entries(MAY))
  test(`${name} imports ${may.join(', ') || 'no other package'}`, () => {
    const folder = join(ROOT, name)
    const files = readdirSync(folder).filter((f) => f.endsWith('.py'))
    assert.ok(files.length)
    for (const file of files) {
      const text = readFileSync(join(folder, file), 'utf8')
      const named = [...text.matchAll(/^\s*(?:from|import) ([a-z_]+)/gm)].map((m) => m[1])
      const others = named.filter((n) => n in MAY && n !== name && !may.includes(n))
      assert.deepEqual(others, [], `${name}/${file}`)
    }
  })

test('core and the shared guide name no frontend', () => {
  const files = readdirSync(join(ROOT, 'core')).filter(
    (f) => /\.py$/.test(f) && f !== '__init__.py',
  )
  for (const file of [...files.map((f) => join('core', f)), 'guide/writing.txt'])
    assert.ok(!/\borca\b|viewer\.html/i.test(readFileSync(join(ROOT, file), 'utf8')), file)
})
