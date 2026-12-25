// Every preview state renders without a browser and shows the element it exists for. When
// frontends/orca/ui/view.ts or a page shell changes shape, this fails until frontends/orca/scripts/preview/pages.ts follows.
import { assert, test } from 'orca/testing'
import { renderPages } from '../pages'

const pages = renderPages('file:///app.css')

test('each state has a dark and a light page, with distinct names', () => {
  assert.equal(new Set(pages.map((p) => p.name)).size, pages.length)
  for (const p of pages.filter((x) => !x.name.endsWith('-light'))) {
    const light = pages.find((x) => x.name === `${p.name}-light`)!
    assert.ok(light.html.includes('<html lang="en" class="light">'), p.name)
    assert.equal(light.html.replace('class="light"', 'class="dark"'), p.html, p.name)
  }
})

for (const p of pages) {
  test(`preview page ${p.name} renders and shows ${p.key}`, () => {
    assert.ok(p.html.includes(p.key), `${p.name} lacks ${p.key}`)
    assert.ok(!p.html.includes('type="module"'), 'no module script')
    assert.ok(!p.html.includes('data-icon='), 'every icon placeholder is filled')
  })
}
