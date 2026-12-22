// The command's part of a new review: the branches and files it offers, a request from its start to the
// review saved with it, and the mark of a review no page has shown.
import { Repo, temp } from './testenv'
import { writeFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { cli, json, reviewOf, save } from './testreview'

const ID = 'r-0123456789abcdef'
const small = reviewOf([{ file: 'a.txt', lines: [1, 1] }])

function changed(): Repo {
  const repo = new Repo().write('a.txt', 'one\n')
  repo.commit()
  return repo.write('a.txt', 'two\n')
}
const listed = (store: string, repo: Repo, what: 'list' | 'requests') =>
  JSON.parse(cli(store, [what, '--repo', repo.dir, '--json']).out)
const start = (store: string, repo: Repo, base = 'HEAD', id = ID) =>
  cli(store, ['request'], {
    do: 'start',
    id,
    root: repo.dir,
    base,
    to: { kind: 'chat', chat: 'c' },
  })

test('a new review is new until a page showed it, and an update does not bring the mark back', () => {
  const store = temp()
  const repo = changed()
  const id = save(store, repo.dir, small)
  assert.equal(listed(store, repo, 'list')[0].new, true)
  assert.equal(cli(store, ['seen', id]).code, 0)
  save(store, repo.dir, small, '--update', id)
  assert.equal(listed(store, repo, 'list')[0].new, false)
})

test('the default branch comes first, and the files that differ are counted', () => {
  const store = temp()
  const repo = changed()
  repo.commit()
  repo.git('checkout', '-q', '-b', 'feature/x')
  repo.write('b.txt', 'new\n')
  const at = (args: string[]) => JSON.parse(cli(store, [...args, '--repo', repo.dir]).out)
  assert.deepEqual(at(['branches']), {
    current: 'feature/x',
    default: 'main',
    branches: ['main', 'feature/x'],
  })
  assert.deepEqual(at(['compare']), { files: 1 })
  repo.commit()
  assert.deepEqual(at(['compare']), { files: 0 })
  assert.deepEqual(at(['compare', '--base', 'main']), { files: 1 })
})

test('the guide says what a request asks for, and the save with it takes it away', () => {
  const store = temp()
  const repo = changed()
  repo.git('branch', "it's")
  assert.equal(start(store, repo, "it's").code, 0)
  const guide = cli(store, ['guide', '--request', ID]).out
  assert.match(guide, /changes --repo \S+ --base 'it'"'"'s'\n/)
  assert.match(guide, new RegExp(`save review\\.json .* --request ${ID}\\n`))
  assert.equal(listed(store, repo, 'requests').length, 1)
  save(store, repo.dir, small, '--request', ID)
  assert.deepEqual(listed(store, repo, 'requests'), [])
  assert.match(cli(store, ['guide', '--request', ID]).err, /has its review already/)
})

test('a wrong or used request keeps the review and warns', () => {
  const store = temp()
  const repo = changed()
  const other = changed()
  start(store, other)
  for (const request of [ID, 'r-ffffffffffffffff', 'nonsense']) {
    const done = cli(store, ['save', '-', '--repo', repo.dir, '--request', request], small)
    assert.equal(done.code, 0, done.err)
    assert.match(done.out + done.err, /warning:/)
  }
  assert.equal(listed(store, repo, 'list').length, 3)
  assert.equal(listed(store, other, 'requests').length, 1)
})

test('a request is dismissed, removed when it failed, and pruned after a week', () => {
  const store = temp()
  const repo = changed()
  const step = (asked: object) => assert.equal(cli(store, ['request'], asked).code, 0)
  start(store, repo)
  assert.match(start(store, repo).err, /sent already/)
  step({ do: 'end', id: ID })
  assert.equal(listed(store, repo, 'requests')[0].ended, true)
  step({ do: 'finish', id: ID, failed: true })
  assert.deepEqual(listed(store, repo, 'requests'), [])
  start(store, repo)
  step({ do: 'dismiss', id: ID })
  assert.deepEqual(listed(store, repo, 'requests'), [])
  start(store, repo)
  const file = `${store}/requests/${ID}.json`
  const old = { ...json(file), at: '2020-01-01T00:00:00.000Z' }

  writeFileSync(file, JSON.stringify(old))
  start(store, repo, 'HEAD', 'r-1111111111111111')
  assert.deepEqual(
    listed(store, repo, 'requests').map((r: { id: string }) => r.id),
    ['r-1111111111111111'],
  )
})
