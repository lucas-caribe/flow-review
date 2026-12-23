// `flow-review refresh` over many random edits, and over a long file.
import { Repo } from './testenv'
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { rowsOf, type Row } from './testreview'
import { review, text, type Comment } from './testrefresh'

/** Repeatable random numbers. */
function dice(seed: number) {
  let n = seed
  return (below: number) => {
    n = (n * 1103515245 + 12345) % 2147483648
    return Math.floor((n / 2147483648) * below)
  }
}

test('through many random edits no comment is lost, and each one placed has its text there', () => {
  let placed = 0
  let outdated = 0
  for (const seed of [1, 2, 3, 4]) {
    const roll = dice(seed)
    const line = () => ['', '}', 'return None', `x = ${roll(6)}`, `call_${roll(500)}()`][roll(5)]
    const file = () => Array.from({ length: 30 }, line)
    const r = new Repo()
    let files: Record<string, string[]> = { 'a.txt': file(), 'b.txt': file() }
    const write = () => {
      for (const name of readdirSync(r.dir)) if (name !== '.git') rmSync(join(r.dir, name))
      for (const [name, lines] of Object.entries(files)) r.write(name, text(...lines))
    }
    const edit = () => {
      for (const lines of Object.values(files))
        for (let n = roll(4); n > 0; n--)
          lines.splice(roll(lines.length + 1), roll(3), ...Array.from({ length: roll(3) }, line))
    }
    write()
    r.commit()
    edit()
    files['new.txt'] = file()
    write()
    const t = review(r)
    // Every selection of one to three rows that a comment can have.
    const { diff } = t.now()
    const comments = t.now().files.flatMap(({ path }: { path: string }) => {
      const rows = rowsOf(t.store, t.id, path)
      return rows.flatMap((_, i) =>
        [1, 2, 3].flatMap((n) => {
          const code = rows.slice(i, i + n)
          if (code.length < n) return []
          const now = code.flatMap((c) => c[2] ?? [])
          const on = now.length ? now : code.map((c) => c[1]!)
          return {
            ...{ id: `${path}-${i}-${n}`, diff, file: path, text: 't', code },
            ...{ side: now.length ? 'new' : 'old', lines: [on[0], on[on.length - 1]] },
          }
        }),
      )
    })
    writeFileSync(join(t.folder, 'feedback.json'), JSON.stringify({ format: 1, comments }))
    const sides = (code: Row[]) => [
      code.filter((c) => c[2] !== null).map((c) => c[3]),
      code.filter((c) => c[2] === null).map((c) => c[3]),
    ]
    for (let round = 0; round < 8; round++) {
      edit()
      if (round === 2) {
        const { 'new.txt': moved, ...rest } = files
        files = { ...rest, 'moved.txt': moved }
      }
      if (round === 5) r.commit()
      write()
      const before = new Map(t.feedback().comments.map((c: Comment) => [c.id, c]))
      t.refresh()
      const now = t.now()
      const got: Comment[] = now.feedback.comments
      assert.equal(got.length, comments.length)
      const rows = new Map<string, Row[]>()
      got.forEach((c, i) => {
        const original = comments[i]
        assert.equal(c.id, original.id)
        assert.deepEqual(sides(c.code), sides(original.code))
        if (c.diff !== now.diff) {
          assert.deepEqual(c, before.get(c.id))
          outdated++
          return
        }
        placed++
        if (!rows.has(c.file)) rows.set(c.file, rowsOf(t.store, t.id, c.file))
        const there = new Set(rows.get(c.file)!.map((x) => JSON.stringify(x)))
        assert.ok(c.code.every((x) => there.has(JSON.stringify(x))))
        const lines = files[c.file] ?? []
        if (c.side === 'new')
          assert.deepEqual(lines.slice(c.lines[0] - 1, c.lines[1]), sides(original.code)[0])
      })
    }
  }
  // Both happen often, or the test shows nothing.
  assert.ok(placed > 1000 && outdated > 1000, `${placed} placed, ${outdated} outdated`)
})

test('a long file with many comments is placed in little time', () => {
  const lines = Array.from({ length: 50_000 }, (_, i) => ['', '}', 'return None', `x${i}`][i % 4])
  const r = new Repo().write('big.txt', 'start\n')
  r.commit()
  const t = review(r.write('big.txt', text(...lines)))
  const rows = rowsOf(t.store, t.id, 'big.txt').filter((x) => x[2] !== null)
  const { diff } = t.now()
  const comments = Array.from({ length: 1000 }, (_, i) => {
    const code = rows.slice(i * 50, i * 50 + 2)
    const on = [code[0][2]!, code[1][2]!]
    return { id: `c${i}`, diff, file: 'big.txt', side: 'new', lines: on, code, text: 't' }
  })
  writeFileSync(join(t.folder, 'feedback.json'), JSON.stringify({ format: 1, comments }))
  r.write('big.txt', text('top', ...lines))
  const from = Date.now()
  t.refresh()
  assert.ok(Date.now() - from < 15_000, `${Date.now() - from} ms`)
  assert.deepEqual(t.get('c999').lines, [49_952, 49_953])
})
