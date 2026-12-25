// The skill for agents (frontends/orca/src/agents.ts): what the worker writes in the skills folders and removes from
// them, in temporary home folders. No test reaches the user's own ~/.claude or ~/.agents.
import { CLI, NO_MODES, setHome, temp, test, typed, WINDOWS } from '../../../../tests/testenv'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, mockHost, mountWorker } from 'orca/testing'
import { AGENTS_KEY, SKILL_DESCRIPTION, SKILL_VERSION, skillText } from '../agents'
import { launcherPath } from '../launcher'
import type { AgentsState } from '../protocol'
import { tree } from '../../../../tests/testreview'
import * as main from '../worker'

const CLAUDE = 'Claude Code'
const OTHERS = 'Codex, Gemini CLI and other agents'
const NAME = 'orca-flow-review'

/** A fresh HOME (with ~/.claude unless `claude` is false) and store, set in the environment. */
function sandbox(claude = true) {
  const top = temp()
  const home = join(top, 'home')
  const store = join(top, 'store')
  mkdirSync(home)
  if (claude) mkdirSync(join(home, '.claude'))
  setHome(home)
  process.env.FLOW_REVIEW_HOME = store
  assert.equal(homedir(), home)
  const at = (dir: string) => join(home, dir, 'skills', NAME, 'SKILL.md')
  return {
    top,
    home,
    text: skillText(typed(launcherPath(store))),
    claude: at('.claude'),
    shared: at('.agents'),
  }
}

/** Starts the worker with `choice` stored; its state is answered once the start's writes are done. */
async function start(choice?: string) {
  const host = mockHost({ storage: choice ? { [AGENTS_KEY]: choice } : {} })
  const worker = await mountWorker(main, { host })
  const set = (input: unknown) =>
    worker.request('review.setAgents', input as never) as Promise<AgentsState>
  const state = () => worker.request('review.agents') as Promise<AgentsState>
  return { host, worker, set, state, first: await state() }
}
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
/** `body` with the marker the plugin ends a skill with. */
const marked = (body: string, version: number) =>
  `${body}<!-- flow-review-skill ${version} ${createHash('sha256').update(body).digest('hex').slice(0, 16)} -->\n`
const bodyOf = (text: string) => text.slice(0, text.lastIndexOf('<!-- flow-review-skill'))
const older = (text: string) =>
  marked(bodyOf(text).replace('Run ', 'Please run '), SKILL_VERSION - 1)

const ON = { on: true, problem: null, asked: true }
const OFF = { on: false, problem: null, asked: true }

test('the skill sends agents to the guide, by the path of the launcher', async () => {
  const s = sandbox()
  const { set, worker } = await start()
  await set({ on: true })
  const text = readFileSync(s.claude, 'utf8')
  assert.equal(text, s.text)
  assert.equal(text, marked(bodyOf(text), SKILL_VERSION))
  const front = /^---\nname: orca-flow-review\ndescription: (.+)\n---\n/.exec(text)
  assert.equal(JSON.parse(front![1]), SKILL_DESCRIPTION)
  // The longest description the skill format takes.
  assert.ok(SKILL_DESCRIPTION.length <= 1024)
  const launcher = launcherPath(join(s.top, 'store'))
  assert.deepEqual(/Run `(.+) (\w+)`/.exec(text)!.slice(1), [typed(launcher), 'guide'])
  assert.ok(existsSync(launcher))
  await worker.deactivate()
})

test('nothing is written until the user turns it on, and Not now is remembered', async () => {
  const s = sandbox()
  const before = tree(s.home)
  const a = await start()
  assert.deepEqual(a.first, { ...OFF, asked: false })
  assert.deepEqual(a.host.data().storage, {})
  assert.deepEqual(await a.set({ on: false }), OFF)
  assert.equal(a.host.data().storage[AGENTS_KEY], 'off')
  await a.worker.deactivate()
  const b = await start('off')
  assert.deepEqual(b.first, OFF)
  assert.deepEqual(tree(s.home), before)
  await b.worker.deactivate()
})

test("on and off add and remove only the plugin's own files, beside the standalone skill", async () => {
  const s = sandbox()
  for (const dir of ['.claude', '.agents'])
    put(join(s.home, dir, 'skills', 'flow-review', 'SKILL.md'), '---\nname: flow-review\n---\n')
  const before = tree(s.home)
  const { host, set, worker } = await start()
  assert.deepEqual(await set({ on: true }), ON)
  assert.equal(host.data().storage[AGENTS_KEY], 'on')
  const added = Object.entries(tree(s.home)).filter(([path]) => !(path in before))
  assert.deepEqual(added.map(([path]) => path).sort(), [
    `.agents/skills/${NAME}`,
    `.agents/skills/${NAME}/SKILL.md`,
    `.claude/skills/${NAME}`,
    `.claude/skills/${NAME}/SKILL.md`,
  ])
  assert.deepEqual(await set({ on: false }), OFF)
  assert.deepEqual(tree(s.home), before)
  assert.deepEqual(
    worker.posts.filter((p) => p.event === 'review.agents.changed').map((p) => p.payload),
    [ON, OFF],
  )
  await worker.deactivate()
})

test('turning off leaves other files in the skill folder', async () => {
  const s = sandbox()
  const { set, worker } = await start()
  await set({ on: true })
  const notes = join(dirname(s.claude), 'notes.txt')
  writeFileSync(notes, 'mine')
  await set({ on: false })
  assert.ok(!existsSync(s.claude))
  assert.equal(readFileSync(notes, 'utf8'), 'mine')
  assert.ok(!existsSync(dirname(s.shared)))
  await worker.deactivate()
})

test('a start refreshes an older copy only while the choice is on, and never a newer one', async () => {
  const s = sandbox()
  for (const choice of [undefined, 'off', 'on']) {
    put(s.claude, older(s.text))
    const { first, worker } = await start(choice)
    assert.equal(first.on, true)
    assert.equal(readFileSync(s.claude, 'utf8'), choice === 'on' ? s.text : older(s.text))
    assert.equal(existsSync(s.shared), choice === 'on')
    await worker.deactivate()
  }
  const newer = marked(`${bodyOf(s.text)}More.\n`, SKILL_VERSION + 1)
  put(s.claude, newer)
  const { worker } = await start('on')
  assert.equal(readFileSync(s.claude, 'utf8'), newer)
  await worker.deactivate()
})

test('an edited copy is kept by a start, and turning off asks before deleting it', async () => {
  const s = sandbox()
  const edited = s.text.replace('Run ', 'Always run ')
  put(s.claude, edited)
  const { first, host, set, state, worker } = await start('on')
  const asks = { ...ON, edited: ['~/.claude/skills'] }
  assert.deepEqual(first, asks)
  assert.deepEqual(await set({ on: false }), asks)
  assert.deepEqual(await state(), asks)
  assert.equal(readFileSync(s.claude, 'utf8'), edited)
  assert.equal(host.data().storage[AGENTS_KEY], 'on')
  assert.deepEqual(await set({ on: false, discard: true }), OFF)
  assert.ok(!existsSync(s.claude))
  await worker.deactivate()

  // Line ends and spaces an editor changes on a save are no edit.
  put(s.claude, s.text.replace(/\n/g, '\r\n'))
  const again = await start('on')
  assert.deepEqual(again.first, ON)
  assert.equal(readFileSync(s.claude, 'utf8'), s.text)
  await again.worker.deactivate()
})

test("a skill of the same name that is not the plugin's is never written over or removed", async () => {
  const theirs = '---\nname: orca-flow-review\n---\nmine\n'
  type Case = [string, (s: ReturnType<typeof sandbox>) => void]
  const cases: Case[] = [
    [
      "~/.claude/skills/orca-flow-review/SKILL.md is not Flow Review's skill",
      (s) => put(s.claude, theirs),
    ],
    [
      '~/.claude/skills/orca-flow-review is a symlink',
      (s) => {
        put(join(s.home, 'dotfiles', 'SKILL.md'), theirs)
        mkdirSync(dirname(dirname(s.claude)))
        symlinkSync(join(s.home, 'dotfiles'), dirname(s.claude))
      },
    ],
    [
      '~/.claude/skills/orca-flow-review/SKILL.md is a symlink',
      (s) => {
        put(join(s.home, 'mine.md'), theirs)
        mkdirSync(dirname(s.claude), { recursive: true })
        symlinkSync(join(s.home, 'mine.md'), s.claude)
      },
    ],
  ]
  for (const [why, make] of cases) {
    const s = sandbox()
    make(s)
    const link = lstatSync(s.claude).isSymbolicLink()
    const gap = `Not written for ${CLAUDE}: ${why}`
    const { first, set, worker } = await start()
    assert.deepEqual(first, { ...OFF, asked: false, gap })
    // The other folder still gets the skill.
    assert.deepEqual(await set({ on: true }), { ...ON, gap })
    assert.equal(readFileSync(s.shared, 'utf8'), s.text)
    assert.deepEqual(await set({ on: false }), { ...OFF, gap })
    assert.ok(!existsSync(s.shared))
    assert.equal(readFileSync(s.claude, 'utf8'), theirs)
    assert.equal(lstatSync(s.claude).isSymbolicLink(), link)
    await worker.deactivate()
  }
})

test('~/.claude is not made, and nothing is written outside the home folder', async () => {
  const none = sandbox(false)
  const a = await start('on')
  assert.deepEqual(a.first, ON)
  assert.ok(existsSync(none.shared))
  assert.ok(!existsSync(join(none.home, '.claude')))
  await a.worker.deactivate()

  for (const [link, who, other] of [
    ['.claude', CLAUDE, 'shared'],
    ['.agents', OTHERS, 'claude'],
  ] as const) {
    const s = sandbox(link !== '.claude')
    const outside = join(s.top, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(s.home, link))
    const { first, worker } = await start('on')
    const gap = `Not written for ${who}: ~/${link}/skills is outside your home folder`
    assert.deepEqual(first, { ...ON, gap })
    assert.deepEqual(tree(outside), {})
    assert.equal(readFileSync(s[other], 'utf8'), s.text)
    await worker.deactivate()
  }
})

test('a copy agents still read out of reach is named, and left alone', async () => {
  const s = sandbox(false)
  const outside = join(s.top, 'outside')
  const copy = join(outside, 'skills', NAME, 'SKILL.md')
  put(copy, older(s.text))
  symlinkSync(outside, join(s.home, '.claude'))
  const { first, set, worker } = await start('on')
  const stranded = [
    `The skill in ~/.claude/skills/${NAME} is still read by ${CLAUDE}, but Flow Review cannot update or remove it: ~/.claude/skills is outside your home folder. Delete that folder to remove it.`,
  ]
  assert.deepEqual(first, { ...ON, stranded })
  assert.deepEqual(await set({ on: false }), { ...OFF, stranded })
  assert.equal(readFileSync(copy, 'utf8'), older(s.text))
  await worker.deactivate()

  // A link to the copy the plugin keeps is no such copy. Windows has two kinds of link to a folder, and
  // would make one to a file here, since the folder is not there yet.
  for (const kind of ['dir', 'junction'] as const) {
    const linked = sandbox()
    mkdirSync(dirname(dirname(linked.claude)))
    symlinkSync(dirname(linked.shared), dirname(linked.claude), kind)
    const b = await start('on')
    assert.deepEqual(b.first, ON, kind)
    assert.equal(readFileSync(linked.claude, 'utf8'), linked.text, kind)
    await b.worker.deactivate()
  }
})

test('with no folder to write in, turning on is refused and nothing is stored', async () => {
  const s = sandbox(false)
  writeFileSync(join(s.home, '.agents'), 'a file')
  const { first, host, set, worker } = await start()
  const problem = '~/.agents/skills or the folder above it is not a folder'
  assert.deepEqual(first, { on: false, problem, asked: false })
  await assert.rejects(() => set({ on: true }), /leaves the skill alone/)
  await assert.rejects(() => set({ on: 'yes' }), /must be true or false/)
  assert.deepEqual(host.data().storage, {})
  await worker.deactivate()
})

test(
  'a folder that cannot be written is reported, and the other still gets the skill',
  async () => {
    if (process.getuid?.() === 0) return
    const s = sandbox()
    mkdirSync(join(s.home, '.agents'), { mode: 0o555 })
    const { host, set, state, worker } = await start()
    await assert.rejects(() => set({ on: true }), /EACCES/)
    assert.equal(host.data().storage[AGENTS_KEY], 'on')
    assert.equal(readFileSync(s.claude, 'utf8'), s.text)
    const gap = `Not written for ${OTHERS}: ~/.agents/skills could not be written (EACCES)`
    assert.deepEqual(await state(), { ...ON, gap })
    chmodSync(join(s.home, '.agents'), 0o755)
    assert.deepEqual(await set({ on: true }), ON)
    await worker.deactivate()
    rmSync(s.top, { recursive: true })
  },
  NO_MODES,
)

test('the skill names the CLI itself when the launcher could not be written', async () => {
  const s = sandbox()
  writeFileSync(join(s.top, 'store'), 'a file')
  const { set, worker } = await start()
  if (WINDOWS) {
    // Only the launcher tells the CLI of a store that is not the default there.
    await assert.rejects(() => set({ on: true }), /launcher .* could not be written/)
    assert.ok(!existsSync(s.claude))
  } else {
    await set({ on: true })
    assert.equal(readFileSync(s.claude, 'utf8'), skillText(CLI))
  }
  await worker.deactivate()
})
