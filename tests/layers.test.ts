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

const slashed = (path: string): string => path.replaceAll('\\', '/')

/** The files under `folder` whose text, comments and docstrings aside, matches `pattern`. */
function reaching(folder: string, pattern: RegExp): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => /(\.(py|txt|ts|mjs|sh|html|css)|flow-review)$/.test(f))
    .map((f) => slashed(join(folder, f)))
    .filter((f) =>
      pattern.test(
        readFileSync(join(ROOT, f), 'utf8').replace(/"""[\s\S]*?"""|^\s*(#|\/\/).*$/gm, ''),
      ),
    )
}

const ORCA_FOLDER = /frontends\W+orca\b|from frontends import .*\borca\b/
const HTML_FOLDER = /frontends\W+html\b|\.\.\/html\/|from frontends import .*\bhtml\b/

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
    if (name !== 'frontends') assert.deepEqual(reaching(name, ORCA_FOLDER), [])
    else {
      assert.deepEqual(reaching('frontends/html', ORCA_FOLDER), [])
      assert.deepEqual(reaching('frontends/orca', HTML_FOLDER), [])
    }
  })

test('only the store module opens the database, and the launcher is all else that has a path there', () => {
  const files = ['cli', 'core', 'frontends', 'guide', 'store'].flatMap((folder) =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .filter(
        (f) => /(\.(py|ts|mjs|sh)|flow-review)$/.test(f) && !/\.test\.ts$|(^|[\\/])test/.test(f),
      )
      .map((f) => slashed(join(folder, f))),
  )
  const having = (pattern: RegExp) =>
    files.filter((f) => pattern.test(readFileSync(join(ROOT, f), 'utf8'))).sort()
  assert.deepEqual(having(/sqlite3|reviews\.db/), ['store/storage.py'])
  assert.deepEqual(having(/\bstorage\.(store|database|connect)\(|storage\.connections/), [
    'store/launcher.py',
  ])
  assert.deepEqual(having(/\bstoreFolder\(/), ['frontends/orca/src/worker.ts'])
  const worker = readFileSync(join(ROOT, 'frontends/orca/src/worker.ts'), 'utf8')
  assert.ok(!/join\((store|storeFolder)/.test(worker))
})

test('core and the shared guide name no frontend', () => {
  const files = readdirSync(join(ROOT, 'core')).filter(
    (f) => /\.py$/.test(f) && f !== '__init__.py',
  )
  for (const file of [...files.map((f) => join('core', f)), 'guide/writing.txt'])
    assert.ok(!/\borca\b|viewer\.html/i.test(readFileSync(join(ROOT, file), 'utf8')), file)
})
