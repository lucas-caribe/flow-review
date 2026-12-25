// Sending a review's comments to an agent, through the real worker on the saved
// answers of the command, with a stand-in Orca
// (tests/testsend.ts), and the pure functions of frontends/orca/src/send.ts and frontends/orca/src/live.ts.
import { ROOT, test, typed } from '../../../../tests/testenv'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert } from 'orca/testing'
import { COOLDOWN, ORCA_TIMEOUTS } from '../deliver'
import { orcaEnv, withoutSession, withPath } from '../env'
import { launcherPath } from '../launcher'
import { chatState, terminalState } from '../live'
import type { AgentPost } from '../protocol'
import {
  EXTRA_MAX,
  inWorkspace,
  parseLaunch,
  promptPath,
  windowsCommand,
  windowsPath,
  withExtra,
  worktreeSelector,
} from '../send'
import { chatOf } from '../../../../tests/testorca'
import { NEW, setup, toChat, WROTE } from '../../../../tests/testsend'

COOLDOWN.ms = 0

test('a send to an open chat hands it one line that names the send, whose text is the preview', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  const seen = await s.preview()
  const command = typed(launcherPath(s.store))
  assert.equal(
    seen.prompt,
    `Flow review ${s.id}: run ${command} feedback ${s.id} --send ${seen.send} and work through what it prints, as "Work through the comments" in ${command} guide says.`,
  )
  const got = await s.send(seen, toChat('one'), { extra: ' Start with\nthe test. ' })
  assert.ok(!got.changed && got.delivery === 'delivered')
  const [{ a, env }, ...more] = s.orca.prompts()
  assert.equal(more.length, 0)
  assert.deepEqual(a, [
    'agent',
    'send',
    '--id',
    'orca_session_id:one',
    '--text',
    `${seen.prompt} Start with the test.`,
    '--json',
  ])
  assert.ok(!env.some((name) => name.startsWith('ORCA_')))
  // The prompt that arrived names a command that prints the preview, whatever changed since.
  s.answer({ do: 'comment-edit', id: 'c1', text: 'Edited' })
  s.answer({ do: 'test-remove', test: 't1' })
  assert.equal(s.reads(seen.send), seen.new.text)
  assert.ok(seen.new.text.includes('Why $(touch /tmp/x) upper case?'))
  assert.equal((await s.preview()).new.comments, 1)
  assert.deepEqual(s.posts('review.feedback'), [s.at])
  await s.stop()
})

test('a new agent takes the prompt as a chat, or in a terminal', async () => {
  const s = await setup()
  const chat = await s.preview()
  let got = await s.send(chat, NEW, { surface: 'chat' })
  assert.ok(!got.changed && got.delivery === 'delivered' && got.surface === 'chat')
  assert.deepEqual(s.orca.prompts()[0].a, [
    'agent',
    'launch',
    '--agent',
    'claude',
    '--worktree',
    'folder:here',
    '--surface',
    'chat',
    '--prompt',
    chat.prompt,
    '--json',
  ])
  assert.deepEqual(s.sends()[0].to, {
    kind: 'chat',
    chat: 'started-1',
    workspace: 'folder:here',
    agent: 'claude',
    label: 'New Claude agent',
    started: true,
  })

  const terminal = await s.preview()
  got = await s.send(terminal, NEW, { surface: 'terminal', scope: 'all' })
  assert.ok(!got.changed && got.delivery === 'pending' && got.surface === 'terminal')
  assert.deepEqual(s.host.callsOf('agent.launch'), [
    { workspaceId: 'folder:here', agent: 'claude', prompt: terminal.prompt },
  ])
  assert.equal(s.sends()[1].to.terminal, 'term-new')
  assert.equal(s.reads(terminal.send), terminal.all.text)
  assert.equal((await s.targets()).agent, 'claude')
  await s.stop()
})

test('the second send holds only what is new or edited, and All everything', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  await s.send(await s.preview(), toChat('one'))
  s.comment('c2', [3, 3], 'A second one')
  const seen = await s.preview()
  assert.deepEqual([seen.new.comments, seen.new.tests], [1, 0])
  assert.deepEqual([seen.all.comments, seen.all.tests], [2, 1])
  await s.send(seen, toChat('one'))
  assert.equal(s.reads(seen.send), seen.new.text)
  assert.equal((await s.preview()).new.key, '')
  await s.stop()
})

test('feedback that changed after the preview is not sent', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  const seen = await s.preview()
  s.answer({ do: 'comment-edit', id: 'c1', text: 'Edited' })
  assert.deepEqual(await s.send(seen, toChat('one')), { changed: true })
  assert.deepEqual(s.orca.prompts(), [])
  assert.deepEqual(s.sends(), [])
  // The target takes the new preview at once.
  assert.ok(!(await s.send(await s.preview(), toChat('one'))).changed)
  await s.stop()
})

test('a send Orca refused marks nothing and says that nothing was sent', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  const refusal = (code: string, message: string) => ({
    json: { ok: false, error: { code, message } },
    exit: 1,
  })
  s.orca.change({ answers: { send: refusal('closed', 'that chat is closed') } })
  const seen = await s.preview()
  await assert.rejects(
    s.send(seen, toChat('one')),
    /Orca did not take it: that chat is closed\. Nothing was sent\./,
  )
  s.orca.change({ answers: { launch: refusal('agent_launch_surface_unavailable', 'No chats') } })
  await assert.rejects(
    s.send(seen, NEW, { surface: 'chat' }),
    /No chats\. Nothing was sent: pick T/,
  )
  s.world.launch = () => {
    throw new Error('the terminal could not open')
  }
  await assert.rejects(s.send(seen, NEW, { surface: 'terminal' }), /Nothing was sent/)
  assert.deepEqual(s.sends(), [])
  assert.equal((await s.preview()).new.comments, 1)
  await s.stop()
})

test('a prompt that may have arrived is recorded as such, and does not count as sent', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  const outcomes: [string, object, string][] = [
    ['send', { hang: true }, 'unknown'],
    ['send', { text: 'done', exit: 0 }, 'unknown'],
    ['send', { text: '', exit: 3 }, 'unknown'],
    ['launch', { text: 'started' }, 'unknown'],
    [
      'launch',
      {
        json: {
          ok: false,
          error: { code: 'runtime_error', message: 'x', data: { operationId: 'o' } },
        },
        exit: 1,
      },
      'unknown',
    ],
    ['launch', { json: { ok: true, result: { outcome: { kind: 'structured' } } } }, 'unconfirmed'],
  ]
  const was = ORCA_TIMEOUTS.sendMs
  for (const [command, answer, outcome] of outcomes) {
    ORCA_TIMEOUTS.sendMs = 'hang' in answer ? 700 : was
    s.orca.change({ answers: { [command]: answer } })
    const target = command === 'send' ? toChat('one') : NEW
    const got = await s.send(await s.preview(), target, { surface: 'chat' })
    assert.ok(!got.changed && got.delivery === outcome, JSON.stringify(got))
    assert.equal(s.sends().at(-1).outcome, outcome)
  }
  ORCA_TIMEOUTS.sendMs = was
  assert.equal((await s.preview()).new.comments, 1)

  // An agent that started without the prompt has nothing: the send is taken out again.
  const before = s.sends().length
  s.orca.change({
    answers: {
      launch: {
        json: {
          ok: true,
          result: {
            outcome: { kind: 'terminal', handle: 'h1' },
            receipt: { detail: 'No chats here' },
            prompt: { outcome: 'not-delivered' },
          },
        },
      },
    },
  })
  const got = await s.send(await s.preview(), NEW, { surface: 'chat' })
  assert.ok(!got.changed && got.delivery === 'not-delivered' && got.why === 'No chats here')
  assert.equal(s.sends().length, before)
  await s.stop()
})

test('the chat that wrote the review comes first and says so, while it takes a prompt', async () => {
  const s = await setup()
  const writer = chatOf(WROTE, { updatedAt: 1 })
  s.orca.change({
    chats: [chatOf('late', { updatedAt: 9 }), writer, chatOf('busy', { state: 'working' })],
  })
  let got = await s.targets()
  assert.deepEqual(
    got.targets.map((t) => [t.key, t.kind === 'chat' ? !!t.wrote : null]),
    [
      [`chat:${WROTE}`, true],
      ['chat:late', false],
      ['chat:busy', false],
      ['new:claude', null],
    ],
  )
  s.orca.change({ chats: [chatOf('late'), { ...writer, state: 'waiting' }] })
  got = await s.targets()
  assert.deepEqual(
    got.targets.map((t) => t.key),
    ['chat:late', 'new:claude'],
  )
  await s.stop()

  const old = await setup({ session: false })
  old.orca.change({ chats: [chatOf('late')] })
  assert.ok(!(await old.targets()).targets.some((t) => t.kind === 'chat' && t.wrote))
  await old.stop()
})

test("the tab offers and reaches only its own workspace's agents, wherever the focus is", async () => {
  const s = await setup()
  s.world.agents['folder:here'] = [{ terminalId: 'typed-in', state: 'done' }]
  s.orca.change({
    chats: [
      chatOf('mine'),
      chatOf('theirs', { worktreeId: 'folder:other' }),
      chatOf('far', { hostId: 'ssh:box' }),
      chatOf('in-terminal', { kind: 'terminal' }),
    ],
  })
  const got = await s.targets()
  assert.deepEqual(
    got.targets.map((t) => t.key),
    ['chat:mine', 'new:claude'],
  )
  assert.deepEqual([got.terminals, got.surface, got.canChat], [true, 'chat', true])
  const seen = await s.preview()
  for (const session of ['theirs', 'far', 'in-terminal', '--help'])
    await assert.rejects(s.send(seen, toChat(session)), /That chat is closed or waits on you now/)
  await assert.rejects(
    s.send(seen, { kind: 'new', agent: 'codex' }, { surface: 'chat' }),
    /installed/,
  )
  await assert.rejects(s.send(seen, NEW), /Nothing was sent/)

  // A review of another workspace, and a workspace on another host.
  const other = s.world.workspaces[1].path
  await assert.rejects(s.ask('review.targets', { ...s.at, root: other }), /is not of the workspace/)
  await assert.rejects(s.ask('review.sendPreview', { ...s.at, root: other, part: 0 }), /is not of/)
  s.world.workspaces[0].hostId = 'ssh:box'
  await assert.rejects(s.targets(), /on another host/)
  await assert.rejects(s.send(seen, toChat('mine')), /on another host/)
  assert.deepEqual(s.orca.prompts(), [])
  assert.deepEqual(s.host.callsOf('agent.launch'), [])
  await s.stop()
})

test('a target takes one prompt at a time, with a pause after it', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  COOLDOWN.ms = 60_000
  try {
    const seen = await s.preview()
    const both = await Promise.allSettled([
      s.send(seen, toChat('one')),
      s.send(seen, toChat('one')),
    ])
    assert.deepEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected'])
    await assert.rejects(
      s.send(await s.preview(), toChat('one'), { scope: 'all' }),
      /Something just went to Chat one\. Nothing was sent/,
    )
    assert.equal(s.orca.prompts().length, 1)
  } finally {
    COOLDOWN.ms = 0
  }
  await s.stop()
})

test('a review takes one send at a time, whatever the target', async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one'), chatOf('two')] })
  const seen = [await s.preview(), await s.preview()]
  assert.notEqual(seen[0].send, seen[1].send)
  const [first, second] = await Promise.allSettled([
    s.send(seen[0], toChat('one')),
    s.send(seen[1], toChat('two')),
  ])
  assert.equal(first.status, 'fulfilled')
  assert.ok(second.status === 'rejected')
  assert.match(
    String(second.reason),
    /Another send of this review is on its way\. Nothing was sent/,
  )
  assert.equal(s.orca.prompts().length, 1)
  const [stored, ...more] = s.sends()
  assert.deepEqual([stored.id, more], [seen[0].send, []])
  await s.stop()
})

test('a review is not deleted while a send of it is on its way', async () => {
  const s = await setup()
  const seen = await s.preview()
  s.world.launch = (async () => {
    await assert.rejects(s.ask('review.delete', s.at), /on their way to an agent/)
    return { terminalId: 'term-new' }
  }) as never
  assert.ok(!(await s.send(seen, NEW, { surface: 'terminal' })).changed)
  assert.equal(s.sends().length, 1)
  await s.stop()
})

test("without Orca's tool a new agent still starts in a terminal", async () => {
  const s = await setup({ noTool: true })
  const got = await s.targets()
  assert.deepEqual([got.canChat, got.targets.map((t) => t.key)], [false, ['new:claude']])
  assert.match(got.chatError!, /was not found/)
  const seen = await s.preview()
  await assert.rejects(s.send(seen, NEW, { surface: 'chat' }), /Nothing was sent: pick Terminal/)
  assert.ok(!(await s.send(seen, NEW, { surface: 'terminal' })).changed)
  assert.deepEqual(await s.ask('review.setSurface', { surface: 'terminal' }), {
    surface: 'terminal',
  })
  assert.equal((await s.targets()).surface, 'terminal')
  await assert.rejects(s.ask('review.setSurface', { surface: 'x' }), /must be chat or terminal/)
  await s.stop()
})

test("a chat's state is read from Orca, also by a worker that started again", async () => {
  const s = await setup()
  s.orca.change({ chats: [chatOf('one')] })
  const seen = await s.preview()
  await s.send(seen, toChat('one'))
  const state = () => s.ask('review.agent', { ...s.at, send: seen.send })
  const cases = { working: 'working', blocked: 'needs-you', waiting: 'needs-you', done: 'finished' }
  for (const [said, shown] of Object.entries(cases)) {
    s.orca.change({ chats: [chatOf('one', { state: said })] })
    assert.deepEqual(await state(), { state: shown, show: false })
  }
  await s.restart()
  assert.equal((await state()).state, 'finished')
  s.orca.change({ chats: [chatOf('other')] })
  assert.equal((await state()).state, 'closed')
  s.orca.change({ answers: { list: { text: 'no', exit: 1 } } })
  assert.equal((await state()).state, 'unknown')
  await assert.rejects(s.ask('review.showAgent', { ...s.at, send: seen.send }), /in a terminal/)
  await assert.rejects(
    s.ask('review.agent', { ...s.at, send: 's-0000000000000000' }),
    /has no send/,
  )
  await assert.rejects(s.ask('review.agent', { ...s.at, send: '../x' }), /Invalid send id/)
  await s.stop()
})

test("a terminal agent's state comes from the host, is posted as it changes, and can be shown", async () => {
  const s = await setup()
  const seen = await s.preview()
  await s.send(seen, NEW, { surface: 'terminal' })
  const at = { ...s.at, send: seen.send }
  const state = () => s.ask('review.agent', at)
  s.world.terminals['folder:here'] = ['term-new']
  assert.deepEqual(await state(), { state: 'starting', show: true })
  s.world.agents['folder:here'] = [{ terminalId: 'term-new', state: 'working' }]
  assert.deepEqual(await state(), { state: 'working', show: true })

  await s.emit({ workspaceId: null, paneKey: 'p', terminalId: 'term-other', state: 'done' })
  await s.emit({ workspaceId: null, paneKey: 'p', terminalId: 'term-new', state: 'waiting' })
  assert.deepEqual(s.posts('review.agentChanged'), [
    { ...at, state: 'needs-you', show: true } satisfies AgentPost,
  ])
  assert.deepEqual(await s.ask('review.showAgent', at), { focused: true })
  assert.deepEqual(s.host.callsOf('terminal.focus'), [{ terminalId: 'term-new' }])

  s.world.agents = {}
  s.world.terminals = {}
  assert.deepEqual(await state(), { state: 'closed', show: false })
  s.world.workspaces.shift()
  assert.equal((await state()).state, 'closed')
  await s.stop()
})

test('what Orca does not list is starting for a while when the send started it, then gone', () => {
  const chat = { kind: 'chat', chat: 'one' } as const
  assert.equal(chatState(chat, [], 0), 'closed')
  assert.equal(chatState({ ...chat, started: true }, [], 1000), 'starting')
  assert.equal(chatState({ ...chat, started: true }, [], 61_000), 'closed')
  assert.equal(chatState({ kind: 'chat', started: true }, [], 0), 'unknown')
  const terminal = { kind: 'terminal', terminal: 't', started: true } as const
  assert.equal(terminalState(terminal, [], true, 61_000), 'closed')
  assert.equal(terminalState(terminal, [], null, 0), 'unknown')
  const many = Array.from({ length: 50 }, () => ({ terminalId: 'x', state: 'done' }))
  assert.equal(terminalState(terminal, many, false, 0), 'unknown')
  assert.equal(terminalState({ kind: 'terminal', handle: 'h' }, [], false, 0), 'unknown')
})

test('the prompt takes added words as one line, and only paths of one word', () => {
  assert.equal(withExtra('Do it.', ' a\n\u2028 b\u0007c  '), 'Do it. a b c')
  assert.equal(withExtra('Do it.', ' \n '), 'Do it.')
  assert.equal(withExtra('Do it.', undefined), 'Do it.')
  assert.throws(() => withExtra('Do it.', 'x'.repeat(EXTRA_MAX + 1)), /longer than 2000/)
  assert.throws(() => withExtra('Do it.', 3), /is not text/)
  assert.equal(promptPath('/home/me/a/flow-review', '/home/me/'), '~/a/flow-review')
  assert.equal(promptPath('/home/meant/x', '/home/me'), '/home/meant/x')
  for (const path of ['/a b/x', '/x/$(id)', '/x/`id`', "/x/a'b", '/x;y'])
    assert.throws(() => promptPath(path, '/home/me'), /cannot carry as one word/)
})

test('on Windows a path goes in a command bare or in double quotes, and is refused when a shell could split or run it', () => {
  // The command is held to the same cases (tests/command/test_shell.py).
  const file = join(ROOT, 'tests', 'windows', 'words.json')
  const { paths } = JSON.parse(readFileSync(file, 'utf8')) as { paths: [string, string | null][] }
  for (const [path, want] of paths)
    if (want === null) assert.throws(() => windowsPath(path), /cannot go in a command/)
    else assert.equal(windowsPath(path), want)
  assert.equal(windowsCommand('py', 'C:\\a b\\x.py'), 'py -I "C:/a b/x.py"')
})

test('a chat of the workspace is known by its path, which Windows writes in several ways', () => {
  const ws = { id: 'w', name: 'w', path: 'C:\\Dev\\Repo' }
  const at = (path: string, platform: string) => inWorkspace(`1a::${path}`, ws, platform)
  for (const path of ['C:\\Dev\\Repo', 'c:/dev/repo', 'C:/Dev/Repo/', 'C:\\Dev\\Repo\\'])
    assert.ok(at(path, 'win32'), path)
  assert.ok(!at('C:\\Dev\\Repo2', 'win32'))
  assert.ok(at('C:\\Dev\\Repo', 'linux'))
  assert.ok(!at('c:/dev/repo', 'linux'))
  assert.ok(!inWorkspace(null, ws) && inWorkspace('w', ws))
})

test('a workspace is named to Orca exactly or not at all', () => {
  for (const path of ['C:\\my repo', 'C:/repo', '\\\\server\\share'])
    assert.equal(worktreeSelector(`1a-2b::${path}`), `id:1a-2b::${path}`)
  assert.equal(worktreeSelector('identity:abc'), 'identity:abc')
  assert.equal(worktreeSelector('1a-2b::/w/my repo'), 'id:1a-2b::/w/my repo')
  for (const id of ['', 'active', '/w/repo', ' folder:x', 'folder:x\n', '1a::C:repo', '1a::repo'])
    assert.throws(() => worktreeSelector(id), /cannot name workspace/)
})

test('a launch that fails with a code and no operation started nothing', () => {
  const failure = (answer: unknown): any => {
    try {
      parseLaunch(JSON.stringify(answer))
    } catch (e) {
      return e
    }
  }
  assert.equal(failure({ ok: false, error: { code: 'x', message: 'No' } }).unknownOutcome, false)
  assert.equal(failure({ ok: false }).unknownOutcome, true)
  assert.equal(failure(null).unknownOutcome, true)
  assert.equal(failure({ ok: true, result: {} }).unknownOutcome, true)
})

test('a program gets one PATH, and the folders of a desktop start only where they exist', () => {
  const two = { Path: 'C:\\a', X: '1' }
  assert.deepEqual(withPath(two, 'win32'), { X: '1', PATH: 'C:\\a' })
  assert.deepEqual(withPath({ ...two, PATH: 'C:\\b' }, 'win32'), { X: '1', PATH: 'C:\\b' })
  const more = ':/opt/homebrew/bin:/usr/local/bin:/usr/bin'
  assert.deepEqual(withPath({ PATH: '/bin' }, 'linux'), { PATH: `/bin${more}` })
})

test("the worker's runs name no session, and reach this machine's Orca", () => {
  const env = {
    HOME: '/h',
    ORCA_USER_DATA_PATH: '/data',
    ORCA_PAIRING_CODE: 'x',
    ORCA_TERMINAL_HANDLE: 'x',
    ORCA_AGENT_SESSION_ID: 'x',
    CLAUDE_CODE_SESSION_ID: 'x',
    HERMES_SESSION_ID: 'x',
  }
  assert.deepEqual(Object.keys(orcaEnv(env)).sort(), ['HOME', 'ORCA_USER_DATA_PATH', 'PATH'])
  assert.deepEqual(Object.keys(withoutSession(env)).sort(), [
    'HERMES_SESSION_ID',
    'HOME',
    'ORCA_PAIRING_CODE',
    'ORCA_USER_DATA_PATH',
    'PATH',
  ])
})
