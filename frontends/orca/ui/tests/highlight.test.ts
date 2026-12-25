// The code's colors (frontends/orca/ui/highlight.ts).
import { assert, test } from 'orca/testing'
import { highlight, languageOf } from '../highlight'

const text = (html: string) => html.replace(/<[^>]+>/g, '')

test('words, strings, numbers and comments take their classes', () => {
  assert.equal(
    highlight('def pay(order, n=1):  # once', 'py'),
    '<span class="tk-k">def</span> <span class="tk-f">pay</span>(order, n=<span class="tk-n">1</span>):  <span class="tk-c"># once</span>',
  )
  assert.equal(
    highlight('return Card("x")', 'ts'),
    '<span class="tk-k">return</span> <span class="tk-f">Card</span>(<span class="tk-s">&quot;x&quot;</span>)',
  )
})

test('a comment mark counts only in the languages that use it', () => {
  assert.ok(!highlight('a // b', 'py').includes('tk-c'))
  assert.ok(!highlight('this.#x = 1', 'ts').includes('tk-c'))
  assert.ok(highlight('a // b', 'ts').includes('tk-c'))
})

test('JSON keys and values differ, and an apostrophe stays whole', () => {
  assert.equal(
    highlight(`{"a": "it's", "n": -2.5}`, 'json'),
    '{<span class="tk-v">&quot;a&quot;</span>: <span class="tk-s">&quot;it&#39;s&quot;</span>, <span class="tk-v">&quot;n&quot;</span>: <span class="tk-n">-2.5</span>}',
  )
})

test('code is escaped in every language', () => {
  for (const language of ['ts', 'py', 'json', 'md', 'html', 'unknown']) {
    const html = highlight(`<img src="x" onerror='a()'> & <!-- <b> --> \`<i>\``, language)
    assert.ok(!/<(?!\/?span\b)/.test(html), `${language}: ${html}`)
  }
})

test('characters that hide or reorder text are shown by name', () => {
  assert.equal(text(highlight('a\u202eb\r', 'ts')), 'aU+202EbCR')
  assert.equal(text(highlight('a\tb', 'ts')), 'a\tb')
})

test('the language is the extension, or the name of a file with none', () => {
  assert.equal(languageOf('a/b.test.TS'), 'ts')
  assert.equal(languageOf('docker/Dockerfile'), 'dockerfile')
})
