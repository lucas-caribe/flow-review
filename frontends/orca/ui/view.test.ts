// The shared markup (frontends/orca/ui/view.ts).
import { assert, test } from 'orca/testing'
import { errorHtml, esc, skeletonHtml } from './view'

test('text is escaped, and nothing is drawn for null or undefined', () => {
  assert.equal(esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  assert.equal(esc(null), '')
  assert.equal(esc(undefined), '')
})

test('an error is an alert with its message escaped and the action asked for', () => {
  const retry = errorHtml('<b>', 'retry')
  assert.ok(retry.includes('role="alert"') && retry.includes('&lt;b&gt;'))
  assert.ok(retry.includes('data-action="retry"'))
  assert.ok(errorHtml('x', 'dismiss').includes('data-action="dismiss"'))
})

test('the skeleton is named for a screen reader', () => {
  assert.ok(skeletonHtml('Loading <x>').includes('aria-label="Loading &lt;x&gt;"'))
})
