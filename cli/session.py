"""The Orca session a command runs in: how the plugin finds the chat that wrote a review."""


def caller_session(env):
    """The session the process with this environment runs in, or None outside Orca. A terminal agent
    has ORCA_TERMINAL_HANDLE, with its pane and its workspace; a chat has ORCA_AGENT_SESSION_ID. The
    plugin's worker runs the command without these variables (`withoutSession` in frontends/orca/src/env.ts), so a
    run of its own names no session."""
    if env.get("ORCA_TERMINAL_HANDLE"):
        found = {
            "kind": "terminal",
            "terminal": env["ORCA_TERMINAL_HANDLE"],
            "pane": env.get("ORCA_PANE_KEY"),
            "worktree": env.get("ORCA_WORKSPACE_ID"),
        }
    elif env.get("ORCA_AGENT_SESSION_ID"):
        found = {"kind": "chat", "chat": env["ORCA_AGENT_SESSION_ID"]}
    else:
        return None
    return {k: v for k, v in found.items() if v}
