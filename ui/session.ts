// The reviews of one workspace, as a page follows them: reads the newest one, reads again when the
// store changed, and loads a file's rows when they are asked for. No DOM, so the tests drive it against the
// real worker.
import type {
  FileEntry,
  Listing,
  Part,
  PartInput,
  ReadRequests,
  Review,
  Row,
} from '../src/protocol'

/** Sends a request to the worker (`orca.plugin.request`), waiting `timeoutMs` for its answer. */
export type Ask = (name: string, input?: unknown, timeoutMs?: number) => Promise<unknown>

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code
export const messageOf = (e: unknown): string =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** `ask` that waits and asks again when Orca says there were too many requests (it takes 120 in 10
 * seconds from a page). */
export function patient(ask: Ask, pause: (ms: number) => Promise<unknown> = wait): Ask {
  return async (name, input, timeoutMs) => {
    for (let left = 5; ; left--) {
      try {
        return await ask(name, input, timeoutMs)
      } catch (e) {
        if (codeOf(e) !== 'rate_limited' || !left) throw e
        await pause(Math.min(Number((e as { retryAfterMs?: number }).retryAfterMs) || 1000, 10_000))
      }
    }
  }
}

function bytesOf(data: string): Uint8Array {
  const text = atob(data)
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out
}

/** The document `name` answers, with its version. A document that changed between two parts is read
 * again from the start, so the parts joined are always of one version. */
export async function readDocument<K extends keyof ReadRequests>(
  ask: Ask,
  name: K,
  input: ReadRequests[K],
): Promise<{ version: string; value: unknown }> {
  for (let left = 3; ; left--) {
    try {
      const get = (at: PartInput) => ask(name, { ...input, ...at }) as Promise<Part>
      const first = await get({ part: 0 })
      const pieces = [bytesOf(first.data)]
      for (let part = 1; part < first.parts; part++) {
        const next = await get({ part, version: first.version })
        if (next.version !== first.version)
          throw Object.assign(new Error('The review changed while it was read'), {
            code: 'conflict',
          })
        pieces.push(bytesOf(next.data))
      }
      // Decoded as a stream: a part can end inside a character.
      const decoder = new TextDecoder()
      let text = ''
      for (const piece of pieces) text += decoder.decode(piece, { stream: true })
      return { version: first.version, value: JSON.parse(text + decoder.decode()) }
    } catch (e) {
      if (codeOf(e) !== 'conflict' || left <= 1) throw e
    }
  }
}

export type State = {
  phase: 'loading' | 'empty' | 'ready' | 'error'
  list: Listing['reviews']
  requests: Listing['requests']
  review: Review | null
  /** Why the last read failed. With a review, that one stays on screen. */
  error: string | null
}

/** What `rows` rejects with when the review it was asked for is no longer the one on screen. */
export const STALE = 'stale'

/** `changed` runs after each change of the state. `beside` reads what has to come with the new diff of
 * the review on screen: the review waits for it. `quick`: the first read takes the list the worker read
 * last, for a page that opens on a review just picked elsewhere. */
export function createSession(
  ask: Ask,
  root: string,
  changed: (state: State) => void,
  beside?: (review: Review) => Promise<void>,
  quick = false,
) {
  let state: State = { phase: 'loading', list: [], requests: [], review: null, error: null }
  let version = ''
  let stamp: string | null = null
  /** The review the reader asked for, until it is on screen. */
  let picked: string | null = null
  /** The list on screen may not be the store's: a read of it is under way, or failed. */
  let due = true
  let turn = 0
  let last: Promise<void> = Promise.resolve()
  const files = new Map<string, Promise<Row[]>>()

  const set = (next: Partial<State>) => {
    state = { ...state, ...next }
    changed(state)
  }

  /** Reads the list, then the review to show: `pick`, else the one on screen, else the newest. A
   * review saved meanwhile does not take the place of the one on screen. A pick from the list on
   * screen reads only the review: the store's stamp tells when the list has changed. */
  function load(pick?: string): Promise<void> {
    if (pick) picked = pick
    const listed = !due && !!pick && state.list.some((r) => r.id === pick)
    if (!listed) due = true
    return (last = read(++turn, listed))
  }
  async function list(): Promise<Listing> {
    const get = async (recent: boolean) =>
      (await readDocument(ask, 'review.list', { root, recent })).value as Listing
    if (!quick || state.phase !== 'loading') return get(false)
    const got = await get(true)
    return !picked || got.reviews.some((r) => r.id === picked) ? got : get(false)
  }
  /** A read that a later one overtook ends when the last one does. */
  async function read(mine: number, listed: boolean): Promise<void> {
    try {
      const { reviews, requests, problems } = listed
        ? { reviews: state.list, requests: state.requests, problems: [] }
        : await list()
      if (mine !== turn) return last
      const has = (want: string | null | undefined) => reviews.find((r) => r.id === want)?.id
      const id = has(picked) ?? has(state.review?.id) ?? reviews[0]?.id
      if (!id) {
        picked = null
        due = false
        version = ''
        files.clear()
        const error = problems.join('\n') || null
        set({ phase: 'empty', list: [], requests, review: null, error })
        return
      }
      const got = await readDocument(ask, 'review.show', { id })
      if (mine !== turn) return last
      const review = got.value as Review
      if (beside && review.id === state.review?.id && review.diff !== state.review.diff) {
        await beside(review)
        if (mine !== turn) return last
      }
      picked = null
      due = false
      if (got.version === version && state.phase === 'ready' && !state.error) {
        const rows = (s: Pick<State, 'list' | 'requests'>) => JSON.stringify([s.list, s.requests])
        if (rows({ list: reviews, requests }) !== rows(state)) set({ list: reviews, requests })
        return
      }
      version = got.version
      if (review.diff !== state.review?.diff || review.id !== state.review.id) files.clear()
      set({ phase: 'ready', list: reviews, requests, review, error: null })
    } catch (e) {
      if (mine !== turn) return last
      // The review may be gone: the list tells.
      if (listed) {
        due = true
        return (last = read(++turn, false))
      }
      set({ phase: state.review ? 'ready' : 'error', error: messageOf(e) })
    }
  }

  async function fetchRows(review: Review, file: FileEntry): Promise<Row[]> {
    if (!file.rows) return []
    try {
      const input = { id: review.id, diff: review.diff, rows: file.rows }
      return (await readDocument(ask, 'review.rows', input)).value as Row[]
    } catch (e) {
      if (codeOf(e) !== 'conflict') throw e
      // An update replaced the diff: the review is read again, and its file with it.
      if (state.review === review) await load()
      if (state.review !== review) throw Object.assign(new Error(STALE), { code: STALE })
      throw new Error(`The stored code of ${file.path} is missing`, { cause: e })
    }
  }

  return {
    get state() {
      return state
    },
    load,

    /** Reads the reviews again when `now`, the store's stamp, changed since the last time. */
    async heard(now: string): Promise<void> {
      if (now === stamp) return
      const first = stamp === null
      stamp = now
      if (!first || state.phase === 'loading') await load()
    },
    /** The store could not be asked. */
    failed(e: unknown): void {
      if (state.phase === 'loading') set({ phase: 'error', error: messageOf(e) })
    },

    /** The rows of one file of the review on screen, read once. */
    rows(file: FileEntry): Promise<Row[]> {
      const review = state.review!
      let got = files.get(file.path)
      if (!got) {
        got = fetchRows(review, file)
        files.set(file.path, got)
        got.catch(() => files.get(file.path) === got && files.delete(file.path))
      }
      return got
    },
  }
}
export type Session = ReturnType<typeof createSession>
