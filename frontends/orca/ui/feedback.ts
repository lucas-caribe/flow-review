// What the reviewer adds to a review, as a page holds it: the stored feedback, read on a path of its
// own so that a change of it leaves the review, its rows and the place in them alone; the changes on
// their way to the store; and the texts being typed, which stay until they are saved or dropped. No
// DOM, so the tests drive it against the real worker.
import type {
  AnswerInput,
  Change,
  Comment,
  Feedback,
  FeedbackPost,
  PlaceInput,
  PlaceResult,
  Review,
  Row,
  StepRange,
  TestEntry,
  TestResult,
} from '../src/protocol'
import { withMark } from './ranges'
import { messageOf, readDocument, type Ask } from './session'

/** A field saves this long after typing stops. */
export const SAVE_MS = 600

/** A comment being written: the rows it is on, in the diff they were selected in. */
export type NewDraft = {
  id: string
  diff: string
  file: string
  /** The first and last row in the diff's rows of the file. */
  first: number
  last: number
  code: Row[]
  flow?: string
  step?: string
  text: string
  saving: boolean
  error: string | null
}
/** A saved comment being edited, with the comment as it was, to show it should it go. */
export type EditDraft = { comment: Comment; text: string; saving: boolean; error: string | null }

/** A text field that saves on its own: the overall note, or what happened in a test. */
export type FieldName = { kind: 'overall' } | { kind: 'note'; test: string }
export type FieldStatus = '' | 'unsaved' | 'saving' | 'saved' | 'failed'
export type Field = { value: string; status: FieldStatus; error: string | null }

type Saver = {
  text: string
  /** Typed since the last save began. */
  dirty: boolean
  running: Promise<void> | null
  /** A save is under way. Set before `running`, for the pages that read the field meanwhile. */
  saving: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  error: string | null
  change: (text: string) => Change
}

type Apply = (data: Feedback) => Feedback

const blankless = (text: string) => (text.trim() ? text : '')

/** A comment's id, made here so that a request sent twice adds one comment. */
export const newId = (): string =>
  `c-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`

/** The `updated` of an entry whose change is on its way: no send holds that version. */
const JUST_NOW = 'just now'

/** How a change that reached the store shows before the feedback is read again. */
function applied(change: Change): Apply {
  return (data) => {
    switch (change.do) {
      case 'overall':
        return { ...data, overall: blankless(change.text), overallUpdated: JUST_NOW }
      case 'comment-edit':
        return {
          ...data,
          comments: data.comments.map((c) =>
            c.id === change.id ? { ...c, text: change.text, updated: JUST_NOW } : c,
          ),
        }
      case 'comment-remove':
        return { ...data, comments: data.comments.filter((c) => c.id !== change.id) }
      case 'test': {
        const have = data.tests[change.test]
        const entry: TestEntry = {
          ...(have ?? { result: null, note: '', diff: change.diff ?? '' }),
          updated: JUST_NOW,
        }
        if (change.result !== undefined) {
          entry.result = change.result
          entry.diff = change.diff ?? entry.diff
        }
        if (change.note !== undefined) entry.note = blankless(change.note)
        const tests = { ...data.tests, [change.test]: entry }
        if (entry.result === null && !entry.note) delete tests[change.test]
        return { ...data, tests }
      }
      case 'test-remove': {
        const tests = { ...data.tests }
        delete tests[change.test]
        return { ...data, tests }
      }
      case 'mark':
      case 'unmark':
      case 'range-mark':
      case 'range-unmark':
        return withMark(data, change)
      default:
        return data
    }
  }
}

/** How long comments placed in a diff that is not on screen wait for it. */
const AHEAD_MS = 5000

/** `changed` runs after anything a page draws from this changed. */
export function createFeedback(ask: Ask, root: string, changed: () => void) {
  let review: string | null = null
  let stored: Feedback | null = null
  let error: string | null = null
  /** Why the last change without a field of its own was refused. */
  let failure: string | null = null
  let stamp: string | null = null
  /** Changes that reached the store: a read that began before one is thrown away. */
  let written = 0
  let reading: Promise<void> | null = null
  let again: Promise<void> | null = null
  /** The changes on their way, shown as made. */
  const pending: { review: string; apply: Apply }[] = []
  /** The last change of each entry: the next one of it goes after. */
  const queue = new Map<string, Promise<unknown>>()
  const savers = new Map<string, Saver>()
  const adds = new Map<string, NewDraft>()
  /** What was read for a diff of the review that is not on screen yet. */
  let coming: { review: string; diff: string; stored: Feedback; written: number } | null = null
  /** Where the lines of a draft are in another diff: null while they have no place there. */
  const places = new WeakMap<NewDraft, { of: string; diff: string; place: PlaceResult['place'] }>()
  const edits = new Map<string, Map<string, EditDraft>>()
  /** The diff on screen. */
  let shown: string | null = null
  /** The version of the feedback that waits for its diff. */
  let ahead: string | null = null

  /** A refresh stores the feedback before the review that names its diff: whether `next` has moved a
   * comment of the diff on screen to another one. */
  const isAhead = (next: Feedback): boolean => {
    const now = new Map(next.comments.map((c) => [c.id, c.diff]))
    return !!stored?.comments.some(
      (c) => c.diff === shown && now.has(c.id) && now.get(c.id) !== shown,
    )
  }

  async function read(): Promise<void> {
    const id = review
    const before = written
    if (!id) return
    try {
      const got = await readDocument(ask, 'review.feedback', { id })
      if (id !== review || before !== written) return
      const next = got.value as Feedback
      if (ahead !== got.version && isAhead(next)) {
        // Shown without its diff when that never comes: the refresh was cut short.
        ahead = got.version
        setTimeout(() => id === review && void reload(), AHEAD_MS)
        return
      }
      stored = next
      error = null
    } catch (e) {
      if (id !== review) return
      error = messageOf(e)
    }
    changed()
  }

  const selected = (d: NewDraft) => `${d.diff} ${d.file} ${d.first} ${d.last}`
  /** Asks where the draft's lines are in the diff of `next`. */
  async function findDraft({ id, diff }: Pick<Review, 'id' | 'diff'>): Promise<void> {
    const draft = adds.get(id)
    if (!draft || draft.saving || draft.diff === diff) return
    const of = selected(draft)
    const { file, first, last } = draft
    const input: PlaceInput = { id, diff: draft.diff, file, rows: [first, last] }
    // The diff can be gone from the store: the lines have no place then.
    const { place } = (await ask('review.place', input).catch(() => ({
      place: null,
    }))) as PlaceResult
    places.set(draft, { of, diff, place: place?.diff === diff ? place : null })
  }
  /** Moves the draft to the place found for it in `diff`; false when none was looked for. */
  function moveDraft({ id, diff }: Pick<Review, 'id' | 'diff'>): boolean {
    const draft = adds.get(id)
    if (!draft || draft.saving || draft.diff === diff) return true
    const found = places.get(draft)
    if (found?.diff !== diff || found.of !== selected(draft)) return false
    const { place } = found
    if (place) {
      const [first, last] = place.rows
      Object.assign(draft, { diff, file: place.file, first, last, code: place.code })
    }
    return true
  }

  /** Reads the feedback again. Reads go one after another, so an older one never replaces a newer;
   * the promise ends with a read that began after the call. */
  function reload(): Promise<void> {
    if (!reading) return (reading = read().finally(() => (reading = null)))
    return (again ??= reading.then(() => {
      again = null
      return reload()
    }))
  }

  /** Sends one change of review `id`, after the earlier ones of the same entry. */
  function send(id: string, key: string, change: Change): Promise<void> {
    const at = `${id} ${key}`
    const run = async () => {
      const input: AnswerInput = { root, id, change }
      try {
        await ask('review.answer', input)
      } catch (e) {
        if (id === review) void reload()
        throw e
      }
      written++
      if (id === review && stored) stored = applied(change)(stored)
      if (id === review) await reload()
    }
    const next = (queue.get(at) ?? Promise.resolve()).then(run, run)
    queue.set(
      at,
      next.catch(() => {}),
    )
    return next
  }

  /** A change that shows as made while it is on its way, and is taken back when it is refused. */
  async function toggle(key: string, change: Change): Promise<boolean> {
    const id = review
    if (!id) return false
    const entry = { review: id, apply: applied(change) }
    pending.push(entry)
    failure = null
    changed()
    try {
      await send(id, key, change)
      return true
    } catch (e) {
      failure = messageOf(e)
      return false
    } finally {
      pending.splice(pending.indexOf(entry), 1)
      changed()
    }
  }

  const data = (): Feedback | null =>
    stored &&
    pending.filter((p) => p.review === review).reduce((at, p) => p.apply(at), stored as Feedback)

  const keyOf = (name: FieldName) => (name.kind === 'note' ? `note ${name.test}` : 'overall')
  const storedText = (name: FieldName) =>
    (name.kind === 'note' ? data()?.tests[name.test]?.note : data()?.overall) ?? ''

  async function save(id: string, key: string, s: Saver): Promise<void> {
    clearTimeout(s.timer)
    if (s.running) return s.running
    if (!s.dirty) return
    s.saving = true
    s.running = (async () => {
      // Text typed while a save is under way goes after it: the last one wins.
      while (s.dirty) {
        s.dirty = false
        s.error = null
        changed()
        try {
          await send(id, key, s.change(s.text))
        } catch (e) {
          s.dirty = true
          s.error = messageOf(e)
          break
        }
      }
      s.running = null
      s.saving = false
      changed()
    })()
    return s.running
  }

  const editsOf = (id: string) => {
    let got = edits.get(id)
    if (!got) edits.set(id, (got = new Map()))
    return got
  }

  return {
    get data() {
      return data()
    },
    get review() {
      return review
    },
    get error() {
      return error
    },
    get failure() {
      return failure
    },
    dismiss(): void {
      failure = null
      changed()
    },
    reload,

    /** Follows the review on screen. */
    show(id: string | null): void {
      if (id === review) return
      review = id
      stored = null
      error = null
      failure = null
      changed()
      void reload()
    },
    /** Reads what goes with a new diff of the review on screen: its comments as they are placed there,
     * and where the lines of the draft are. */
    async prepare(next: Review): Promise<void> {
      const before = written
      const [got] = await Promise.all([
        readDocument(ask, 'review.feedback', { id: next.id }).catch(() => null),
        findDraft(next),
      ])
      coming = got && {
        review: next.id,
        diff: next.diff,
        stored: got.value as Feedback,
        written: before,
      }
    },
    /** The review came on screen: what was read for its diff counts from now on. */
    arrive(now: Review): void {
      shown = now.diff
      if (coming?.review === now.id && coming.diff === now.diff && coming.written === written) {
        stored = coming.stored
        error = null
        // A read that began before is of the diff that was on screen.
        written++
      } else if (stored) void reload() // Its steps can have other ranges.
      coming = null
      if (!moveDraft(now))
        void findDraft(now).then(() => {
          if (review === now.id && moveDraft(now)) changed()
        })
    },
    /** Reads again when `now`, the store's stamp of the feedback, changed since the last time. */
    async heard(now: string): Promise<void> {
      const first = stamp === null
      if (now === stamp) return
      stamp = now
      if (!first || error) await reload()
    },
    posted(post: FeedbackPost): void {
      if (post.root === root && post.id === review) void reload()
    },

    /** Review `id` was deleted: what was being typed for it has nowhere to go. */
    forget(id: string): void {
      for (const [at, s] of savers) {
        if (!at.startsWith(`${id} `)) continue
        clearTimeout(s.timer)
        s.dirty = false
        savers.delete(at)
      }
      adds.delete(id)
      edits.delete(id)
    },

    /* The marks, the test results and removals. */

    // A mark can change others with it, so all of them go in the order they were made.
    mark: (flow: string, step: string, diff: string, on: boolean) =>
      toggle('marks', on ? { do: 'mark', flow, step, diff } : { do: 'unmark', flow, step }),
    markRanges: (diff: string, ranges: readonly StepRange[], on: boolean) =>
      toggle('marks', {
        do: on ? 'range-mark' : 'range-unmark',
        diff,
        ranges: ranges.map((r) => ({ file: r.file, rows: r.core })),
      }),
    result: (test: string, diff: string, result: TestResult) =>
      toggle(`result ${test}`, { do: 'test', test, diff, result }),
    removeTest: (test: string) => toggle(`result ${test}`, { do: 'test-remove', test }),
    removeComment: (id: string) => toggle(`comment ${id}`, { do: 'comment-remove', id }),

    /* The fields that save on their own. */

    field(name: FieldName): Field {
      const s = savers.get(`${review} ${keyOf(name)}`)
      const kept = storedText(name)
      if (!s) return { value: kept, status: kept ? 'saved' : '', error: null }
      // Blank text is not stored: what was typed stays in the field.
      const busy = s.dirty || s.saving || (!kept && !s.text.trim())
      const status = s.error ? 'failed' : s.saving ? 'saving' : s.dirty ? 'unsaved' : 'saved'
      return {
        value: busy ? s.text : kept,
        status: status === 'saved' && !kept ? '' : status,
        error: s.error,
      }
    },
    type(name: FieldName, text: string, diff: string): void {
      const id = review
      if (!id) return
      const key = keyOf(name)
      let s = savers.get(`${id} ${key}`)
      if (!s) {
        const change = (value: string): Change =>
          name.kind === 'note'
            ? { do: 'test', test: name.test, diff, note: value }
            : { do: 'overall', text: value }
        s = {
          text,
          dirty: false,
          running: null,
          saving: false,
          timer: undefined,
          error: null,
          change,
        }
        savers.set(`${id} ${key}`, s)
      }
      const saver = s
      saver.text = text
      saver.dirty = true
      saver.error = null
      clearTimeout(saver.timer)
      saver.timer = setTimeout(() => void save(id, key, saver), SAVE_MS)
      changed()
    },
    /** Saves a field now, or every field. */
    flush(name?: FieldName): Promise<unknown> {
      const only = name && `${review} ${keyOf(name)}`
      return Promise.all(
        [...savers]
          .filter(([at]) => !only || at === only)
          .map(([at, s]) => {
            const cut = at.indexOf(' ')
            return save(at.slice(0, cut), at.slice(cut + 1), s)
          }),
      )
    },

    /* The comment being written. */

    get draft(): NewDraft | null {
      return (review && adds.get(review)) || null
    },
    /** Starts a comment on rows, or moves the one being written to them, with its text. */
    select(on: Omit<NewDraft, 'id' | 'text' | 'saving' | 'error'>): void {
      if (!review) return
      const have = adds.get(review)
      if (have?.saving) return
      adds.set(review, { ...on, id: newId(), text: have?.text ?? '', saving: false, error: null })
      changed()
    },
    write(text: string): void {
      const draft = review && adds.get(review)
      if (draft) draft.text = text
      changed()
    },
    cancel(): void {
      if (review) adds.delete(review)
      changed()
    },
    async add(): Promise<boolean> {
      const id = review
      const draft = id ? adds.get(id) : null
      if (!id || !draft || draft.saving || !draft.text.trim()) return false
      draft.saving = true
      draft.error = null
      changed()
      try {
        const { diff, file, first, last, flow, step, text } = draft
        await send(id, `comment ${draft.id}`, {
          do: 'comment-add',
          id: draft.id,
          diff,
          file,
          rows: [first, last],
          ...(flow && step ? { flow, step } : {}),
          text,
        })
        if (adds.get(id) === draft) adds.delete(id)
        return true
      } catch (e) {
        draft.error = messageOf(e)
        return false
      } finally {
        draft.saving = false
        changed()
      }
    },

    /* The comments being edited. */

    get edits(): ReadonlyMap<string, EditDraft> {
      return (review && edits.get(review)) || new Map()
    },
    edit(comment: Comment): void {
      if (!review || editsOf(review).has(comment.id)) return
      editsOf(review).set(comment.id, { comment, text: comment.text, saving: false, error: null })
      changed()
    },
    rewrite(comment: string, text: string): void {
      const draft = review && edits.get(review)?.get(comment)
      if (draft) draft.text = text
      changed()
    },
    drop(comment: string): void {
      if (review) edits.get(review)?.delete(comment)
      changed()
    },
    async keep(comment: string): Promise<boolean> {
      const id = review
      const draft = id ? edits.get(id)?.get(comment) : null
      if (!id || !draft || draft.saving || !draft.text.trim()) return false
      draft.saving = true
      draft.error = null
      changed()
      try {
        await send(id, `comment ${comment}`, {
          do: 'comment-edit',
          id: comment,
          text: draft.text.replace(/^[\r\n]+/, '').trimEnd(),
        })
        edits.get(id)!.delete(comment)
        return true
      } catch (e) {
        draft.error = messageOf(e)
        return false
      } finally {
        draft.saving = false
        changed()
      }
    },
  }
}
export type FeedbackStore = ReturnType<typeof createFeedback>

/** The feedback of each workspace a page has been on, kept so that a text whose save failed is
 * still there when the reader comes back. `changed` names the workspace it happened in. */
export function feedbackByRoot(ask: Ask, changed: (root: string) => void) {
  const stores = new Map<string, FeedbackStore>()
  let on: FeedbackStore | null = null
  return {
    /** Saves what was typed in the workspace left behind, and answers that of `root`. */
    go(root: string | null): FeedbackStore | null {
      void on?.flush()
      if (!root) return (on = null)
      let next = stores.get(root)
      if (!next) {
        next = createFeedback(ask, root, () => changed(root))
        stores.set(root, next)
      }
      return (on = next)
    },
  }
}
