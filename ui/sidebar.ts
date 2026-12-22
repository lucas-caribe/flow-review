// The right-sidebar panel: a button that asks the worker to open the review tab.
import type { OpenTabResult } from '../src/protocol'
import { errorHtml, ICON } from './view'

for (const slot of document.querySelectorAll<HTMLElement>('[data-icon]'))
  slot.innerHTML = ICON[slot.dataset.icon as keyof typeof ICON]

const button = document.getElementById('open-tab') as HTMLButtonElement
const errors = document.getElementById('error-slot') as HTMLElement

const message = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

button.addEventListener('click', async () => {
  errors.innerHTML = ''
  button.disabled = true
  try {
    await (orca.plugin.request('review.openTab') as Promise<OpenTabResult>)
  } catch (e) {
    errors.innerHTML = errorHtml(message(e), 'dismiss')
  }
  button.disabled = false
})

errors.addEventListener('click', (e) => {
  if ((e.target as Element).closest('[data-action="dismiss"]')) errors.innerHTML = ''
})
