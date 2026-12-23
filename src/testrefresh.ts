// What the tests of `flow-review refresh` share: a review of a real repository, and what they ask of it.
import { Repo, temp } from './testenv'
import { join } from 'node:path'
import { assert } from 'orca/testing'
import { cli, json, reviewOf, rowsOf, save, show, type Ref, type Row } from './testreview'

export type Comment = {
  id: string
  diff: string
  file: string
  side: string
  lines: [number, number]
  code: Row[]
}

/** A review of `r`'s uncommitted changes, and what the tests ask of it. */
export function review(r: Repo, refs: Ref[] | object = [], ...args: string[]) {
  const store = temp()
  const spec = Array.isArray(refs) ? reviewOf(refs) : refs
  const id = save(store, r.dir, spec, ...args)
  const { folder } = show(store, id)
  const feedback = () => json(join(folder, 'feedback.json'))
  const now = () => show(store, id)
  const answer = (change: object) => {
    const done = cli(store, ['answer', id], change)
    assert.equal(done.code, 0, done.err)
  }
  const refresh = () => {
    const done = cli(store, ['refresh', id])
    assert.equal(done.code, 0, done.err)
    return done.out
  }
  let made = 0
  /** Comments on the rows whose text is `texts`, the `nth` time (from 0) they are in the file. */
  function comment(file: string, texts: string[], nth = 0): string {
    const rows = rowsOf(store, id, file)
    const at = rows.flatMap((_, i) =>
      texts.every((t, n) => rows[i + n] && rows[i + n][0] + rows[i + n][3] === t) ? [i] : [],
    )[nth]
    assert.ok(at !== undefined, `${texts} is not in ${file}`)
    const name = `c${made++}`
    const { diff } = now()
    answer({
      do: 'comment-add',
      id: name,
      diff,
      file,
      rows: [at, at + texts.length - 1],
      text: name,
    })
    return name
  }
  const get = (name: string): Comment =>
    feedback().comments.find((c: Comment) => c.id === name) as Comment
  /** Where a comment is, as `file:first-last`, or `outdated`. */
  const at = (name: string) => {
    const c = get(name)
    return c.diff === now().diff ? `${c.file}:${c.lines.join('-')}` : 'outdated'
  }
  const check = () => cli(store, ['refresh', id, '--check']).out.trim()
  return { r, store, id, folder, feedback, now, answer, refresh, comment, get, at, check }
}
export const text = (...lines: string[]) => lines.map((l) => `${l}\n`).join('')
export const two = (f = 'x = 1', g = 'y = 2') =>
  text('def f():', `    ${f}`, '    return None', '', 'def g():', `    ${g}`, '    return None')

export function python(): Repo {
  const r = new Repo().write('a.py', two()).write('other.py', 'other\n')
  r.commit()
  return r.write('a.py', two('x = 3')).write('other.py', 'changed\n')
}
