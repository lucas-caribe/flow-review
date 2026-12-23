// What the CLI's tests share: running it, a small review, and reading what it stored. A test that has to
// look into the database, or break it, does so with the command's own packages (`inStore`).
import { CLI, run, type Ran } from './testenv'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { assert } from 'orca/testing'

export type Row = [' ' | '+' | '-', number | null, number | null, string]
export type Ref = { file: string; lines: unknown; side?: string }

/** Runs the CLI on the store in `store`. */
export const cli = (store: string, args: string[], input?: unknown, cwd?: string): Ran =>
  run(CLI, args, {
    cwd,
    input: typeof input === 'string' ? input : input === undefined ? '' : JSON.stringify(input),
    env: { FLOW_REVIEW_HOME: store },
  })

/** A review with one flow, `f`, of one step, `s`, that holds `refs`. */
export const reviewOf = (refs: Ref[], extra: object = {}) => ({
  title: 'A change',
  flows: [{ id: 'f', name: 'Flow', steps: [{ id: 's', label: 'Step', refs }] }],
  ...extra,
})

/** Saves `review` and answers its id; `args` holds --base, --update and the like. */
export function save(store: string, repo: string, review: unknown, ...args: string[]): string {
  const done = cli(store, ['save', '-', '--repo', repo, ...args], review)
  assert.equal(done.code, 0, done.err)
  return /^(?:saved|updated) review (\S+):/.exec(done.out)![1]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON, read as each test needs
export const json = (file: string): any => JSON.parse(readFileSync(file, 'utf8'))
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above
export function show(store: string, id: string): any {
  const done = cli(store, ['show', id, '--json'])
  assert.equal(done.code, 0, done.err)
  return JSON.parse(done.out)
}

/** The stored rows of one file. */
export function rowsOf(store: string, id: string, path: string): Row[] {
  const review = show(store, id)
  const file = review.files.find((f: { path: string }) => f.path === path)
  assert.ok(file, `${path} is not stored`)
  return file.rows ? JSON.parse(cli(store, ['rows', id, review.diff, file.rows]).out) : []
}

/** Every file and folder under `dir`, with its mode and, for a file, its text. */
export function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const p = join(e.parentPath, e.name)
    const mode = (statSync(p).mode & 0o777).toString(8)
    out[p.slice(dir.length + 1)] = e.isFile() ? `${mode} ${readFileSync(p, 'utf8')}` : mode
  }
  return out
}

/** Python that can import the command's packages, as the entry point does. */
export const PACKAGES = `
import json, os, sys
sys.path.insert(0, ${JSON.stringify(join(CLI, '../..'))})
sys.dont_write_bytecode = True
from store import storage
`
/** Runs Python on the store, with `storage` at hand. */
export const inPython = (store: string, code: string, input = ''): Ran =>
  run('python3', ['-I', '-c', PACKAGES + code], { input, env: { FLOW_REVIEW_HOME: store } })
export function inStore(store: string, code: string, input?: unknown): string {
  const done = inPython(store, code, input === undefined ? '' : JSON.stringify(input))
  assert.equal(done.code, 0, done.err)
  return done.out
}

/** Replaces what the store holds of a review: `body` is an object, or a text as it is. */
export function rewrite(
  store: string,
  table: 'reviews' | 'feedback',
  id: string,
  body: unknown,
): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const key = table === 'reviews' ? 'id' : 'review'
  inStore(
    store,
    `
id, text = json.load(sys.stdin)
with storage.writing():
    assert storage.execute("UPDATE ${table} SET body = ? WHERE ${key} = ?", text, id) == 1
    storage.changed("${table}")
`,
    [id, text],
  )
}

/** The ids of the diffs a review has. */
export const diffsOf = (store: string, id: string): string[] =>
  JSON.parse(
    inStore(
      store,
      `print(json.dumps([d for d, in storage.query("SELECT id FROM diffs WHERE review = ? ORDER BY id", "${id}")]))`,
    ),
  )

/** All that the store holds, by table: the rows of the review `id`, or every row. */
export const contents = (store: string, id?: string): Record<string, unknown[][]> =>
  JSON.parse(
    inStore(
      store,
      `
only = json.load(sys.stdin)
out = {}
for table, in storage.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'"):
    rows = storage.query(f"SELECT * FROM {table}")
    if only:
        rows = [r for r in rows if r[0] == only]
    out[table] = sorted([c.hex() if isinstance(c, bytes) else c for c in r] for r in rows)
print(json.dumps(out))
`,
      id ?? null,
    ),
  )
