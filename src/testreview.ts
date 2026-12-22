// What the CLI's tests share: running it, a small review, and reading what it stored.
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

/** The stored rows of one file, read the way docs/store.md says. */
export function rowsOf(store: string, id: string, path: string): Row[] {
  const review = show(store, id)
  const file = review.files.find((f: { path: string }) => f.path === path)
  assert.ok(file, `${path} is not stored`)
  return file.rows ? json(join(review.folder, 'diffs', review.diff, file.rows)) : []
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
