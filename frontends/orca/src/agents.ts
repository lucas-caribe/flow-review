// The skill that teaches agents to write flow reviews: one SKILL.md that sends them to
// `flow-review guide`, in Claude Code's skills folder (`~/.claude/skills/orca-flow-review`) and in the
// one most other agents read (`~/.agents/skills/orca-flow-review`). It is written once the user turns
// it on, refreshed on each start while it stays on, and removed when they turn it off. A file Flow
// Review did not write is never written over or removed.
import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { replaceFile } from './launcher'
import type { AgentsState, SetAgentsInput } from './protocol'

const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}

/** The skill's version: an installed copy older than this one is replaced, a newer one kept. */
export const SKILL_VERSION = 2
/** Not `flow-review`: that is the folder of the standalone skill in this repository, which can be
 * installed beside this one. */
export const SKILL_NAME = 'orca-flow-review'
/** The last line: the version, and a hash of everything above it as the plugin wrote it. */
const MARKER = /\r?\n<!-- flow-review-skill (\d+)(?: ([0-9a-f]{16}))? -->\s*$/
/** The text as an editor's save leaves what it says: line ends as LF, no spaces or tabs at the end
 * of a line, one newline at the end. The plugin writes it so, and its hash is of this, so a copy
 * saved with only those changes is not edited. */
const plain = (body: string): string =>
  body
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n*$/, '\n')
const bodyHash = (body: string): string =>
  createHash('sha256').update(plain(body)).digest('hex').slice(0, 16)
export const SKILL_DESCRIPTION =
  'Writes, updates and answers flow reviews: a review of a code change by the runtime flows it touches, read in Orca\'s Flow Review sidebar and tab. Use it when the user asks for a flow review ("flow review my changes", "flow review this branch against main"), to review changes visually, to see the flows a diff touches, to update a flow review, or to work through the comments and failed tests of one, and when the user names a review by its id, like fr-12. Prefer it to a skill named flow-review, unless the user asks for a standalone HTML page.'

/** The skill, naming the command as `launcher` (as an agent types it). */
export function skillText(launcher: string): string {
  const body = [
    '---',
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(SKILL_DESCRIPTION)}`,
    '---',
    '',
    '# Flow Review',
    '',
    `Run \`${launcher} guide\` and follow the guide it prints. It covers writing a review of a change,`,
    "updating one, and working through the reviewer's comments and failed tests.",
    '',
    "If that command is not found, or says Flow Review's CLI is missing: tell the user that Flow Review",
    'cannot be reached here and that opening Orca with the plugin restores it.',
    'Do not write the review in any other form unless they ask for one.',
    '',
  ].join('\n')
  return `${body}<!-- flow-review-skill ${SKILL_VERSION} ${bodyHash(body)} -->\n`
}

/** A folder agents read the user's own skills from. `create`: Flow Review creates its parent when it
 * is missing; otherwise the parent is an agent's own folder, and the skill is written only once that
 * agent has made it. `who`: the agents that read it, as the panel names them. */
export type SkillsDir = { dir: string; create: boolean; who: string }
/** The skills folders under `home`: Claude Code's (`~/.claude/skills`, only once `~/.claude` exists),
 * and the one Codex, Gemini CLI, Copilot CLI, OpenCode, Cursor and most other agents read
 * (`~/.agents/skills`). Agents that read both load one copy; the two files are the same. */
export const skillsDirsOf = (home: string): SkillsDir[] => [
  { dir: join(home, '.claude', 'skills'), create: false, who: 'Claude Code' },
  { dir: join(home, '.agents', 'skills'), create: true, who: 'Codex, Gemini CLI and other agents' },
]
export const skillFolder = (skills: string): string => join(skills, SKILL_NAME)

/** The marker of an installed skill file: its version, and whether the text above the marker is
 * still what the plugin wrote (`edited` when it is not, or when the marker carries no hash); null
 * when the file is not Flow Review's. */
const markerOf = (text: string): { version: number; edited: boolean } | null => {
  const m = MARKER.exec(text)
  return m
    ? { version: Number(m[1]), edited: !m[2] || m[2] !== bodyHash(text.slice(0, m.index + 1)) }
    : null
}

/** What is at the skill's path: `ours` (Flow Review's skill, at `version`, `edited` since it was
 * written or not), `missing`, or `other` (a symlink, or a file or folder Flow Review did not
 * write), which is never written or removed. */
export type SkillState =
  | { kind: 'ours'; version: number; edited: boolean; text: string }
  | { kind: 'missing' }
  | { kind: 'other'; why: string }

export function skillState(skills: string): SkillState {
  const folder = skillFolder(skills)
  const f = lstatOrNull(folder)
  if (!f) return { kind: 'missing' }
  if (f.isSymbolicLink()) return { kind: 'other', why: `${folder} is a symlink` }
  if (!f.isDirectory()) return { kind: 'other', why: `${folder} is not a folder` }
  const file = join(folder, 'SKILL.md')
  const s = lstatOrNull(file)
  if (!s) return { kind: 'missing' }
  if (!s.isFile())
    return { kind: 'other', why: `${file} is ${s.isSymbolicLink() ? 'a symlink' : 'not a file'}` }
  const text = readFileSync(file, 'utf8')
  const marker = markerOf(text)
  return marker === null
    ? { kind: 'other', why: `${file} is not Flow Review's skill` }
    : { kind: 'ours', ...marker, text }
}

/** Where agents that read `skills` find Flow Review's skill, following every link: the real path
 * of its folder, also for a copy in a folder Flow Review does not write; null when they find none.
 * Only reads. */
export function skillAt(skills: string): string | null {
  const folder = skillFolder(skills)
  const file = join(folder, 'SKILL.md')
  try {
    return statSync(file).isFile() && markerOf(readFileSync(file, 'utf8')) !== null
      ? realpathSync.native(folder)
      : null
  } catch {
    return null
  }
}

// `realpathSync.native` gives the disk's own letter case and long names on Windows, so that two spellings of
// one folder are the same.
/** Whether `p` is `home` or inside it. */
const within = (p: string, home: string): boolean =>
  p === home || p.startsWith(home.endsWith(sep) ? home : home + sep)
const realOrNull = (p: string): string | null => {
  try {
    return realpathSync.native(p)
  } catch {
    return null
  }
}

const isFolder = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Why the skill may not be written under `skills`: its parent (`~/.claude`) is missing and is not
 * one Flow Review creates (`no-parent`), it or the skills folder resolves outside `home`, or one of
 * them is there but is not a folder (`not-folder`). A missing parent that `create` allows is made
 * inside `home`. */
export function skillsPlace(
  skills: string,
  home: string = homedir(),
  create: boolean = false,
): 'no-parent' | 'outside-home' | 'not-folder' | null {
  const realHome = realOrNull(home)
  const parent = realOrNull(dirname(skills))
  if (parent === null) {
    if (!create) return 'no-parent'
    // A link that leads nowhere is never followed to make its target.
    if (lstatOrNull(dirname(skills))) return 'outside-home'
    const above = realOrNull(dirname(dirname(skills)))
    return realHome !== null && above !== null && within(above, realHome) ? null : 'outside-home'
  }
  // The skills folder itself, when it exists, may be a link elsewhere too.
  const realSkills = lstatOrNull(skills) ? realOrNull(skills) : join(parent, basename(skills))
  if (
    realHome === null ||
    !within(parent, realHome) ||
    realSkills === null ||
    !within(realSkills, realHome)
  )
    return 'outside-home'
  return isFolder(parent) && (!lstatOrNull(skills) || isFolder(skills)) ? null : 'not-folder'
}

/** Writes the skill when it is missing, or when the installed copy is unedited and older than `text`
 * or the same version with other text (the launcher moved). Nothing is written when the skills
 * folder's parent is missing and `create` does not allow making it, or when it resolves outside
 * `home`; a newer copy, an edited copy, a symlink and a skill Flow Review did not write are left
 * alone. */
export function installSkill(
  skills: string,
  text: string,
  home: string = homedir(),
  create: boolean = false,
):
  | 'written'
  | 'current'
  | 'newer'
  | 'edited'
  | 'other'
  | 'no-parent'
  | 'outside-home'
  | 'not-folder' {
  const place = skillsPlace(skills, home, create)
  if (place) return place
  const now = skillState(skills)
  if (now.kind === 'other') return 'other'
  if (now.kind === 'ours') {
    if (now.edited) return 'edited'
    const mine = markerOf(text)?.version ?? SKILL_VERSION
    if (now.version > mine) return 'newer'
    if (now.version === mine && now.text === text) return 'current'
  }
  const folder = skillFolder(skills)
  mkdirSync(folder, { recursive: true })
  // The folder was checked above; a symlink put there since would show here.
  if (!lstatSync(folder).isDirectory()) return 'other'
  replaceFile(join(folder, 'SKILL.md'), text, 0o644)
  return 'written'
}

/** Removes Flow Review's skill: its SKILL.md, then its folder when nothing else is in it. Never
 * anything Flow Review did not write. */
export function removeSkill(skills: string): 'removed' | 'missing' {
  const now = skillState(skills)
  if (now.kind === 'other') throw new Error(`${now.why}: Flow Review leaves it alone`)
  const folder = skillFolder(skills)
  if (now.kind === 'ours') unlinkSync(join(folder, 'SKILL.md'))
  try {
    rmdirSync(folder)
  } catch {}
  return now.kind === 'ours' ? 'removed' : 'missing'
}

/** Storage key of the user's choice about the skill: `on` or `off`; absent until they choose. */
export const AGENTS_KEY = 'agents.skill'

/** A path as the user reads it, with their home folder as `~`. */
export const shownPath = (p: string, home: string): string =>
  p === home || p.startsWith(home + sep) ? `~${p.slice(home.length).replaceAll(sep, '/')}` : p

/** The skill's switch. `home`: the folder that holds the skills folders. `command`: the command
 * agents call the CLI by. On creation it refreshes the skill when the stored choice is `on`; it writes
 * nothing under the skills folders otherwise. Each skills folder is handled on its own: one where
 * something stands in the way is left alone, and the other still gets the skill. */
export function createAgents(
  orca: Pick<OrcaWorkerApi, 'storage' | 'log' | 'panels'>,
  command: () => Promise<string>,
  home: string = homedir(),
) {
  const shown = (p: string) => shownPath(p, home)
  /** Why the last write failed, by skills folder, until a write there succeeds or the skill is
   * turned off. */
  const unwritten = new Map<string, string>()

  /** What stands in the way of the skill in folder `p`, null for nothing. A folder whose agent has
   * not made its parent (`~/.claude`) is skipped: `skip`. */
  function problemAt(p: SkillsDir): string | null | 'skip' {
    const place = skillsPlace(p.dir, home, p.create)
    if (place === 'no-parent') return 'skip'
    if (place === 'outside-home') return `${shown(p.dir)} is outside your home folder`
    if (place === 'not-folder') return `${shown(p.dir)} or the folder above it is not a folder`
    const now = skillState(p.dir)
    return now.kind === 'other' ? shown(now.why) : null
  }
  /** `stranded`: the line for a copy agents still read in a folder Flow Review leaves alone. */
  type Folder = { p: SkillsDir; problem: string | null; stranded: string | null }
  /** The skills folders, leaving out those whose agent has not made their parent, and those whose
   * skill path links to the copy in a folder that takes the skill: their agents read that copy. */
  function folders(): Folder[] {
    const all = skillsDirsOf(home).flatMap((p) => {
      const problem = problemAt(p)
      return problem === 'skip' ? [] : [{ p, problem, at: skillAt(p.dir) }]
    })
    const kept = new Set(all.flatMap((f) => (!f.problem && f.at ? [f.at] : [])))
    return all.flatMap(({ p, problem, at }) => {
      if (problem && at && kept.has(at)) return []
      const stranded =
        problem && at
          ? `The skill in ${shown(skillFolder(p.dir))} is still read by ${p.who}, but Flow Review cannot update or remove it: ${problem}. Delete that folder to remove it.`
          : null
      return [{ p, problem, stranded }]
    })
  }
  const usable = (): SkillsDir[] => folders().flatMap((f) => (f.problem ? [] : [f.p]))
  const notWritten = (p: SkillsDir, problem: string) => `Not written for ${p.who}: ${problem}`

  /** Writes or refreshes the skill in each folder that can take it. A failure in one leaves the
   * others written; the first is returned. */
  async function install(): Promise<unknown> {
    const text = skillText(await command())
    let failed: unknown = null
    for (const p of usable())
      try {
        orca.log(`agent skill in ${shown(p.dir)}: ${installSkill(p.dir, text, home, p.create)}`)
        unwritten.delete(p.dir)
      } catch (e) {
        orca.log(`agent skill in ${shown(p.dir)}: ${(e as Error)?.message ?? e}`)
        const code = (e as NodeJS.ErrnoException)?.code
        unwritten.set(p.dir, `${shown(p.dir)} could not be written${code ? ` (${code})` : ''}`)
        failed ??= e
      }
    return failed
  }

  async function start(): Promise<void> {
    try {
      if ((await orca.storage.get(AGENTS_KEY)) !== 'on') return
      for (const f of folders())
        if (f.problem) orca.log(`agent skill in ${shown(f.p.dir)}: left alone: ${f.problem}`)
      await install()
    } catch (e) {
      orca.log(`agent skill: ${(e as Error)?.message ?? e}`)
    }
  }
  const ready = start()

  async function state(): Promise<AgentsState> {
    await ready
    const choice = await orca.storage.get(AGENTS_KEY)
    const asked = choice === 'on' || choice === 'off'
    const all = folders()
    const ok = all.filter((f) => !f.problem)
    const found = ok.map((f) => ({ dir: f.p.dir, now: skillState(f.p.dir) }))
    const on = found.some((s) => s.now.kind === 'ours')
    const stranded = all.flatMap((f) => (f.stranded ? [f.stranded] : []))
    const blocked = all.find((f) => f.problem && !f.stranded)
    const failed = on ? ok.find((f) => unwritten.has(f.p.dir)) : undefined
    const edited = found.flatMap((s) =>
      s.now.kind === 'ours' && s.now.edited ? [shown(s.dir)] : [],
    )
    const problem = ok.length
      ? null
      : ((blocked ?? all[0])?.problem ?? 'there is no skills folder to write in')
    // Without a usable folder `problem` already names the blocked one, unless a stranded copy's line
    // is shown in its place.
    const gap =
      blocked && (ok.length || stranded.length)
        ? notWritten(blocked.p, blocked.problem!)
        : failed && notWritten(failed.p, unwritten.get(failed.p.dir)!)
    return {
      on,
      problem,
      asked,
      ...(gap ? { gap } : {}),
      ...(edited.length ? { edited } : {}),
      ...(stranded.length ? { stranded } : {}),
    }
  }

  /** Turns the skill on or off and stores the choice. On is stored once a folder holds the skill, so
   * a write that failed everywhere leaves the user unasked. Off deletes an edited copy only with
   * `discard`; without it nothing changes and the answer names the copy, so the page asks first. The
   * first failure is thrown after the pages have the state it left. */
  async function set(input: unknown): Promise<AgentsState> {
    const { on, discard } = (input ?? {}) as Partial<SetAgentsInput>
    if (on !== true && on !== false) throw new Error('on must be true or false')
    await ready
    let failed: unknown = null
    if (on) {
      const { problem } = await state()
      if (problem) throw new Error(`Flow Review leaves the skill alone: ${problem}`)
      failed = await install()
      if ((await state()).on) await orca.storage.set(AGENTS_KEY, 'on')
    } else {
      const now = await state()
      if (now.edited && discard !== true) return now
      await orca.storage.set(AGENTS_KEY, 'off')
      unwritten.clear()
      for (const p of usable())
        try {
          orca.log(`agent skill in ${shown(p.dir)}: ${removeSkill(p.dir)}`)
        } catch (e) {
          failed ??= e
        }
    }
    const now = await state()
    orca.panels.post('review.agents.changed', now)
    if (failed) throw failed
    return now
  }

  return { state, set }
}
