// What the tests of the plugin and of the HTML page share: a small review, and the `flow-review` command run
// on a store, from its saved answers (tests/testcommand.ts).
import { TEST_HOME, type Told } from './testenv'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { assert } from 'orca/testing'
import { take } from './testcommand'

export type Row = [' ' | '+' | '-', number | null, number | null, string]
export type Ref = { file: string; lines: unknown; side?: string }

/** Runs the command on the store in `store`. */
export function cli(store: string, args: string[], input?: unknown, cwd = TEST_HOME): Told {
  const given = typeof input === 'string' ? input : input === undefined ? '' : JSON.stringify(input)
  const session = process.env.ORCA_AGENT_SESSION_ID
  const env = session ? { ORCA_AGENT_SESSION_ID: session } : {}
  return take({ store, args, given, cwd, env }) as Told
}

/** A review with one flow, `f`, of one step, `s`, that holds `refs`. */
export const reviewOf = (refs: Ref[], extra: object = {}) => ({
  title: 'A change',
  flows: [{ id: 'f', name: 'Flow', steps: [{ id: 's', label: 'Step', refs }] }],
  ...extra,
})

export const text = (...lines: string[]) => lines.map((l) => `${l}\n`).join('')

/** Saves `review` and answers its id; `args` holds --base, --update and the like. */
export function save(store: string, repo: string, review: unknown, ...args: string[]): string {
  const done = cli(store, ['save', '-', '--repo', repo, ...args], review)
  assert.equal(done.code, 0, done.err)
  return /^(?:saved|updated) review (\S+):/.exec(done.out)![1]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored JSON, read as each test needs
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
    out[p.slice(dir.length + 1).replaceAll('\\', '/')] = e.isFile()
      ? `${mode} ${readFileSync(p, 'utf8')}`
      : mode
  }
  return out
}

/** Replaces what the store holds of a review: `body` is an object, or a text as it is. */
export const rewrite = (
  store: string,
  table: 'reviews' | 'feedback',
  id: string,
  body: unknown,
): unknown => take({ store, rewrite: [table, id, body] })

/** Runs one statement on the store. */
export const inStore = (store: string, sql: string): unknown => take({ store, sql })

/** All that the store holds, by table. */
export const contents = (store: string): Record<string, unknown[][]> =>
  take({ store, contents: null }) as Record<string, unknown[][]>
