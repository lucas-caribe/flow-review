// The launcher the worker writes when it starts (frontends/orca/src/launcher.ts), in temporary stores.
import { CLI, NO_MODES, ROOT, temp, test, TEST_HOME, WINDOWS } from '../../../../tests/testenv'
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
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker } from 'orca/testing'
import { launcherPath, launcherText, pythonLauncherText, writeLauncher } from '../launcher'
import * as main from '../worker'

/** What the worker writes, and the name it gives `writeLauncher` for that. */
const textFor = (cli: string, store?: string): string =>
  WINDOWS ? pythonLauncherText(cli, 'python', store) : launcherText(cli, store)
const name = WINDOWS ? 'python' : undefined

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
  assert.equal(file, join(store, 'bin', WINDOWS ? 'flow-review.py' : 'flow-review'))
  assert.equal(readFileSync(file, 'utf8'), textFor(CLI, store))
  if (!WINDOWS) assert.deepEqual([store, join(store, 'bin'), file].map(mode), [0o700, 0o700, 0o700])
})

test('the text of the launcher: the command and the store are named as one word of the shell', () => {
  assert.equal(
    launcherText("/it's/flow-review", '/a store'),
    `#!/bin/sh
# The CLI of the Flow Review plugin loaded in Orca. Flow Review writes this file each time it starts.
cli='/it'\\''s/flow-review'
if [ ! -f "$cli" ]; then
  printf "Flow Review's CLI is missing at %s; open Orca to restore it\\n" "$cli" >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  printf 'Flow Review needs python3 on PATH\\n' >&2
  exit 1
fi
[ -n "$FLOW_REVIEW_HOME" ] || FLOW_REVIEW_HOME='/a store'
export FLOW_REVIEW_HOME
exec python3 -I "$cli" "$@"
`,
  )
})

test('the launcher of Windows is a Python file, whose texts are JSON strings', () => {
  // The same file is run by tests/git/test_entry.py.
  const file = join(ROOT, 'tests', 'windows', 'launcher.txt')
  assert.equal(pythonLauncherText('{cli}', '{python}', '{store}'), readFileSync(file, 'utf8'))
  const text = pythonLauncherText('C:\\a "b"\\cli', 'py')
  assert.ok(text.includes('PYTHON = "py"\nCLI = "C:\\\\a \\"b\\"\\\\cli"\n'))
  assert.ok(!text.includes('FLOW_REVIEW_HOME'))
})

test('the launcher of the default store names no store', async () => {
  await start(undefined)
  const file = launcherPath(join(TEST_HOME, '.local', 'share', 'flow-review'))
  assert.equal(readFileSync(file, 'utf8'), textFor(CLI))
  assert.ok(!textFor(CLI).includes('FLOW_REVIEW_HOME'))
})

test('a launcher is replaced on a new start, and nothing is left beside it', () => {
  const store = temp()
  writeLauncher(store, '/gone/flow-review', false, name)
  const file = writeLauncher(store, CLI, false, name)
  assert.equal(readFileSync(file, 'utf8'), textFor(CLI, store))
  assert.deepEqual(readdirSync(join(store, 'bin')), [basename(file)])
})

test(
  'a launcher is not written into a folder others can write',
  () => {
    const open = temp()
    mkdirSync(join(open, 'bin'))
    chmodSync(join(open, 'bin'), 0o777)
    assert.throws(() => writeLauncher(open, CLI, false), /can be written by others/)
  },
  NO_MODES,
)

test('a launcher is not written through a symlink', () => {
  const store = temp()
  const outside = temp()
  symlinkSync(outside, join(store, 'bin'))
  assert.throws(() => writeLauncher(store, CLI, false, name), /is a symlink/)
  assert.deepEqual(readdirSync(outside), [])

  const linked = temp()
  mkdirSync(join(linked, 'bin'), { mode: 0o700 })
  writeFileSync(join(outside, 'mine'), 'keep')
  symlinkSync(join(outside, 'mine'), launcherPath(linked))
  writeLauncher(linked, CLI, false, name)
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
