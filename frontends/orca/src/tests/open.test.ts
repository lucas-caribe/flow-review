// Opening a review's file in Orca (frontends/orca/src/open.ts), with a stand-in for Orca's command-line tool.
import { answerFor, CLI, Repo, temp, test, WINDOWS } from '../../../../tests/testenv'
import { rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assert, mockHost, mountWorker } from 'orca/testing'
import activate from '../worker'
import { pluginKey } from '../open'
import { findOrcaCli } from '../orca'
import { reviewOf, save } from '../../../../tests/testreview'

/** A saved review and a worker whose Orca CLI fails with the words `fails`, if there are any. `ran` answers
 * what it was run with: its folder, its arguments, then the variables of Orca's. */
async function opening(fails = '') {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const bin = join(temp(), 'orca')
  let last: string[] | null = null
  answerFor(bin, async (args, { cwd, env }) => {
    const own = Object.keys(env).filter((name) => name.startsWith('ORCA_'))
    last = [cwd ?? '', ...args, ...own]
    if (fails) throw Object.assign(new Error('failed'), { code: 1, stdout: '', stderr: fails })
    return { stdout: '', stderr: '' }
  })
  const repo = new Repo()
    .write('gone.txt', 'x\n')
    .write('removed later.txt', 'x\n')
    .write('dir/with space.txt', 'one\n')
    .write('-dash.txt', 'one\n')
  repo.commit()
  repo.write('dir/with space.txt', 'two\n').write('-dash.txt', 'two\n')
  repo.write('removed later.txt', 'y\n')
  repo.remove('gone.txt').link('/etc/hostname', 'link').link('dir/with space.txt', 'inside')
  if (WINDOWS) {
    // It has no such file, and a link to nothing leads nowhere. A folder of its own would give those made
    // after it other names than the saved answers have.
    const secret = join(dirname(bin), 'secret')
    writeFileSync(secret, '')
    rmSync(join(repo.dir, 'link'))
    symlinkSync(secret, join(repo.dir, 'link'))
  }
  const id = save(store, repo.dir, reviewOf([{ file: '-dash.txt', lines: [1, 1] }]))
  const worker = await mountWorker(
    { default: (orca) => activate(orca, CLI, () => bin) },
    { host: mockHost() },
  )
  const ran = () => last
  const open = (path: unknown, line: unknown = 1, review: unknown = id) =>
    worker.request('review.openFile', { root: repo.dir, id: review, path, line } as never)
  return { repo, worker, open, ran }
}

test('the file opens at its line, as an absolute path and from its own folder', async () => {
  // Set by a terminal in Orca, and passed on: it names the Orca to ask.
  delete process.env.ORCA_USER_DATA_PATH
  process.env.ORCA_PAIRING_CODE = 'another server'
  const { repo, worker, open, ran } = await opening()
  assert.deepEqual(await open('dir/with space.txt', 12), { opened: true })
  const args = (path: string, line: string) => ['file', 'open', path, '--line', line, '--focus']
  assert.deepEqual(ran(), [
    join(repo.dir, 'dir'),
    ...args(join(repo.dir, 'dir/with space.txt'), '12'),
  ])
  await open('-dash.txt', 1)
  assert.deepEqual(ran(), [repo.dir, ...args(join(repo.dir, '-dash.txt'), '1')])
  await open('inside', 1)
  assert.equal(ran()![3], join(repo.dir, 'inside'))
  delete process.env.ORCA_PAIRING_CODE
  await worker.deactivate()
})

test('a path that leaves the review, or is not one of its files, is refused and nothing runs', async () => {
  const { repo, worker, open, ran } = await opening()
  const refused = (path: unknown, why: RegExp, line: unknown = 1, id?: unknown) =>
    assert.rejects(() => (id === undefined ? open(path, line) : open(path, line, id)), why)
  await refused('../secret', /outside the review's folder/)
  await refused('dir/../../secret', /outside the review's folder/)
  await refused('/etc/hostname', /outside the review's folder/)
  await refused(join(repo.dir, '-dash.txt'), /outside the review's folder/)
  await refused('link', /leads outside the review's folder/)
  await refused('.git/HEAD', /not a file of this review/)
  await refused('gone.txt', /deleted in this change: there is no file to open/)
  for (const path of ['', null, 3, 'a\0b', ['x']]) await refused(path, /Invalid path/)
  for (const line of [0, -1, 1.5, '1', null, NaN, 2 ** 31])
    await refused('-dash.txt', /Invalid line/, line)
  for (const id of ['../x', '--help', null]) await refused('-dash.txt', /Invalid review id/, 1, id)
  repo.remove('removed later.txt')
  await refused('removed later.txt', /not in the working tree now/)
  assert.equal(ran(), null)
  await worker.deactivate()
})

test("a failure shows the command's own message, and a missing command says so", async () => {
  const { worker, open } = await opening('No Orca workspace contains it')
  await assert.rejects(
    () => open('-dash.txt'),
    /Orca could not open the file: No Orca workspace contains it/,
  )
  await worker.deactivate()
})

test("Orca's command is found where Orca puts it, never the screen reader", () => {
  const all = () => true
  const find = (env: Record<string, string>, platform = 'linux', usable = all) =>
    findOrcaCli(env, '/home/me', platform, usable)
  assert.equal(find({ ORCA_CLI_COMMAND: '/opt/orca' }), '/opt/orca')
  assert.equal(find({ ORCA_CLI_BIN_DIR: '/opt/shim' }), '/opt/shim/orca')
  assert.equal(find({ ORCA_USER_DATA_PATH: '/data' }), '/data/linux-orca-cli-shim/orca')
  const shim = '/home/me/.config/orca/linux-orca-cli-shim/orca'
  assert.equal(find({}), shim)
  assert.equal(find({ ORCA_CLI_COMMAND: '/usr/bin/orca' }), shim)
  assert.equal(find({ ORCA_CLI_COMMAND: 'orca' }), shim)
  assert.equal(find({}, 'darwin'), null)
  assert.equal(
    findOrcaCli({}, '/home/me', 'linux', () => false),
    null,
  )
})

test("on Windows Orca's command is the program of the running Orca, never a script", () => {
  const app = 'C:\\Programs\\Orca\\resources\\bin\\orca.exe'
  const orca = 'C:\\Programs\\Orca\\Orca.exe'
  const find = (env: Record<string, string>, usable = (_: string) => true, runs = orca) =>
    findOrcaCli(env, 'C:\\Users\\me', 'win32', usable, runs)
  assert.equal(find({}), app)
  const runtime = 'C:\\Programs\\Orca\\resources\\runtime\\bun-aot\\orca-runtime.exe'
  assert.equal(
    find({}, (p) => p === app, runtime),
    app,
  )
  assert.equal(
    find({}, () => false),
    null,
  )
  assert.equal(find({ ORCA_CLI_COMMAND: 'D:\\o\\orca.exe' }), 'D:\\o\\orca.exe')
  assert.equal(find({ ORCA_CLI_COMMAND: 'D:\\o\\orca.cmd' }), app)
  assert.equal(find({ ORCA_CLI_COMMAND: 'orca.exe' }), app)
  assert.equal(find({ ORCA_CLI_BIN_DIR: 'D:\\bin' }), 'D:\\bin\\orca.exe')
})

test('the review panel opens by the key of this copy, and a failure shows why', async () => {
  const { worker, ran } = await opening()
  await worker.request('review.openPanel')
  assert.deepEqual(ran()!.slice(1), ['plugin', 'open', 'local.flow-review', '--panel', 'review'])
  await worker.deactivate()
  const failing = await opening('no_workspace')
  await assert.rejects(
    () => failing.worker.request('review.openPanel'),
    /Orca could not open the review panel: no_workspace/,
  )
  await failing.worker.deactivate()
})

test("an installed copy's key is read from its folder", () => {
  const hash = 'a1'.repeat(32)
  assert.equal(pluginKey(`/data/plugins/some-one.flow-review/${hash}`), 'some-one.flow-review')
  assert.equal(pluginKey(`/data/plugins/some-one.flow-review/${hash}/`), 'some-one.flow-review')
  assert.equal(pluginKey(`/data/plugins/some-one.other/${hash}`), 'local.flow-review')
  assert.equal(pluginKey('/home/me/some-one.flow-review/main'), 'local.flow-review')
})
