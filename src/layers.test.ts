// Which of the command's packages may import which: `core` stands alone, so any frontend can use it. And
// who knows the store's files.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MAY: Record<string, string[]> = {
  core: [],
  guide: [],
  store: ['core'],
  frontends: ['core', 'store'],
  cli: ['core', 'frontends', 'guide', 'store'],
}

for (const [name, may] of Object.entries(MAY))
  test(`${name} imports ${may.join(', ') || 'no other package'}`, () => {
    const folder = join(ROOT, name)
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.py'),
    )
    assert.ok(files.length)
    for (const file of files) {
      const text = readFileSync(join(folder, file), 'utf8')
      const named = [...text.matchAll(/^\s*(?:from|import) ([a-z_]+)/gm)].map((m) => m[1])
      const others = named.filter((n) => n in MAY && n !== name && !may.includes(n))
      assert.deepEqual(others, [], `${name}/${file}`)
    }
  })

test('only the store module opens the database, and the launcher is all else that has a path there', () => {
  const files = ['cli', 'core', 'frontends', 'guide', 'store', 'src', 'ui', 'scripts'].flatMap(
    (folder) =>
      readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
        .filter(
          (f) => /(\.(py|ts|mjs|sh)|flow-review)$/.test(f) && !/\.test\.ts$|(^|\/)test/.test(f),
        )
        .map((f) => join(folder, f)),
  )
  const having = (pattern: RegExp) =>
    files.filter((f) => pattern.test(readFileSync(join(ROOT, f), 'utf8'))).sort()
  assert.deepEqual(having(/sqlite3|reviews\.db/), ['store/storage.py'])
  assert.deepEqual(having(/\bstorage\.(store|database|connect)\(|storage\.connections/), [
    'store/launcher.py',
  ])
  assert.deepEqual(having(/\bstoreFolder\(/), ['src/worker.ts'])
  const worker = readFileSync(join(ROOT, 'src/worker.ts'), 'utf8')
  assert.ok(!/join\((store|storeFolder)/.test(worker))
})

test('core and the shared guide name no frontend', () => {
  const files = readdirSync(join(ROOT, 'core')).filter(
    (f) => /\.py$/.test(f) && f !== '__init__.py',
  )
  for (const file of [...files.map((f) => join('core', f)), 'guide/writing.txt'])
    assert.ok(!/\borca\b|viewer\.html/i.test(readFileSync(join(ROOT, file), 'utf8')), file)
})
