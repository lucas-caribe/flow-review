// Reads the review store for the pages, all of it through the `flow-review` command (docs/store.md,
// "Reading"). What was read is kept while the store does not change, which the database file tells
// without a run of the command ("Noticing a change"). Every document goes to the page in parts under
// Orca's 1 MiB cap on an answer.
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { withoutSession } from './env'
import type {
  Branches,
  ClassGraph,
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
import { NO_PYTHON, type Python } from './python'
import { PROGRAMS } from './run'

/** The bytes one answer carries: as base64, 960 KiB of the 1 MiB an answer may have. */
export const PART_BYTES = 720 * 1024
/** The command waits up to 30 s for the store's lock. */
const CLI_TIMEOUT_MS = 45_000
/** How long the repositories found in a workspace are taken as they were. */
export const REPOS_MS = 30_000
/** Workspaces whose repositories are kept. */
const WORKSPACES = 50
/** Documents of several parts kept for the parts still to come, and reviews and class graphs kept as they
 * were read. */
const KEPT = 4
/** The bytes of rows kept. Rows of a diff never change. */
const ROWS_BYTES = 64 * 1024 * 1024

const REVIEW_ID = /^fr-[1-9][0-9]*$/
const DIFF_ID = /^[0-9a-f]{16}$/
const ROWS_NAME = /^files\/[0-9]{5,9}\.json$/
/** What the command prints for rows the store does not have. */
const NO_ROWS = Buffer.from('null')

/** An error with a code that reaches the page. */
export const refuse = (message: string, code = 'invalid_params'): Error =>
  Object.assign(new Error(message), { code })
const gone = () => refuse('The review was updated while it was being read', 'conflict')

const matching = (value: unknown, pattern: RegExp, what: string): string => {
  if (typeof value !== 'string' || !pattern.test(value)) throw refuse(`Invalid ${what}`)
  return value
}
export const reviewId = (value: unknown): string => matching(value, REVIEW_ID, 'review id')
export const diffId = (value: unknown): string => matching(value, DIFF_ID, 'diff id')

const field = (input: unknown, name: string): unknown =>
  input && typeof input === 'object' ? (input as Record<string, unknown>)[name] : undefined

function partOf(input: unknown): number {
  const part = field(input, 'part')
  if (typeof part !== 'number' || !Number.isSafeInteger(part) || part < 0)
    throw refuse('Invalid part')
  return part
}

/** What `flow-review state` answers: `stamp` changes with the reviews and the requests, `notes` with
 * the feedback, and a review's `version` with the review. `updates`: the requests for an update that
 * were saved, each with its review. */
type State = {
  database: string
  stamp: string
  notes: string
  reviews: { id: string; version: string; finished: boolean }[]
  updates: { id: string; review: string }[]
}

/** What the database file looks like. SQLite counts its commits in bytes 24 to 27. A commit that was
 * cut short is rolled back, count included, so the count alone can come back: the file's time and its
 * identity tell those apart. Null when the file cannot be read, and '' when there is none. */
async function markOf(path: string): Promise<string | null> {
  try {
    const file = await open(path)
    try {
      const count = Buffer.alloc(4)
      await file.read(count, 0, 4, 24)
      const { ino, size, mtimeNs } = await file.stat({ bigint: true })
      return `${ino} ${size} ${mtimeNs} ${count.toString('hex')}`
    } finally {
      await file.close()
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null
  }
}

/** `cli` is the bundled command, and `python` what runs it, null when there is none. */
export function createReads(cli: string, python: Promise<Python | null>) {
  const kept = new Map<string, Buffer>()
  const looking = new Map<string, Promise<boolean>>()
  /** The last reviews read, each with its version, and each workspace's last listing with the reviews
   * the store held: the tab opens on what the sidebar has just read. */
  const shows = new Map<string, { version: string; review: Review }>()
  const graphs = new Map<string, ClassGraph>()
  const listings = new Map<string, { reviews: string; listing: Listing }>()
  /** The last feedback read of each review, with the mark the file had before it was read. */
  const feedbacks = new Map<string, { at: string; value: unknown }>()
  /** Rows by review, diff and name, as the JSON a page gets. */
  const rowsKept = new Map<string, Buffer>()
  /** Where the database is, as the command says. */
  let database: string | null = null
  /** The last state read, and the one that stands while the file has the mark `at`. */
  let known: State | null = null
  let last: { at: string; state: State } | null = null
  /** Runs under way, each with the mark the file had before it started. */
  const running = new Map<string, { at: string | null; got: Promise<unknown> }>()
  const removed = new Set<string>()

  async function output(
    args: string[],
    input?: string,
  ): Promise<{ stdout: Buffer; stderr: Buffer }> {
    const found = await python
    if (!found) throw new Error(NO_PYTHON)
    try {
      const running = PROGRAMS.run(found.bin, ['-I', cli, ...args], {
        env: withoutSession(),
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: 512 * 1024 * 1024,
        encoding: 'buffer',
      })
      if (input !== undefined) {
        // A command that ended before it read the change says why on stderr.
        running.child.stdin?.on('error', () => {})
        running.child.stdin?.end(input)
      }
      return await running
    } catch (raw) {
      const e = raw as Error & { code?: unknown; stderr?: Buffer; killed?: boolean }
      if (e.code === 'ENOENT') {
        const missing = found.name === 'python3' ? 'Flow Review needs python3 on PATH' : NO_PYTHON
        throw new Error(missing, { cause: raw })
      }
      const said = String(e.stderr ?? '')
        .trim()
        .replace(/^flow-review: /, '')
      throw new Error(
        said || (e.killed ? 'The flow-review command took too long' : 'flow-review failed'),
        { cause: raw },
      )
    }
  }

  async function command(
    args: string[],
    input?: string,
  ): Promise<{ stdout: string; stderr: string }> {
    const { stdout, stderr } = await output(args, input)
    return { stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') }
  }

  const mark = async () => (database === null ? null : markOf(database))

  /** Runs `read`, or shares the run of that name under way: only when the store has not changed since
   * that one started, so its answer is not older than the question. */
  async function shared<T>(name: string, read: (at: string | null) => Promise<T>): Promise<T> {
    const at = await mark()
    const have = running.get(name)
    if (have && at !== null && have.at === at) return have.got as Promise<T>
    const got = read(at).finally(() => running.get(name)?.got === got && running.delete(name))
    running.set(name, { at, got })
    return got
  }

  /** The state of the store. The command is asked only when the file has changed since the last time.
   * The mark is read before the state, so a change between the two is seen the next time. */
  async function look(): Promise<State> {
    const at = await mark()
    if (at !== null && last?.at === at) return last.state
    return shared('state', async (before) => {
      const state = JSON.parse((await command(['state'])).stdout) as State
      database = state.database
      known = state
      if (before !== null) last = { at: before, state }
      return state
    })
  }
  const has = (state: State | null, id: string) =>
    !removed.has(id) && !!state?.reviews.some((r) => r.id === id)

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

  function keepRows(key: string, rows: Buffer): Buffer {
    rowsKept.delete(key)
    rowsKept.set(key, rows)
    let bytes = 0
    for (const one of rowsKept.values()) bytes += one.length
    for (const [old, one] of rowsKept) {
      if (bytes <= ROWS_BYTES || old === key) break
      rowsKept.delete(old)
      bytes -= one.length
    }
    return rows
  }
  const rowsKey = (id: string, diff: string, name: string) => `${id} ${diff} ${name}`

  /** Reads a review with its file list, and keeps the rows that come with it. */
  const opened = (id: string): Promise<Review> =>
    shared(`show ${id}`, async () => {
      const { stdout } = await output(['show', id, '--rows'])
      let from = 0
      const line = () => {
        const end = stdout.indexOf(10, from)
        const text = stdout.subarray(from, end)
        from = end + 1
        return text
      }
      const head = JSON.parse(line().toString('utf8')) as {
        version: string
        review: Review
        rows: string[]
      }
      const { version, review } = head
      // Copies, so that what is kept does not hold the whole answer.
      for (const name of head.rows) keepRows(rowsKey(id, review.diff, name), Buffer.from(line()))
      shows.delete(id)
      shows.set(id, { version, review })
      for (const old of shows.keys()) if (shows.size > KEPT) shows.delete(old)
      return review
    })

  /** The review with its file list, read again only when it changed. */
  async function current(id: string): Promise<Review> {
    if (shows.has(id)) {
      const { reviews } = await look()
      const have = shows.get(id)
      if (have && reviews.some((r) => r.id === id && r.version === have.version)) return have.review
    }
    return opened(id)
  }

  /** The classes of the review's change. The command reads files of the repository for it, so its answer is
   * kept while the review has that diff. */
  async function classes(id: string): Promise<ClassGraph> {
    const { diff } = await current(id)
    const have = graphs.get(id)
    if (have?.diff === diff) return have
    return shared(`classes ${id}`, async () => {
      const graph = JSON.parse((await command(['classes', id])).stdout) as ClassGraph
      graphs.delete(id)
      graphs.set(id, graph)
      for (const old of graphs.keys()) if (graphs.size > KEPT) graphs.delete(old)
      return graph
    })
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

  /** The reviews the store holds, as one text. */
  const idsIn = (state: State) => state.reviews.map((r) => r.id).join()

  const found = new Map<string, { at: number; reviews: string; repos: Repo[] }>()

  /** The repositories of the workspace at `root`. A search walks folders, so its answer is kept for
   * REPOS_MS, and searched again before that when `fresh` asks or a review came or went: one may be
   * of a repository that was not there. */
  async function repos(root: string, fresh = false): Promise<Repo[]> {
    const reviews = idsIn(await look())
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
    const reviews = (await look()).reviews.map((r) => `${r.id} ${r.finished}`).join()
    const have = listings.get(root)
    if (recent && have?.reviews === reviews) return have.listing
    const all = await repos(root)
    const roots = [...new Set([root, ...all.map((r) => r.path)])].map((r) => `--root=${r}`)
    const [{ stdout, stderr }, waiting] = await Promise.all([
      command(['list', ...roots, '--finished', '--json']),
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
    const rows = named(JSON.parse(stdout) as (ListedReview & { finished?: true })[])
    const listing: Listing = {
      reviews: rows.filter((r) => !r.finished),
      finished: rows.filter((r) => r.finished),
      requests: named(JSON.parse(waiting.stdout) as Listing['requests']),
      problems,
    }
    listings.delete(root)
    listings.set(root, { reviews, listing })
    for (const old of listings.keys()) if (listings.size > WORKSPACES) listings.delete(old)
    return listing
  }

  return {
    look,
    /** The review with its file list, of the same moment. */
    show: current,

    listed,
    repos,
    holds,
    /** Whether the store has the review. */
    exists: async (id: string): Promise<boolean> => has(await look(), id),
    /** Whether it had it when it was last looked at. */
    had: (id: string): boolean => has(known, id),
    async finish(id: string, finished: boolean): Promise<void> {
      await command([finished ? 'finish' : 'reopen', id])
    },
    /** Deletes a review for good, for the user alone (docs/store.md, "Deleting"). */
    async remove(id: string): Promise<void> {
      await command(['user-delete', id])
      removed.add(id)
      shows.delete(id)
      graphs.delete(id)
      feedbacks.delete(id)
      for (const key of rowsKept.keys()) if (key.startsWith(`${id} `)) rowsKept.delete(key)
    },
    async markSeen(id: string): Promise<void> {
      await command(['seen', id])
    },
    async branches(root: string): Promise<Branches> {
      return JSON.parse((await command(['branches', `--repo=${root}`, '--json'])).stdout)
    },
    async compare(root: string, base: string, head?: string): Promise<CompareResult> {
      const args = ['compare', `--repo=${root}`, `--base=${base}`, '--json']
      if (head !== undefined) args.push(`--head=${head}`)
      return JSON.parse((await command(args)).stdout)
    },
    /** One step of a request (`flow-review request`). */
    async requestStep(step: object): Promise<void> {
      await command(['request'], JSON.stringify(step))
    },

    async feedback(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      const read = async (at: string | null) => {
        const have = feedbacks.get(id)
        if (at !== null && have?.at === at) return have.value
        const value: unknown = JSON.parse((await command(['show', id, '--feedback'])).stdout)
        feedbacks.delete(id)
        if (at !== null) feedbacks.set(id, { at, value })
        for (const old of feedbacks.keys()) if (feedbacks.size > KEPT) feedbacks.delete(old)
        return value
      }
      return cut(`feedback ${id}`, input, () => shared(`feedback ${id}`, read))
    },

    /** Applies one change to a review's feedback (`flow-review answer`, which checks it). */
    async answer(id: string, change: unknown): Promise<void> {
      if (!change || typeof change !== 'object') throw refuse('Invalid change')
      await command(['answer', id], JSON.stringify(change))
    },

    sending,
    /** What a send would hold now, with what `frame` adds: the id the send will have, and its prompt. */
    async sendPreview(
      id: string,
      input: unknown,
      frame: () => Pick<SendDocument, 'send' | 'prompt'>,
    ): Promise<Part> {
      return cut(`send ${id}`, input, async (): Promise<SendDocument> => {
        const framed = frame()
        const { stdout } = await command(['send', id, '--preview', `--send=${framed.send}`])
        return { ...JSON.parse(stdout), ...framed }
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
        const here = shown === undefined || has(await look(), String(shown))
        return here ? listing : { ...listing, gone: true }
      })
    },

    async review(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      return cut(`show ${id}`, input, () => current(id))
    },

    async classGraph(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      return cut(`classes ${id}`, input, () => classes(id))
    },

    /** Part of a file's rows, by their bytes. The diff's id is their version: they never change. */
    async rows(input: unknown): Promise<Part> {
      const id = reviewId(field(input, 'id'))
      const diff = diffId(field(input, 'diff'))
      const name = matching(field(input, 'rows'), ROWS_NAME, 'rows name')
      const part = partOf(input)
      const key = rowsKey(id, diff, name)
      let rows = rowsKept.get(key)
      if (!rows) {
        const { stdout } = await shared(key, () => output(['rows', id, diff, name]))
        rows = stdout.subarray(0, -1)
        if (rows.equals(NO_ROWS)) throw gone()
      }
      keepRows(key, rows)
      const parts = Math.ceil(rows.length / PART_BYTES)
      if (part >= parts) throw refuse('Invalid part')
      const data = rows.subarray(part * PART_BYTES, (part + 1) * PART_BYTES).toString('base64')
      return { version: diff, parts, data }
    },
  }
}
export type Reads = ReturnType<typeof createReads>
