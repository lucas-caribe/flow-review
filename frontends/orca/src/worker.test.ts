// frontends/orca/src/worker.ts: the tab placeholder on temporary folders, and review.openTab over a mock host.
import { temp } from '../../../tests/testenv'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { writePlaceholder } from './worker'

const rootIn = (file: string) => JSON.parse(readFileSync(file, 'utf8')).root

test('the placeholder is written with its root, and a .gitignore that holds *', () => {
  const dir = temp()
  const file = writePlaceholder(dir, dir)
  assert.equal(file, join(dir, '.flow-review', 'Flow Review'))
  assert.equal(rootIn(file), dir)
  assert.equal(readFileSync(join(dir, '.flow-review', '.gitignore'), 'utf8'), '*\n')
  assert.deepEqual(readdirSync(join(dir, '.flow-review')).sort(), ['.gitignore', 'Flow Review'])
})

test('a placeholder that names the root is kept, one that names another is rewritten', () => {
  const dir = temp()
  const file = writePlaceholder(dir, dir)
  utimesSync(file, new Date(0), new Date(0))
  writePlaceholder(dir, dir)
  assert.equal(statSync(file).mtimeMs, 0)
  writePlaceholder(dir, '/elsewhere')
  assert.equal(rootIn(file), '/elsewhere')
  writeFileSync(file, 'not json')
  writePlaceholder(dir, dir)
  assert.equal(rootIn(file), dir)
})

test('nothing is written through a symlink', () => {
  const dir = temp()
  const outside = temp()
  symlinkSync(outside, join(dir, '.flow-review'))
  assert.throws(() => writePlaceholder(dir, dir), /is a symlink/)
  assert.deepEqual(readdirSync(outside), [])

  const other = temp()
  const target = join(outside, 'target')
  writeFileSync(target, 'keep')
  mkdirSync(join(other, '.flow-review'))
  symlinkSync(target, join(other, '.flow-review', 'Flow Review'))
  symlinkSync(join(outside, 'missing'), join(other, '.flow-review', '.gitignore'))
  writePlaceholder(other, other)
  assert.equal(readFileSync(target, 'utf8'), 'keep')
  assert.ok(!existsSync(join(outside, 'missing')))
  assert.equal(rootIn(join(other, '.flow-review', 'Flow Review')), other)
})

test('an existing .gitignore is left as it is', () => {
  const dir = temp()
  mkdirSync(join(dir, '.flow-review'))
  writeFileSync(join(dir, '.flow-review', '.gitignore'), 'mine\n')
  writePlaceholder(dir, dir)
  assert.equal(readFileSync(join(dir, '.flow-review', '.gitignore'), 'utf8'), 'mine\n')
})

test('the placeholder is invisible to git status', () => {
  const dir = temp()
  // Without the caller's git variables, which a hook sets to its own repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    })
  git('init', '-q')
  writePlaceholder(dir, dir)
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
})

type Ws = { id: string; path: string; hostId: string | null }

/** A mounted worker whose host focuses `focus()` among `workspaces`. */
async function mounted(workspaces: Ws[], focus: () => string | null, onOpen?: () => void) {
  const host = mockHost({
    results: {
      'workspace.readContext': () => {
        const id = focus()
        return id ? { workspaceId: id, branch: '', displayName: id, terminals: [] } : null
      },
      'workspace.list': () => ({
        workspaces: workspaces.map((w) => ({ ...w, kind: 'folder', name: w.id, branch: null })),
        truncated: false,
      }),
      'editor.open': () => {
        onOpen?.()
        return { opened: true }
      },
    },
  })
  return { host, worker: await mountWorker(main, { host }) }
}
const opened = (workspaceId: string) => ({ workspaceId, path: '.flow-review/Flow Review' })

test('review.openTab writes the placeholder in the focused workspace and opens it', async () => {
  const dir = temp()
  const { host, worker } = await mounted([{ id: 'w', path: dir, hostId: 'local' }], () => 'w')
  assert.deepEqual(await worker.request('review.openTab'), { opened: true, workspaceId: 'w' })
  assert.equal(rootIn(join(dir, '.flow-review', 'Flow Review')), dir)
  assert.deepEqual(host.callsOf('editor.open'), [opened('w')])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('review.openTab with no focused workspace is refused', async () => {
  const { host, worker } = await mounted([], () => null)
  await assert.rejects(() => worker.request('review.openTab'), /No workspace is focused/)
  assert.deepEqual(host.callsOf('editor.open'), [])
  await worker.deactivate()
})

test('review.openTab on a workspace on another host is refused and writes nothing', async () => {
  const dir = temp()
  const { host, worker } = await mounted([{ id: 'w', path: dir, hostId: 'ssh:box' }], () => 'w')
  await assert.rejects(() => worker.request('review.openTab'), /another host/)
  assert.ok(!existsSync(join(dir, '.flow-review')))
  assert.deepEqual(host.callsOf('editor.open'), [])
  await worker.deactivate()
})

test('a review.openTab request after focus moved opens its own workspace', async () => {
  const a = temp()
  const b = temp()
  let focus = 'a'
  const { host, worker } = await mounted(
    [
      { id: 'a', path: a, hostId: null },
      { id: 'b', path: b, hostId: 'local' },
    ],
    () => focus,
    () => (focus = 'b'),
  )
  await Promise.all([worker.request('review.openTab'), worker.request('review.openTab')])
  assert.deepEqual(host.callsOf('editor.open'), [opened('a'), opened('b')])
  await worker.deactivate()
})

test('review.here names the root of the focused workspace as its placeholder does', async () => {
  const dir = temp()
  const link = join(temp(), 'link')
  symlinkSync(dir, link)
  let focus: string | null = 'w'
  const { worker } = await mounted(
    [
      { id: 'w', path: link, hostId: 'local' },
      { id: 'far', path: dir, hostId: 'ssh:box' },
    ],
    () => focus,
  )
  assert.deepEqual(await worker.request('review.here'), { root: dir })
  await worker.request('review.view', { root: dir, view: 'review' })
  assert.deepEqual(await worker.request('review.here'), { root: dir, view: 'review' })
  await worker.request('review.openTab')
  assert.equal(rootIn(join(dir, '.flow-review', 'Flow Review')), dir)
  focus = 'far'
  const far = (await worker.request('review.here')) as { root: null; refused: string }
  assert.equal(far.root, null)
  assert.match(far.refused, /another host/)
  focus = null
  assert.deepEqual(await worker.request('review.here'), { root: null })
  await worker.deactivate()
})

test('review.openTab with a root opens that workspace, whichever has the focus', async () => {
  const a = temp()
  const b = temp()
  const { host, worker } = await mounted(
    [
      { id: 'a', path: a, hostId: 'local' },
      { id: 'b', path: b, hostId: 'local' },
      { id: 'b2', path: b, hostId: 'local' },
    ],
    () => 'b2',
  )
  await worker.request('review.openTab', { root: a })
  await worker.request('review.openTab', { root: b })
  assert.deepEqual(host.callsOf('editor.open'), [opened('a'), opened('b2')])
  await assert.rejects(() => worker.request('review.openTab', { root: '/nowhere' }), /no workspace/)
  await assert.rejects(() => worker.request('review.openTab', { root: 'a' }), /Invalid/)
  await worker.deactivate()
})
