// The review tab (a custom editor for files named "Flow Review").
import { noReviewsHtml } from './view'

// Orca expects an editor to ask for its document; the page shows nothing from it.
try {
  orca.document?.onDidChange(() => {})
} catch {}

document.getElementById('reviews')!.innerHTML = noReviewsHtml()
