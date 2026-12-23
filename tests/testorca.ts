// A stand-in for Orca in the tests of sending: its command-line tool, a script that logs what it is
// asked and answers what the test set, and the host. No test reaches a real agent.
import { temp } from './testenv'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mockHost } from 'orca/testing'

export type StandInChat = {
  orcaSessionId: string
  kind: string
  agent: string
  state: string
  worktreeId: string
  hostId: string | null
  title: string
  updatedAt: number
  lastAssistantMessage?: string
}

/** An open chat of workspace `here`, idle unless `extra` says otherwise. */
export const chatOf = (id: string, extra: Partial<StandInChat> = {}): StandInChat => ({
  orcaSessionId: id,
  kind: 'chat',
  agent: 'claude',
  state: 'done',
  worktreeId: 'folder:here',
  hostId: 'local',
  title: `Chat ${id}`,
  updatedAt: 1,
  ...extra,
})

const SCRIPT = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'); const a = process.argv.slice(2)
const at = (name) => path.join(__dirname, name)
fs.appendFileSync(at('log'), JSON.stringify({ a, env: Object.keys(process.env) }) + '\\n')
const set = JSON.parse(fs.readFileSync(at('set.json'), 'utf8'))
const said = a[1] === 'list' ? { ok: true, result: { agents: set.chats } }
  : a[1] === 'installed' ? { ok: true, result: { agents: set.installed } }
  : a[1] === 'launch' ? { ok: true, result: { outcome: { kind: 'structured', sessionId: 'started-1' }, prompt: { outcome: 'journaled' } } }
  : a[1] === 'wait' ? { ok: true, result: set.waits[a[2]] || { status: 'timed_out', stage: 'queued' } }
  : { ok: true, result: set.request ? { status: 'accepted', receipt: { requestId: set.request } } : { accepted: true } }
if (a[1] === 'wait') process.exitCode = { done: 0, timed_out: 2 }[said.result.status] ?? 1
const own = set.answers[a[1]]
if (own && own.hang) setTimeout(() => {}, 5000)
else {
  process.stdout.write(own && 'text' in own ? own.text : JSON.stringify(own && own.json ? own.json : said))
  if (own) process.exitCode = own.exit || 0
}
`

export type StandInAnswer = { json?: unknown; text?: string; exit?: number; hang?: boolean }

export function standInOrca() {
  const dir = temp()
  const bin = join(dir, 'orca')
  const log = join(dir, 'log')
  writeFileSync(bin, SCRIPT)
  chmodSync(bin, 0o755)
  const set = {
    chats: [] as StandInChat[],
    installed: [{ id: 'claude', name: 'Claude', default: true }] as unknown[],
    /** The request id `send` answers; empty for an answer without one. */
    request: '',
    /** By request id, what `wait` answers; `timed_out` without one. */
    waits: {} as Record<string, { status: string; outcome?: string; reason?: string }>,
    /** By command: `list`, `installed`, `send`, `launch`. */
    answers: {} as Record<string, StandInAnswer>,
  }
  const write = () => writeFileSync(join(dir, 'set.json'), JSON.stringify(set))
  write()
  const calls = (): { a: string[]; env: string[] }[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : []
  return {
    bin,
    change(next: Partial<typeof set>) {
      Object.assign(set, next)
      write()
    },
    calls,
    /** The runs that would reach an agent. */
    prompts: () => calls().filter(({ a }) => a[1] === 'send' || a[1] === 'launch'),
    clear: () => rmSync(log, { force: true }),
  }
}

export type HostAgentRow = { terminalId: string | null; state: string; title?: string }

/** A host with the workspaces `here`, at `root`, `other`, which has the focus, and one on another
 * host. `world` can be changed while a test runs. */
export function standInHost(root: string) {
  const world = {
    focus: 'folder:other',
    notified: [] as [string, string][],
    agents: {} as Record<string, HostAgentRow[]>,
    terminals: {} as Record<string, string[]>,
    workspaces: [
      { id: 'folder:here', name: 'here', path: root, hostId: 'local' as string | null },
      { id: 'folder:other', name: 'other', path: temp(), hostId: 'local' },
      { id: 'far', name: 'far', path: '/srv/far', hostId: 'ssh:box' },
    ],
    launch: (): { terminalId: string } => ({ terminalId: 'term-new' }),
  }
  const host = mockHost({
    capabilities: [
      'workspace:read',
      'workspace:write',
      'storage:own',
      'agent:launch',
      'agent:read',
      'notifications:show',
    ],
    results: {
      'workspace.readContext': () => ({
        workspaceId: world.focus,
        branch: '',
        displayName: '',
        terminals: [],
      }),
      'workspace.list': () => ({
        workspaces: world.workspaces.map((w) => ({ ...w, kind: 'folder', branch: null })),
        truncated: false,
      }),
      'agents.list': ({ workspaceId }: { workspaceId: string }) => {
        if (!world.workspaces.some((w) => w.id === workspaceId))
          throw new Error('no such workspace')
        return {
          agents: (world.agents[workspaceId] ?? []).map((a) => ({
            title: null,
            agent: 'claude',
            stateStartedAt: 0,
            ...a,
          })),
        }
      },
      'terminal.list': ({ workspaceId }: { workspaceId: string }) => ({
        terminals: (world.terminals[workspaceId] ?? []).map((id) => ({ id })),
        truncated: false,
      }),
      'agent.launch': () => world.launch(),
      'terminal.focus': () => ({ focused: true }),
      'notifications.show': ({ title, body }: { title: string; body?: string }) => {
        world.notified.push([title, body ?? ''])
        return { delivered: true }
      },
    } as never,
  })
  return { host, world }
}
