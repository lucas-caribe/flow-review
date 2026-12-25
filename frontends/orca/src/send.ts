// Prompting agents in Orca: the targets of a workspace, the arguments of Orca's command-line tool and
// what its answers mean. Pure functions of what Orca said; frontends/orca/src/deliver.ts runs them.
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { saidError, type OrcaError } from './orca'
import type { Delivery, SentTo, Session, Surface, Target } from './protocol'

/** One line, with no control characters: the text goes in a label or a prompt. */
export const oneLine = (s: string): string =>
  s
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()

/** The most characters "Add to the prompt" takes. The page's field has the same limit. */
export const EXTRA_MAX = 2000

/** `prompt` followed by `extra`, the words the person typed, as one line. Orca hands a new terminal's
 * prompt to the agent on the command line that starts it, or types it in once the agent is up, where a
 * line break would submit it early. */
export function withExtra(prompt: string, extra: unknown): string {
  if (extra === undefined) return prompt
  if (typeof extra !== 'string') throw new Error('The text added to the prompt is not text')
  if (extra.length > EXTRA_MAX)
    throw new Error(`The text added to the prompt is longer than ${EXTRA_MAX} characters`)
  const line = oneLine(extra)
  return line ? `${prompt} ${line}` : prompt
}

/** A path a shell reads as one plain word: no space, quote, `$`, backtick or other metacharacter. */
const PLAIN_PATH = /^~?[\p{L}\p{N}._/+@-]+$/u

/** A path as a prompt names it, with the home folder as `~`. One that is not a plain word is refused:
 * the prompt could be read by a shell the agent left behind. */
export function promptPath(path: string, home: string = homedir()): string {
  const h = home.replace(/\/+$/, '')
  const shown = h && path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path
  if (!PLAIN_PATH.test(shown))
    throw new Error(`${path} has characters a prompt cannot carry as one word`)
  return shown
}

/** A full Windows path, with forward slashes, that PowerShell, CMD and Git Bash read as one word: bare, or in
 * double quotes with one of WINDOWS_QUOTED. The rest is refused, quoted or not: some agents' launchers are
 * batch files, which read an argument again without its quotes, and PowerShell takes curly quotes as quotes.
 * (`windows_path` in core/shell.py has the same rule.) */
const WINDOWS_PATH = /^(?:[A-Za-z]:|\/)\/[\p{L}\p{Nd}._/+~\- '(),#@]*$/u
const WINDOWS_QUOTED = /[ '(),#@]/

export function windowsPath(path: string): string {
  const slashed = path.replaceAll('\\', '/')
  if (!WINDOWS_PATH.test(slashed))
    throw new Error(
      `${path} cannot go in a command on Windows, where a shell could split or run it. Set FLOW_REVIEW_HOME to a folder with a plain name, for Orca and its agents, and restart Orca`,
    )
  return WINDOWS_QUOTED.test(slashed) ? `"${slashed}"` : slashed
}

/** The command as agents type it on Windows: the launcher at `path`, under the Python of that `name`. */
export const windowsCommand = (name: string, path: string): string =>
  `${name} -I ${windowsPath(path)}`

export type Ws = { id: string; name: string; path: string }
const folderOf = (ws: Ws) => basename(ws.path.replace(/\/+$/, ''))
/** A workspace as a person tells it apart: its folder, and Orca's name for it when that differs. */
export const wsLabel = (ws: Ws): string =>
  ws.name && ws.name !== folderOf(ws) ? `${folderOf(ws)} · ${oneLine(ws.name)}` : folderOf(ws)

/** An agent Orca can start. */
export type Agent = { id: string; name: string }
/** The agent offered when Orca's list of installed ones cannot be read. */
export const FALLBACK_AGENT: Agent = { id: 'claude', name: 'Claude' }

/** An agent as `orca agent list --json` lists it: a chat (`kind: 'chat'`) or one in a terminal. */
export type ListedAgent = {
  orcaSessionId: string | null
  kind: string
  state: string
  worktreeId: string | null
  hostId: string | null
  title: string | null
  agent: string | null
  updatedAt: number | null
  /** A chat's last reply, when it has one. */
  lastAssistantMessage?: string
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** The `result.agents` of an answer of Orca's tool; anything else is an error. */
function agentsIn(stdout: string, command: string): Record<string, unknown>[] {
  let data: { ok?: boolean; result?: { agents?: unknown } } | null
  try {
    data = JSON.parse(stdout)
  } catch {
    throw new Error(`${command} did not answer JSON`)
  }
  if (data?.ok === false) throw new Error(saidError(data).message ?? `${command} failed`)
  const agents = data?.result?.agents
  if (!Array.isArray(agents)) throw new Error(`${command} answered no agents list`)
  return agents.filter((a: unknown): a is Record<string, unknown> => !!a && typeof a === 'object')
}

export const parseAgentList = (stdout: string): ListedAgent[] =>
  agentsIn(stdout, 'orca agent list').map((a) => ({
    orcaSessionId: text(a.orcaSessionId),
    kind: String(a.kind),
    state: String(a.state),
    worktreeId: text(a.worktreeId),
    hostId: text(a.hostId),
    title: text(a.title),
    agent: text(a.agent),
    updatedAt: typeof a.updatedAt === 'number' ? a.updatedAt : null,
    ...(typeof a.lastAssistantMessage === 'string'
      ? { lastAssistantMessage: a.lastAssistantMessage }
      : {}),
  }))

/** An agent id as Orca writes them: `claude`, `qwen-code`. */
const AGENT_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** The agents of `orca agent installed --json`, Orca's default first. */
export function parseInstalled(stdout: string): Agent[] {
  const rows = agentsIn(stdout, 'orca agent installed')
  const out: Agent[] = []
  for (const row of [...rows.filter((a) => a.default === true), ...rows]) {
    const id = text(row.id)
    if (id && AGENT_ID.test(id) && !out.some((x) => x.id === id))
      out.push({ id, name: oneLine(text(row.name) ?? '') || id })
  }
  return out
}

export const newLabel = (name: string): string =>
  /\bagents?\b/i.test(name) ? `New ${name}` : `New ${name} agent`

/** An Orca session id. It goes to Orca's tool, so it is kept to plain characters. */
const SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/

/** A chat takes a prompt when it is idle, or working: Orca queues the prompt behind its turn. One
 * that is blocked or waiting is asking the person something. */
export const chatTakes = (a: ListedAgent): boolean =>
  a.kind === 'chat' &&
  (a.state === 'done' || a.state === 'working') &&
  SESSION.test(a.orcaSessionId ?? '') &&
  (a.hostId === 'local' || a.hostId === null)

/** Whether `worktreeId`, as Orca's tool names a workspace, is `ws` of the host API: the same id, or a
 * `<repo uuid>::<path>` on its path. Windows reads `\` and `/`, and any letter case, as the same path. */
export function inWorkspace(
  worktreeId: string | null,
  ws: Ws,
  platform: string = process.platform,
): boolean {
  if (!worktreeId) return false
  if (worktreeId === ws.id) return true
  const at = worktreeId.indexOf('::')
  const trim = (p: string) =>
    (platform === 'win32' ? p.replaceAll('\\', '/').toLowerCase() : p).replace(/\/+$/, '') || '/'
  return at > 0 && trim(worktreeId.slice(at + 2)) === trim(ws.path)
}

/** Where a prompt can go in `ws`: its chats, the one that is `writer` first and then the most recently
 * active, and a new agent of each of `agents`. */
export function targetsIn(
  ws: Ws,
  chats: readonly ListedAgent[],
  agents: readonly Agent[],
  writer?: Session,
): Target[] {
  const wrote = (a: ListedAgent) => writer?.kind === 'chat' && a.orcaSessionId === writer.chat
  const at = { workspaceId: ws.id, workspace: wsLabel(ws) }
  return [
    ...chats
      .filter((a) => inWorkspace(a.worktreeId, ws) && chatTakes(a))
      .sort((a, b) => +wrote(b) - +wrote(a) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .map((a): Target => ({
        kind: 'chat',
        key: `chat:${a.orcaSessionId}`,
        sessionId: a.orcaSessionId!,
        agent: a.agent ?? '',
        state: a.state === 'done' ? 'idle' : 'working',
        ...at,
        label: oneLine(a.title || a.agent || '') || 'Chat',
        ...(wrote(a) ? { wrote: true } : {}),
      })),
    ...agents.map((a): Target => ({
      kind: 'new',
      key: `new:${a.id}`,
      agent: a.id,
      agentName: a.name,
      ...at,
      label: newLabel(a.name),
    })),
  ]
}

export const parseSurface = (v: unknown): Surface | null =>
  v === 'chat' || v === 'terminal' ? v : null

/** The `--worktree` selector that names workspace `id` of the host API exactly. A form Orca's tool
 * does not take is refused, and never `active` or a bare path: the focus can move, and a path can
 * match two workspaces. */
export function worktreeSelector(id: string): string {
  if (!/\p{Cc}/u.test(id) && id === id.trim()) {
    if (/^(identity|folder):\S+$/.test(id)) return id
    if (/^[A-Za-z0-9-]+::(?:[A-Za-z]:)?[\\/]\S.*$/.test(id)) return `id:${id}`
  }
  throw new Error(
    `Orca's command line cannot name workspace ${oneLine(id)}, so it cannot start a chat there`,
  )
}

export const chatSendArgs = (sessionId: string, prompt: string): string[] => [
  'agent',
  'send',
  '--id',
  `orca_session_id:${sessionId}`,
  '--text',
  prompt,
  '--json',
]

/** The id `orca agent send` gave the message, when it gave one: what `orca agent wait` takes. */
export function sendRequestId(answer: unknown): string | null {
  const id = (answer as { result?: { receipt?: { requestId?: unknown } } } | null)?.result?.receipt
    ?.requestId
  return typeof id === 'string' && SESSION.test(id) ? id : null
}

/** The seconds one `orca agent wait` may wait: it is asked again at the watcher's pace. */
const WAIT_S = 1

export const chatWaitArgs = (requestId: string): string[] => [
  'agent',
  'wait',
  requestId,
  '--timeout',
  String(WAIT_S),
  '--json',
]

/** What `orca agent wait` says of the turn that took a message. `running`: it is queued or under way.
 * `succeeded` and `failed`: it ended. `unproven`: Orca cannot tell, so the listing has to. An answer
 * that cannot be read says nothing, and the turn counts as running. */
export type Turn = 'running' | 'succeeded' | 'failed' | 'unproven'
export function parseWait(stdout: string): Turn {
  let result: { status?: unknown; outcome?: unknown } | undefined
  try {
    result = JSON.parse(stdout)?.result
  } catch {}
  const status = result?.status
  if (status === 'done') return result!.outcome === 'success' ? 'succeeded' : 'failed'
  return status === 'unproven' || status === 'fenced' || status === 'refused'
    ? 'unproven'
    : 'running'
}

/** No `--focus`: the chat opens without taking the focus from what the person is doing. */
export const chatLaunchArgs = (workspaceId: string, prompt: string, agent: string): string[] => [
  'agent',
  'launch',
  '--agent',
  agent,
  '--worktree',
  worktreeSelector(workspaceId),
  '--surface',
  'chat',
  '--prompt',
  prompt,
  '--json',
]

/** An error after which the prompt may have gone. */
export type SendError = OrcaError & { unknownOutcome?: boolean }

/** What `orca agent launch --json` started. */
export type Launched = {
  surface: Surface
  delivery: Delivery
  why?: string
  note?: string
  to: Pick<SentTo, 'chat' | 'handle'>
}

const unknownLaunch = (message: string): SendError =>
  Object.assign(new Error(message), { unknownOutcome: true })

/** Reads `{ ok, result: { outcome: { kind }, receipt: { detail }, prompt: { outcome }, warning } }`: a
 * `structured` outcome is a chat, a `terminal` one the terminal Orca started instead. The tool ran, so
 * an answer that does not say what started leaves the outcome unknown; only an error with a code and
 * no operation comes from before anything was started. */
export function parseLaunch(stdout: string): Launched {
  let data: {
    ok?: boolean
    result?: {
      outcome?: { kind?: unknown; sessionId?: unknown; handle?: unknown }
      receipt?: { detail?: unknown }
      prompt?: { outcome?: unknown }
      warning?: unknown
    }
  } | null
  try {
    data = JSON.parse(stdout)
  } catch {
    throw unknownLaunch('orca agent launch did not answer JSON')
  }
  if (data?.ok !== true) {
    const { message, orcaCode, operationId } = saidError(data)
    throw Object.assign(new Error(message ?? 'orca agent launch did not say what it started'), {
      orcaCode,
      operationId,
      unknownOutcome: !orcaCode || !!operationId || orcaCode === UNKNOWN_OPERATION,
    } satisfies Partial<SendError>)
  }
  const { outcome, receipt, prompt, warning } = data.result ?? {}
  const kind = outcome?.kind
  if (kind !== 'structured' && kind !== 'terminal')
    throw unknownLaunch('orca agent launch answered no known outcome')
  const said = prompt?.outcome
  const delivery: Delivery =
    said === 'journaled' || said === 'handed-to-terminal'
      ? 'delivered'
      : said === 'not-delivered'
        ? 'not-delivered'
        : 'unconfirmed'
  const chat = kind === 'structured'
  const id = text(chat ? outcome?.sessionId : outcome?.handle)
  const note = oneLine(text(warning) ?? '')
  return {
    surface: chat ? 'chat' : 'terminal',
    delivery,
    ...(chat
      ? {}
      : { why: oneLine(text(receipt?.detail) ?? '') || 'Orca started it in a terminal' }),
    ...(note ? { note } : {}),
    to: id ? (chat ? { chat: id } : { handle: id }) : {},
  }
}

export const UNKNOWN_OPERATION = 'agent_session_operation_unknown'
export const NO_CHAT_SURFACE = 'agent_launch_surface_unavailable'
