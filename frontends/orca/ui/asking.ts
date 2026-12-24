// The dialog that asks an agent for a new review or an update, on both pages: `#new` of the page's shell,
// drawn from frontends/orca/ui/newreview.ts.
import { reconcile, setHtml, setValue } from './cards'
import type { createMenus } from './menu'
import { backdropCloses } from './modal'
import {
  canRequest,
  createRequester,
  END_NAME,
  ENDS,
  rangeCountHtml,
  requestParts,
  wrongEnd,
  type Asking,
  type End,
  type Updated,
} from './newreview'
import { $, ask, attr, keepTab } from './page'
import { footHtml, needsReading, pickerMenu, receiptFootHtml, receiptHtml } from './target'

/** A receipt with no more to say than that it went closes by itself after this long. */
export const RECEIPT_MS = 4000

/** Puts the ends of a range in their fields, and what the range holds under them. */
function patchRange(el: HTMLElement, s: Asking): void {
  const said = el.querySelector('#ref-count')
  if (!said) return
  const wrong = wrongEnd(s)
  for (const end of ENDS) {
    const field = el.querySelector<HTMLInputElement>(`[data-ref="${end}"]`)!
    setValue(field, s[end])
    field.readOnly = s.busy
    field.setAttribute('aria-invalid', String(wrong === end))
    el.querySelector<HTMLButtonElement>(`[data-menu="${end}"]`)!.disabled =
      s.busy || !s.branches?.branches.length
  }
  said.classList.toggle('is-wrong', !!s.wrong)
  setHtml(said, rangeCountHtml(s))
}

export function createAskDialog(
  menus: ReturnType<typeof createMenus>,
  /** The name of the key that sends with Enter. */
  mod: string,
  page: {
    /** The workspace on screen. */
    root(): string | null
    /** The dialog opened or closed. */
    covered(): void
    /** A request went, or may have, or the dialog closed: what the store holds is read again. */
    poll(): void
    /** Gives the focus back to where the dialog was opened from. */
    leave(): void
  },
) {
  const requester = createRequester(ask, page.root, draw)
  const control = (selector: string) => $('new').querySelector<HTMLElement>(selector)

  function draw(): void {
    const s = requester.state
    if (!s) return
    $('new-title').textContent = s.update ? 'Update review' : 'New review'
    if (s.sent) {
      reconcile($('new-body'), [{ key: 'receipt', html: receiptHtml(s.sent) }])
      setHtml($('new-foot'), receiptFootHtml())
      return
    }
    reconcile(
      $('new-body'),
      requestParts(s).map(({ key, html }) => ({
        key,
        html,
        patch:
          key === 'extra'
            ? (el) => {
                const field = el.querySelector('textarea')!
                setValue(field, s.extra)
                field.readOnly = s.busy
              }
            : key === 'what'
              ? (el) => patchRange(el, s)
              : undefined,
      })),
    )
    setHtml($('new-foot'), footHtml(mod, canRequest(s), s.busy))
    menus.sync()
  }

  /** Opens the dialog for a new review, or for an update of `update`. */
  async function open(update?: Updated): Promise<void> {
    if (requester.state || !page.root()) return
    const loaded = requester.open(update)
    $('new').hidden = false
    page.covered()
    $('new-body').scrollTop = 0
    draw()
    $('new-box').focus({ preventScroll: true })
    await loaded
    if (document.activeElement === $('new-box'))
      control(update ? '[data-act="target"]' : '[data-act="against-uncommitted"]')?.focus()
  }
  function close(): void {
    if (!requester.close()) return
    $('new').hidden = true
    page.covered()
    reconcile($('new-body'), [])
    page.leave()
    page.poll()
  }
  async function send(): Promise<void> {
    const s = requester.state
    if (!s || !canRequest(s)) return
    // The buttons are off while it sends, and one that is off cannot hold the focus.
    $('new-box').focus({ preventScroll: true })
    const went = await requester.send()
    if (requester.state !== s) return
    if (document.activeElement === $('new-box') || document.activeElement === document.body)
      control(went ? '[data-act="cancel"]' : '[data-act="target"]')?.focus()
    page.poll()
    if (!went || !s.sent || needsReading(s.sent)) return
    const later = () => {
      if (requester.state !== s) return
      if ($('new-box').matches(':hover')) setTimeout(later, RECEIPT_MS)
      else close()
    }
    setTimeout(later, RECEIPT_MS)
  }

  $('new').addEventListener('click', (e) => {
    const on = attr(e, 'act')
    const action = attr(e, 'action')
    if (on === 'cancel' || backdropCloses(e.target === $('new-backdrop'), false)) close()
    else if (on === 'send') void send()
    else if (on === 'against-uncommitted') void requester.against('uncommitted')
    else if (on === 'against-branch') void requester.against('branch')
    else if (on === 'against-commits') void requester.against('commits')
    else if (action === 'dismiss') requester.dismiss()
    else if (action === 'retry') void requester.retry()
  })
  $('new').addEventListener('input', (e) => {
    const field = e.target as HTMLTextAreaElement | HTMLInputElement
    const end = field.dataset.ref
    if (field.id === 'extra') requester.type(field.value)
    else if (end) void requester.end(end as End, field.value, true)
  })
  // Before the page's own keys: under the dialog none of them act.
  document.addEventListener('keydown', (e) => {
    if (!requester.state || e.defaultPrevented) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !requester.state.sent) {
      e.preventDefault()
      void send()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab')
      keepTab(e, $('new-box'), 'button:not(:disabled), input, textarea, [tabindex="0"]')
  })
  menus.define('request-target', () => {
    const s = requester.state
    if (!s?.picker || s.loading || s.busy) return null
    return pickerMenu(s.picker, {
      pick: (key) => requester.pick(key),
      surface: (to) => requester.surface(to),
    })
  })
  menus.define('repo', () => {
    const s = requester.state
    if (!s?.draft || s.busy) return null
    return {
      label: 'Repository',
      current: s.repo,
      pick: (path) => void requester.repository(path),
      groups: [
        {
          items: s.draft.repos.map((r) => ({ value: r.path, label: r.name, detail: r.path })),
        },
      ],
    }
  })
  const branchMenu = (label: string, of: (s: Asking) => string, pick: (name: string) => void) => {
    const s = requester.state
    if (!s?.branches?.branches.length || s.busy) return null
    return {
      label,
      current: of(s),
      pick,
      groups: [
        {
          items: s.branches.branches.map((name) => ({
            value: name,
            label: name,
            ...(name === s.branches!.default ? { detail: 'Default branch' } : {}),
          })),
        },
      ],
    }
  }
  menus.define('branch', () =>
    branchMenu(
      'Compare the current branch with',
      (s) => s.branch,
      (name) => void requester.branch(name),
    ),
  )
  for (const end of ENDS)
    menus.define(end, () =>
      branchMenu(
        END_NAME[end],
        (s) => s[end],
        (name) => void requester.end(end, name),
      ),
    )

  return {
    get state() {
      return requester.state
    },
    open,
    close,
  }
}
