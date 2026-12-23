// Reads the review store for the pages. The `flow-review` command answers what it can (docs/store.md,
// "Reading"); the rows of a file, which never change, are read from the store directly. Every
// document goes to the page in parts under Orca's 1 MiB cap on an answer.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { promisify } from 'node:util'
import { withoutSession } from './env'
import type {
  Branches,
  CompareResult,
  Feedback,
  ListedReview,
  Listing,
  Part,
  PlaceInput,
  PlaceResult,
  Repo,
  Review,
  Send,
  SendDocument,
  Session,
} from './protocol'

const run = promisify(execFile)

/** The bytes one answer carries: as base64, 960 KiB of the 1 MiB an answer may have. */
export const PART_BYTES = 720 * 1024
/** The command waits up to 30 s for the store's lock. */
const CLI_TIMEOUT_MS = 45_000
/** How long the repositories found in a workspace are taken as they were. */
export const REPOS_MS = 30_000
/** Workspaces whose repositories are kept. */
const WORKSPACES = 50
/** Documents of several parts kept for the parts still to come. */
const KEPT = 4

const REVIEW_ID = /^[0-9]{8}-[0-9a-f]{6}$/
const DIFF_ID = /^[0-9a-f]{16}$/
const ROWS_NAME = /^files\/[0-9]{5,9}\.json$/

/** An error with a code that reaches the page. */
export const refuse = (message: string, code = 'invalid_params'): Error =>
  Object.assign(new Error(message), { code })
const gone = () => refuse('The review was updated while it was being read', 'conflict')

const matching = (value: unknown, pattern: RegExp, what: string): string => {
  if (typeof value !== 'string' || !pattern.test(value)) throw refuse(`Invalid ${what}`)
  return value
}
export const reviewId = (value: unknown): string => matching(value, REVIEW_ID, 'review id')

const field = (input: unknown, name: string): unknown =>
  input && typeof input === 'object' ? (input as Record<string, unknown>)[name] : undefined

function partOf(input: unknown): number {
  const part = field(input, 'part')
  if (typeof part !== 'number' || !Number.isSafeInteger(part) || part < 0)
    throw refuse('Invalid part')
  return part
}

/** `cli` is the bundled command; `store` answers the store's folder. */
export function createReads(cli: string, store: () => string) {
  const kept = new Map<string, Buffer>()
  const looking = new Map<string, Promise<boolean>>()
  /** The last reviews read, each with the stamp of its file, and each workspace's last listing with
   * the reviews the store held: the tab opens on what the sidebar has just read. */
  const shows = new Map<string, { stamp: string; review: Promise<Review> }>()
  const listings = new Map<string, { reviews: string; listing: Listing }>()

  async function command(
    args: string[],
    input?: string,
  ): Promise<{ stdout: string; stderr: string }> {
    try {
      const running = run('python3', ['-I', cli, ...args], {
        env: withoutSession(),
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: 512 * 1024 * 1024,
      })
      if (input !== undefined) {
        // A command that ended before it read the change says why on stderr.
        running.child.stdin?.on('error', () => {})
        running.child.stdin?.end(input)
      }
      return await running
    } catch (raw) {
      const e = raw as Error & { code?: unknown; stderr?: string; killed?: boolean }
      if (e.code === 'ENOENT') throw new Error('Flow Review needs python3 on PATH', { cause: raw })
      const said = String(e.stderr ?? '')
        .trim()
        .replace(/^flow-review: /, '')
      throw new Error(
        said || (e.killed ? 'The flow-review command took too long' : 'flow-review failed'),
        { cause: raw },
      )
    }
  }

  /** Part `part` of the document `read` answers. Part 0 reads it now; the parts after it come from
   * the document part 0 was cut from, which `version` names. */
  async function cut(name: string, input: unknown, read: () => Promise<unknown>): Promise<Part> {
    const part = partOf(input)
    let version = field(input, 'version')
    let bytes: Buffer | undefined
    if (part === 0) {
      bytes = Buffer.from(JSON.stringify(await read()), 'utf8')
      version = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
      const key = `${name} ${version}`
      kept.delete(key)
      if (bytes.length > PART_BYTES) kept.set(key, bytes)
      for (const old of kept.keys()) if (kept.size > KEPT) kept.delete(old)
    } else {
      if (typeof version !== 'string') throw refuse('Invalid version')
      bytes = kept.get(`${name} ${version}`)
      if (!bytes) throw gone()
    }
    const parts = Math.ceil(bytes.length / PART_BYTES)
    if (part >= parts) throw refuse('Invalid part')
    const data = bytes.subarray(part * PART_BYTES, (part + 1) * PART_BYTES).toString('base64')
    return { version: version as string, parts, data }
  }

  /** The review and its file list, of the same moment. */
  async function show(id: string): Promise<Review> {
    const { stdout } = await command(['show', id, '--json'])
    const { feedback: _f, folder: _d, session: _s, ...review } = JSON.parse(stdout)
    return review
  }

  /** The review as `show` answers it, read again only when its file changed. */
  async function current(id: string): Promise<Review> {
    const path = join(store(), 'reviews', id, 'review.json')
    const at = await stat(path, { bigint: true }).catch(() => null)
    if (!at) return show(id)
    const stamp = `${path} ${at.ino} ${at.mtimeNs} ${at.size}`
    const have = shows.get(id)
    if (have?.stamp === stamp) return have.review
    const review = show(id)
    shows.delete(id)
    shows.set(id, { stamp, review })
    for (const old of shows.keys()) if (shows.size > KEPT) shows.delete(old)
    review.catch(() => shows.get(id)?.review === review && shows.delete(id))
    return review
  }

  /** What sending needs to know of a review: its workspace, who wrote it, what was sent and what the
   * reviewer added. */
  async function sending(
    id: string,
  ): Promise<{ root: string; session?: Session; sends: Send[]; feedback: Feedback }> {
    const { stdout } = await command(['show', id, '--json'])
    const { root, session, feedback } = JSON.parse(stdout) as {
      root: string
      session?: Session
      feedback: Feedback
    }
    return { root, session, sends: feedback.sends, feedback }
  }

  const namesIn = async (folder: string): Promise<string[]> => {
    try {
      return (await readdir(folder)).sort()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw e
    }
  }

  /** A hash that changes when one of the files `names` of any review does, or one of `others`. */
  async function stampOf(names: string[], others: string[] = []): Promise<string> {
    const folder = join(store(), 'reviews')
    const paths = (await namesIn(folder))
      .filter((n) => REVIEW_ID.test(n))
      .flatMap((id) => names.map((name) => join(folder, id, name)))
    for (const dir of others)
      paths.push(...(await namesIn(join(store(), dir))).map((n) => join(store(), dir, n)))
    if (!paths.length) return ''
    const hash = createHash('sha256')
    for (const path of paths) {
      const at = await stat(path, { bigint: true }).catch(() => null)
      hash.update(`${path} ${at?.ino} ${at?.mtimeNs} ${at?.size}\n`)
    }
    return hash.digest('hex').slice(0, 32)
  }

  const found = new Map<string, { at: number; reviews: string; repos: Repo[] }>()

  /** The repositories of the workspace at `root`. A search walks folders, so its answer is kept for
   * REPOS_MS, and searched again before that when `fresh` asks or a review came or went: one may be
   * of a repository that was not there. */
  async function repos(root: string, fresh = false): Promise<Repo[]> {
    const reviews = (await namesIn(join(store(), 'reviews'))).join()
    const have = found.get(root)
    if (!fresh && have && have.reviews === reviews && Date.now() - have.at < REPOS_MS)
      return have.repos
    const got = JSON.parse((await command(['repos', `--repo=${root}`, '--json'])).stdout) as Repo[]
    found.delete(root)
    found.set(root, { at: Date.now(), reviews, repos: got })
    for (const old of found.keys()) if (found.size > WORKSPACES) found.delete(old)
    return got
  }

  /** Whether `repository` is one of the workspace at `root`. One not known yet is searched for. */
  async function holds(root: string, repository: string): Promise<boolean> {
    if (repository === root) return true
    const has = (all: Repo[]) => all.some((r) => r.path === repository)
    return has(await repos(root)) || has(await repos(root, true))
  }

  /** The reviews and the waiting requests of the workspace at `root`: those of its repositories. */
  async function listed(root: string, recent = false): Promise<Listing> {
    const names = (await namesIn(join(store(), 'reviews'))).join()
    const reviews = `${store()} ${names} ${await stampOf(['archived'])}`
    const have = listings.get(root)
    if (recent && have?.reviews === reviews) return have.listing
    const all = await repos(root)
    const roots = [...new Set([root, ...all.map((r) => r.path)])].map((r) => `--root=${r}`)
    const [{ stdout, stderr }, waiting] = await Promise.all([
      command(['list', ...roots, '--archived', '--json']),
      command(['requests', ...roots, '--json']),
    ])
    const problems = stderr
      .split('\n')
      .filter(Boolean)
      .map((line) => line.replace(/^flow-review: /, ''))
    const named = <T extends { root: string }>(rows: T[]) =>
      rows.map((row) => {
        const repo = all.find((r) => r.path === row.root && !r.own)
        return repo ? { ...row, repo: repo.name } : row
      })
    const rows = named(JSON.parse(stdout) as (ListedReview & { archived?: true })[])
    const listing: Listing = {
      reviews: rows.filter((r) => !r.archived),
      archived: rows.filter((r) => r.archived),
      requests: named(JSON.parse(waiting.stdout) as Listing['requests']),
      problems,
    }
    listings.delete(root)
    listings.set(root, { reviews, listing })
    for (const old of listings.keys()) if (listings.size > WORKSPACES) listings.delete(old)
    return listing
  }

  return {
    show,

    /** A value that changes when a review is saved, updated, archived, restored or deleted. Each save
     * replaces review.json with a new file. */
    stamp: () => stampOf(['review.json', 'unseen', 'archived'], ['requests']),
    /** The same for what the reviewer added: each change replaces feedback.json. */
    notes: () => stampOf(['feedback.json']),

    listed,
    repos,
    holds,
    /** Whether the store has the review. */
    exists: (id: string): boolean => existsSync(join(store(), 'reviews', id)),
    async archive(id: string, archived: boolean): Promise<void> {
      await command([archived ? 'archive' : 'restore', id])
    },
    /** Deletes a review for good, for the user alone (docs/store.md, "Deleting"). */
    async remove(id: string): Promise<void> {
      await command(['user-delete', id])
      shows.delete(id)
    },
    async markSeen(id: string): Promise<void> {
      await command(['seen', id])
    },
    async branches(root: string): Promise<Branches> {
      return JSON.parse((await command(['branches', `--repo=${root}`, '--json'])).stdout)
    },
    async compare(root: string, base: string): Promise<CompareResult> {
      const args = ['compare', `--repo=${root}`, `--base=${base}`, '--json']
      return JSON.parse((await command(args)).stdout)
    },
    /** One step of a request (`flow-review request`). */
    async requestStep(step: object): Promise<void> {
      await command(['request'], JSON.stringify(step))
    },

    async feedback(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      return cut(`feedback ${id}`, input, async () => {
        const { stdout } = await command(['show', id, '--json'])
        return JSON.parse(stdout).feedback
      })
    },

    /** Applies one change to a review's feedback (`flow-review answer`, which checks it). */
    async answer(id: string, change: unknown): Promise<void> {
      if (!change || typeof change !== 'object') throw refuse('Invalid change')
      await command(['answer', id], JSON.stringify(change))
    },

    sending,
    /** What a send would hold now, with what `frame` adds: the command to name in the prompt. */
    async sendPreview(
      id: string,
      input: unknown,
      frame: () => Pick<SendDocument, 'send' | 'prompt'>,
    ): Promise<Part> {
      return cut(`send ${id}`, input, async (): Promise<SendDocument> => {
        const { stdout } = await command(['send', id, '--preview'])
        return { ...JSON.parse(stdout), ...frame() }
      })
    },
    /** Records a step of a send (`flow-review send`). False when what it names is not what the review
     * holds now, and then nothing is stored. */
    async recordSend(id: string, step: object): Promise<boolean> {
      const { stdout } = await command(['send', id], JSON.stringify(step))
      return stdout.trim() !== 'changed'
    },

    /** Whether the code differs from the review's diff. Pages that ask at once share one answer. */
    changed(id: string): Promise<boolean> {
      let got = looking.get(id)
      if (!got) {
        got = command(['refresh', id, '--check'])
          .then(({ stdout }) => stdout.trim() === 'changed')
          .finally(() => looking.delete(id))
        looking.set(id, got)
      }
      return got
    },
    /** Loads the present code into a review (`flow-review refresh`). */
    async refresh(id: string): Promise<void> {
      await command(['refresh', id])
    },
    /** Where rows of an earlier diff are in the review's present one. */
    async place(input: unknown): Promise<PlaceResult> {
      const id = reviewId(field(input, 'id'))
      const { diff, file, rows } = input as PlaceInput
      const { stdout } = await command(['place', id], JSON.stringify({ diff, file, rows }))
      return { place: JSON.parse(stdout) }
    },

    async list(input: unknown): Promise<Part> {
      const root = field(input, 'root')
      if (typeof root !== 'string' || !isAbsolute(root) || root.includes('\0'))
        throw refuse('Invalid workspace folder')
      const shown = field(input, 'shown')
      if (shown !== undefined) reviewId(shown)
      return cut(`list ${root}`, input, async (): Promise<Listing> => {
        const listing = await listed(root, field(input, 'recent') === true)
        const here = shown === undefined || existsSync(join(store(), 'reviews', String(shown)))
        return here ? listing : { ...listing, gone: true }
      })
    },

    async review(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      return cut(`show ${id}`, input, () => current(id))
    },

    /** Part of a rows file, by its bytes: the file is immutable, so nothing is kept. */
    async rows(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      const diff = matching(field(input, 'diff'), DIFF_ID, 'diff id')
      const name = matching(field(input, 'rows'), ROWS_NAME, 'rows file')
      const part = partOf(input)
      const folder = join(store(), 'reviews', id, 'diffs', diff)
      try {
        const real = await realpath(join(folder, name))
        if (!real.startsWith((await realpath(join(store(), 'reviews'))) + sep))
          throw refuse('That is not a file of the store')
        const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW)
        try {
          const { size } = await file.stat()
          const parts = Math.max(1, Math.ceil(size / PART_BYTES))
          if (part >= parts) throw refuse('Invalid part')
          const start = part * PART_BYTES
          const bytes = Buffer.alloc(Math.min(PART_BYTES, size - start))
          let got = 0
          while (got < bytes.length) {
            const { bytesRead } = await file.read(bytes, got, bytes.length - got, start + got)
            if (!bytesRead) throw gone()
            got += bytesRead
          }
          return { version: diff, parts, data: bytes.toString('base64') }
        } finally {
          await file.close()
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw gone()
        throw e
      }
    },
  }
}
export type Reads = ReturnType<typeof createReads>
