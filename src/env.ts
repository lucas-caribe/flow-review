// The environment of the programs the worker runs: the `flow-review` command and Orca's own.

/** Orca hands a plugin a thin PATH when it is started from the desktop. */
export const searchPath = (): string =>
  `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin:/usr/bin`

type Env = Record<string, string | undefined>

/** The variables the command reads as the Orca session it runs in (cli/flow_review_cli/session.py),
 * and the one Claude Code sets beside them. */
const SESSION = [
  'ORCA_TERMINAL_HANDLE',
  'ORCA_PANE_KEY',
  'ORCA_WORKSPACE_ID',
  'ORCA_AGENT_SESSION_ID',
  'CLAUDE_CODE_SESSION_ID',
]

/** For the `flow-review` command: no run of the worker's counts as one of an agent's session, should
 * the worker have been started inside one. */
export function withoutSession(env: Env = process.env): Env {
  const out: Env = { ...env, PATH: searchPath() }
  for (const name of SESSION) delete out[name]
  return out
}

/** For Orca's command-line tool, which reads another server's address and a calling agent's identity
 * from the environment. Only the variable that names this Orca's profile stays. */
export const orcaEnv = (env: Env = process.env): Env =>
  Object.fromEntries(
    Object.entries({ ...env, PATH: searchPath() }).filter(
      ([name]) =>
        !/^(ORCA_|ANTIGRAVITY_|HERMES_SESSION_|CLAUDE_CODE_SESSION_ID$)/.test(name) ||
        name === 'ORCA_USER_DATA_PATH',
    ),
  )
