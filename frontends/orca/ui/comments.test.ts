// Where comments belong in a diff, and how they are named (frontends/orca/ui/comments.ts).
import { assert, test } from 'orca/testing'
import type { Comment, FileEntry, Row } from '../src/protocol'
import { byFile, contextOf, linesLabel, marking, outdatedOf, placeComments } from './comments'
import { itemOfRow, itemsOf } from './diff'
import type { View } from './model'

const rows: Row[] = [
  [' ', 1, 1, 'a'],
  ['-', 2, null, 'b'],
  ['+', null, 2, 'B'],
  [' ', 3, 3, 'a'],
  [' ', 4, 4, 'z'],
]
const comment = (id: string, from: number, to: number, file = 'f') =>
  ({ id, file, lines: [from + 1, to + 1], code: rows.slice(from, to + 1) }) as unknown as Comment

test('a comment is placed on the rows that hold its code', () => {
  const places = placeComments(rows, [comment('x', 1, 3), comment('y', 0, 0)])
  assert.deepEqual(
    [places.get('x'), places.get('y')],
    [
      [1, 3],
      [0, 0],
    ],
  )
  const gone = { ...comment('z', 0, 0), code: [[' ', 9, 9, 'a']] } as Comment
  assert.equal(placeComments(rows, [gone]).size, 0)
})

test('a comment covers the rows between its lines, also one deleted there since', () => {
  const split = { ...comment('x', 0, 0), code: [rows[0], rows[2]] } as Comment
  assert.deepEqual(placeComments(rows, [split]).get('x'), [0, 2])
})

test('the outdated comments of a file are those of another diff, also under its former path', () => {
  const on = (id: string, file: string, diff: string, line = 1) =>
    ({ ...comment(id, 0, 0, file), diff, lines: [line, line] }) as Comment
  const files = [
    { path: 'new.py', old: 'old.py' },
    { path: 'b.py', old: null },
  ] as FileEntry[]
  const all = [on('a', 'old.py', '1', 9), on('b', 'new.py', '1'), on('c', 'new.py', '2')]
  const of = (file: FileEntry, list = files) =>
    outdatedOf([...all, on('d', 'gone.py', '1')], { diff: '2', files: list }, file).map((c) => c.id)
  assert.deepEqual(of(files[0]), ['b', 'a'])
  assert.deepEqual(of(files[1]), [])
  // Another file has the former path now.
  const taken = { path: 'old.py', old: null } as FileEntry
  assert.deepEqual(of(files[0], [...files, taken]), ['b'])
})

test('lines are named as the prompt names them', () => {
  assert.equal(linesLabel(rows.slice(0, 1)), 'L1')
  assert.equal(linesLabel(rows.slice(0, 4)), 'L1-3 (with removed lines)')
  assert.equal(linesLabel(rows.slice(1, 2)), 'old L2')
})

test('comments are in file and line order', () => {
  const got = byFile([comment('c', 3, 3, 'b'), comment('b', 2, 2, 'a'), comment('a', 0, 0, 'a')])
  assert.deepEqual(
    got.map(([file, list]) => [file, list.map((c) => c.id)]),
    [
      ['a', ['a', 'b']],
      ['b', ['c']],
    ],
  )
})

test('the context is the selected flow and step first', () => {
  const views = [{ id: 'f' }, { id: 'g' }] as View[]
  const marks = new Map([
    ['f', [{ step: { id: 's' }, ranges: [[0, 1]] as [number, number][] }]],
    [
      'g',
      [
        { step: { id: 't' }, ranges: [[0, 4]] as [number, number][] },
        { step: { id: 'u' }, ranges: [[1, 1]] as [number, number][] },
      ],
    ],
  ])
  assert.deepEqual(contextOf(views, marks, [1, 1], 'g', 'u'), { flow: 'g', step: 'u' })
  assert.deepEqual(contextOf(views, marks, [1, 1], 'f', null), { flow: 'f', step: 's' })
  assert.deepEqual(contextOf(views, marks, [3, 4], 'f', 's'), { flow: 'g', step: 't' })
  assert.equal(contextOf(views, new Map(), [0, 0], 'f', 's'), null)
})

test('a mark made on another diff does not count', () => {
  const data = { reviewed: { f: { s: { diff: 'one' }, t: { diff: 'two' } } } } as never
  const of = (step: string) => marking(data, { diff: 'two' }, 'f', step)
  assert.deepEqual([of('s'), of('t'), of('u')], ['earlier', 'yes', 'no'])
})

test('the rows of a comment are never folded, and its box follows its last row', () => {
  const many: Row[] = Array.from({ length: 40 }, (_, i) => [' ', i + 1, i + 1, `${i}`])
  many[0] = ['+', null, 1, 'x']
  const height = { row: 20, bar: 24 }
  const items = itemsOf(many, [], [], height, [{ key: 'c', from: 20, to: 21, height: 100 }])
  const at = itemOfRow(items, 21)
  assert.equal(items.at[at], 21)
  const box = items.bars[-1 - items.at[at + 1]]
  assert.deepEqual([box.kind, box.kind === 'note' && box.row], ['note', 21])
  assert.equal(items.top[at + 2] - items.top[at + 1], 100)
  assert.equal(itemOfRow(items, 22), at + 2)
})
