// The shared markup (frontends/orca/ui/view.ts).
import { assert, test } from 'orca/testing'
import { testHtml } from '../sheets'
import { blocksHtml, errorHtml, esc, skeletonHtml } from '../view'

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

/** The code of each block, with its name for a screen reader, and the paragraphs around them. */
const partsOf = (html: string | null) =>
  [...html!.matchAll(/<p>(.*?)<\/p>|<pre><code>([\s\S]*?)<\/code>.*?aria-label="([^"]*)"/g)].map(
    ([, p, code, name]) => p ?? [code, name],
  )

test('fenced code is a block to copy, between the text around it', () => {
  assert.equal(blocksHtml('Run `a` and read ```'), null)
  assert.deepEqual(partsOf(blocksHtml('Run `it`:\n```bash\nphp <a> --id 42\n```\nThen look.')), [
    'Run <code>it</code>:',
    ['php &lt;a&gt; --id 42', 'Copy: php &lt;a&gt; --id 42'],
    'Then look.',
  ])
  // No language, several lines, the indentation of its fence, one on a line, and a longer fence.
  const lines = '  ```\n  one\n    two\n\n  three\n  ```'
  assert.deepEqual(partsOf(blocksHtml(lines)), [['one\n  two\n\nthree', 'Copy: one']])
  assert.deepEqual(partsOf(blocksHtml('Run ```ls -l``` now')), [
    'Run',
    ['ls -l', 'Copy: ls -l'],
    'now',
  ])
  const longer = '````md\n```\nin\n```\n````'
  assert.deepEqual(partsOf(blocksHtml(longer)), [['```\nin\n```', 'Copy: ```']])
  // One that is not closed, or empty, is text.
  assert.equal(blocksHtml('```bash\nls'), null)
  assert.equal(blocksHtml('```\n```'), null)
})

test('a test shows blocks in each of its texts, and text without any as a paragraph', () => {
  const block = 'Do\n```\nls\n```'
  const at = { id: 't', title: 'T', covers: [], steps: ['Plain', block], setup: block }
  const html = testHtml({ ...at, expect: 'It `works`', example: block }, 1, [], [])
  assert.equal(html.match(/data-act="copy"/g)!.length, 3)
  assert.ok(html.includes('<li>Plain</li><li><p>Do</p><div class="cmd">'))
  assert.ok(html.includes('<p>It <code>works</code></p>'))
  assert.ok(html.includes('<div class="test-text example">'))
})

test('the skeleton is named for a screen reader', () => {
  assert.ok(skeletonHtml('Loading <x>').includes('aria-label="Loading &lt;x&gt;"'))
})
