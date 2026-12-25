// The environment of the programs the worker runs: the `flow-review` command and Orca's own.

export type Env = Record<string, string | undefined>

const isPath = (name: string): boolean => name.toUpperCase() === 'PATH'
/** The value of PATH, however its name is written: a copy of Windows' environment keeps `Path`. */
export const pathOf = (env: Env): string =>
  env.PATH ?? Object.entries(env).find(([name]) => isPath(name))?.[1] ?? ''

/** `env` for a program. Orca hands a plugin a thin PATH when it is started from the desktop, but on Windows
 * it has the user's. There a copy of the environment can hold both `Path` and `PATH`, and gets one. */
export function withPath(env: Env, platform: string = process.platform): Env {
  if (platform !== 'win32')
    return { ...env, PATH: `${env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin:/usr/bin` }
  const rest = Object.entries(env).filter(([name]) => !isPath(name))
  return { ...Object.fromEntries(rest), PATH: pathOf(env) }
}

/** The variables the command reads as the Orca session it runs in (cli/session.py),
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
  const out = withPath(env)
  for (const name of SESSION) delete out[name]
  return out
}

/** For Orca's command-line tool, which reads another server's address and a calling agent's identity
 * from the environment. Only the variable that names this Orca's profile stays. */
export const orcaEnv = (env: Env = process.env): Env =>
  Object.fromEntries(
    Object.entries(withPath(env)).filter(
      ([name]) =>
        !/^(ORCA_|ANTIGRAVITY_|HERMES_SESSION_|CLAUDE_CODE_SESSION_ID$)/.test(name) ||
        name === 'ORCA_USER_DATA_PATH',
    ),
  )
