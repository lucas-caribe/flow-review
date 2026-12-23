// The launcher the worker writes when it starts (frontends/orca/src/launcher.ts), in temporary stores.
import { CLI, run, temp, TEST_HOME, TEST_STORE } from '../../../tests/testenv'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { launcherPath, launcherText, writeLauncher } from './launcher'
import * as main from './worker'

const mode = (p: string) => statSync(p).mode & 0o777

/** Starts and stops the worker with FLOW_REVIEW_HOME set to `store`; answers what it logged. */
async function start(store: string | undefined, focus?: string): Promise<string> {
  const saved = process.env.FLOW_REVIEW_HOME
  if (store === undefined) delete process.env.FLOW_REVIEW_HOME
  else process.env.FLOW_REVIEW_HOME = store
  try {
    const host = mockHost({
      results: {
        'workspace.readContext': () => ({
          workspaceId: 'w',
          branch: '',
          displayName: 'w',
          terminals: [],
        }),
        'workspace.list': () => ({
          workspaces: [
            {
              id: 'w',
              path: focus ?? '',
              hostId: 'local',
              kind: 'folder',
              name: 'w',
              branch: null,
            },
          ],
          truncated: false,
        }),
        'editor.open': () => ({ opened: true }),
      },
    })
    const worker = await mountWorker(main, { host })
    if (focus)
      assert.deepEqual(await worker.request('review.openTab'), { opened: true, workspaceId: 'w' })
    const logged = JSON.stringify(worker.logs)
    await worker.deactivate()
    return logged
  } finally {
    process.env.FLOW_REVIEW_HOME = saved
  }
}

test('the worker writes a private launcher that runs its own CLI on its own store', async () => {
  const store = join(temp(), "it's a store")
  await start(store)
  const file = launcherPath(store)
  assert.equal(file, join(store, 'bin', 'flow-review'))
  assert.equal(readFileSync(file, 'utf8'), launcherText(CLI, store))
  assert.deepEqual([store, join(store, 'bin'), file].map(mode), [0o700, 0o700, 0o700])
  const done = run(file, ['show', '20260101-abcdef'], { env: { FLOW_REVIEW_HOME: '' } })
  assert.equal(done.code, 1)
  assert.ok(done.err.includes(store), done.err)
  // FLOW_REVIEW_HOME in the caller's environment wins.
  assert.ok(run(file, ['show', '20260101-abcdef']).err.includes(TEST_STORE))
})

test('the launcher of the default store names no store', async () => {
  await start(undefined)
  const file = launcherPath(join(TEST_HOME, '.local', 'share', 'flow-review'))
  assert.equal(readFileSync(file, 'utf8'), launcherText(CLI))
  assert.ok(!launcherText(CLI).includes('FLOW_REVIEW_HOME'))
})

test('the launcher passes every argument on, in isolated mode, and is replaced on a new start', () => {
  const store = temp()
  const python = temp()
  writeFileSync(join(python, 'python3'), '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\n')
  chmodSync(join(python, 'python3'), 0o755)
  writeLauncher(store, '/gone/flow-review', false)
  const file = writeLauncher(store, CLI, false)
  const env = { PATH: `${python}:${process.env.PATH}` }
  assert.equal(
    run(file, ['save', 'two words', '--'], { env }).out,
    `-I\n${CLI}\nsave\ntwo words\n--\n`,
  )
  assert.deepEqual(readdirSync(join(store, 'bin')), ['flow-review'])
})

test('the launcher says what is missing: the CLI, or python3', () => {
  const store = temp()
  let done = run(writeLauncher(store, '/gone/flow-review', false), ['list'])
  assert.equal(done.code, 1)
  assert.match(done.err, /CLI is missing at \/gone\/flow-review/)
  done = run('/bin/sh', [writeLauncher(store, CLI, false), 'list'], { env: { PATH: temp() } })
  assert.equal(done.code, 1)
  assert.match(done.err, /needs python3/)
})

test('a launcher is written neither through a symlink nor into a folder others can write', () => {
  const store = temp()
  const outside = temp()
  symlinkSync(outside, join(store, 'bin'))
  assert.throws(() => writeLauncher(store, CLI, false), /is a symlink/)
  assert.deepEqual(readdirSync(outside), [])

  const open = temp()
  mkdirSync(join(open, 'bin'))
  chmodSync(join(open, 'bin'), 0o777)
  assert.throws(() => writeLauncher(open, CLI, false), /can be written by others/)

  const linked = temp()
  mkdirSync(join(linked, 'bin'), { mode: 0o700 })
  writeFileSync(join(outside, 'mine'), 'keep')
  symlinkSync(join(outside, 'mine'), launcherPath(linked))
  writeLauncher(linked, CLI, false)
  assert.equal(readFileSync(join(outside, 'mine'), 'utf8'), 'keep')
})

test('a launcher that cannot be written is logged, and the tab still opens', async () => {
  const blocked = join(temp(), 'file')
  writeFileSync(blocked, '')
  const dir = temp()
  assert.match(await start(blocked, dir), /launcher: /)
  assert.ok(existsSync(join(dir, '.flow-review', 'Flow Review')))
  assert.match(await start('relative/store', temp()), /must be an absolute path/)
})
