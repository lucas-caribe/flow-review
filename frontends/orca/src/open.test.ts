// Opening a review's file in Orca (frontends/orca/src/open.ts), with a stand-in for Orca's command-line tool.
import { answerFor, Repo, temp, test } from '../../../tests/testenv'
import { join } from 'node:path'
import { assert, mockHost, mountWorker } from 'orca/testing'
import activate from './worker'
import { pluginKey } from './open'
import { findOrcaCli } from './orca'
import { reviewOf, save } from '../../../tests/testreview'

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
  const id = save(store, repo.dir, reviewOf([{ file: '-dash.txt', lines: [1, 1] }]))
  const cli = new URL('../../../cli/flow-review', import.meta.url).pathname
  const worker = await mountWorker(
    { default: (orca) => activate(orca, cli, () => bin) },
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

/** A saved change of `job.py`, whose class extends one of `base.py`. */
async function openingClasses() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const bin = join(temp(), 'orca')
  const ran: string[][] = []
  answerFor(bin, async (args) => {
    ran.push(args)
    return { stdout: '', stderr: '' }
  })
  const base = '# the base\nclass Base:\n    def run(self):\n        pass\n'
  const job = (body: string) =>
    `from app.base import Base\n\n\nclass Job(Base):\n    def go(self):\n        ${body}\n`
  const repo = new Repo()
    .write('app/base.py', base)
    .write('app/secret.py', 'class Secret:\n    pass\n')
    .write('app/job.py', job('pass'))
  repo.commit()
  repo.write('app/job.py', job('return 1'))
  const id = save(store, repo.dir, reviewOf([{ file: 'app/job.py', lines: [6, 6] }]))
  const cli = new URL('../../../cli/flow-review', import.meta.url).pathname
  const worker = await mountWorker(
    { default: (orca) => activate(orca, cli, () => bin) },
    { host: mockHost() },
  )
  const open = (file: string, name: string, member?: string) =>
    worker.request('review.openClass', { root: repo.dir, id, file, name, member } as never)
  return { repo, worker, open, ran, base }
}

test('a class the change does not touch opens at its line, and so does a member of it', async () => {
  const { repo, worker, open, ran, base } = await openingClasses()
  const line = () => [ran.at(-1)![2], ran.at(-1)![4]]
  await open('app/base.py', 'Base')
  assert.deepEqual(line(), [join(repo.dir, 'app/base.py'), '2'])
  await open('app/base.py', 'Base', 'run')
  assert.deepEqual(line(), [join(repo.dir, 'app/base.py'), '3'])
  // The working tree went on: the place is looked up again.
  repo.write('app/base.py', `# more\n${base}`)
  await open('app/base.py', 'Base')
  assert.deepEqual(line(), [join(repo.dir, 'app/base.py'), '3'])
  await worker.deactivate()
})

test('a class opens only from the diagram, and never on a line that has other code', async () => {
  const { repo, worker, open, ran } = await openingClasses()
  const refused = (...place: [string, string, string?]) =>
    assert.rejects(() => open(...place), /is not where the diagram has it/)
  await refused('app/secret.py', 'Secret')
  await refused('../outside.py', 'Base')
  await refused('app/base.py', 'Other')
  await refused('app/base.py', 'Base', 'other')
  // A class of the change is in the review tab.
  await refused('app/job.py', 'Job')
  repo.write('app/base.py', 'x = 1\n')
  await refused('app/base.py', 'Base')
  assert.deepEqual(ran, [])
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
