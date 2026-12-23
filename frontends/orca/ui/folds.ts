// What is open in the sidebar's Overview and Tests tabs, for the review on screen: requirements open
// and fold on their own, and one test is open at a time. No DOM: frontends/orca/ui/sidebar.ts draws it.
import type { Feedback, Requirement, TestCase } from '../src/protocol'

type Tests = readonly Pick<TestCase, 'id'>[]
type Results = Feedback['tests']

const URGENT: readonly Requirement['status'][] = ['missing', 'partial']

/** The requirements as the Overview lists them: missing, then partial, then the rest. */
export const inOrder = (all: readonly Requirement[]): Requirement[] => [
  ...URGENT.flatMap((s) => all.filter((r) => r.status === s)),
  ...all.filter((r) => !URGENT.includes(r.status)),
]

/** The first test after `id` with no result, from the top again once the end is reached. */
export function nextTest(tests: Tests, results: Results, id: string): string | null {
  const at = tests.findIndex((t) => t.id === id) + 1
  const rest = [...tests.slice(at), ...tests.slice(0, at)]
  return rest.find((t) => t.id !== id && !results[t.id]?.result)?.id ?? null
}

export function createFolds() {
  let review: string | null = null
  /** The requirements the reader opened or folded; the others go by their status. */
  let picked = new Map<string, boolean>()
  /** The open test. Undefined until the results are known, which name the first one to open. */
  let test: string | null | undefined

  const isOpen = (r: Pick<Requirement, 'id' | 'status'>) =>
    picked.get(r.id) ?? URGENT.includes(r.status)
  return {
    /** Follows the review on screen: another one starts fresh. */
    show(id: string): void {
      if (id === review) return
      review = id
      picked = new Map()
      test = undefined
    },
    isOpen,
    /** Opens or folds a requirement; answers whether it is open now. */
    toggle(r: Pick<Requirement, 'id' | 'status'>): boolean {
      const on = !isOpen(r)
      picked.set(r.id, on)
      return on
    },
    /** The open test, among the tests of the review and the results of those it no longer has. */
    openTest(tests: Tests, results: Results): string | null {
      if (test === undefined) {
        if (tests.length) test = tests.find((t) => !results[t.id]?.result)?.id ?? null
      } else if (test !== null && !tests.some((t) => t.id === test) && !results[test]) test = null
      return test ?? null
    },
    /** Opens a test, which folds the one that was open, or folds it. */
    toggleTest(id: string): void {
      test = test === id ? null : id
    },
    /** A test passed: opens the next one with no result, and answers which. With none left the open
     * test stays. */
    passed(tests: Tests, results: Results, id: string): string | null {
      const next = nextTest(tests, results, id)
      if (next !== null) test = next
      return next
    },
  }
}
