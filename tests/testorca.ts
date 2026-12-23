// A stand-in for Orca in the tests of sending: its command-line tool, a function that notes what it is
// asked and answers what the test set, and the host. No test reaches a real agent.
import { answerFor, temp } from './testenv'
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

export type StandInAnswer = { json?: unknown; text?: string; exit?: number; hang?: boolean }

export function standInOrca() {
  const bin = join(temp(), 'orca')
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
  const calls: { a: string[]; env: string[] }[] = []

  /** What Orca says to a command, and the code it ends with. */
  function said(a: string[]): [unknown, number] {
    if (a[1] === 'list') return [{ agents: set.chats }, 0]
    if (a[1] === 'installed') return [{ agents: set.installed }, 0]
    if (a[1] === 'launch') {
      const outcome = { kind: 'structured', sessionId: 'started-1' }
      return [{ outcome, prompt: { outcome: 'journaled' } }, 0]
    }
    if (a[1] === 'wait') {
      const turn = set.waits[a[2]] ?? { status: 'timed_out', stage: 'queued' }
      return [turn, ({ done: 0, timed_out: 2 } as Record<string, number>)[turn.status] ?? 1]
    }
    const receipt = { requestId: set.request }
    return [set.request ? { status: 'accepted', receipt } : { accepted: true }, 0]
  }

  answerFor(bin, async (a, { env }) => {
    calls.push({ a, env: Object.keys(env) })
    const own = set.answers[a[1]]
    const [result, ends] = said(a)
    const stdout = own?.text ?? JSON.stringify(own?.json ?? { ok: true, result })
    const code = own ? (own.exit ?? 0) : ends
    await new Promise((done) => setImmediate(done))
    // As Node tells of a program it stopped on its timeout, and of one that failed.
    if (own?.hang) throw Object.assign(new Error('stopped'), { killed: true, signal: 'SIGTERM' })
    if (code) throw Object.assign(new Error(`exit code ${code}`), { code, stdout, stderr: '' })
    return { stdout, stderr: '' }
  })
  return {
    bin,
    change: (next: Partial<typeof set>) => void Object.assign(set, structuredClone(next)),
    calls: () => [...calls],
    /** The runs that would reach an agent. */
    prompts: () => calls.filter(({ a }) => a[1] === 'send' || a[1] === 'launch'),
    clear: () => void calls.splice(0),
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
