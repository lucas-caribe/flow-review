// The manifest's images and the frames stay in step, and every frame draws with demo data only.
import { test } from '../../../../../tests/testenv'
import { existsSync, readFileSync } from 'node:fs'
import { assert } from 'orca/testing'
import { FRAMES } from '../frames'

const read = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8')
const manifest = JSON.parse(read('orca-plugin.json'))
const images: { path: string; alt: string }[] = [manifest.cover, ...manifest.screenshots]

test('every image of the manifest has a frame, and every frame an image', () => {
  assert.deepEqual(
    images.map((i) => i.path).sort(),
    Object.keys(FRAMES)
      .map((name) => `images/${name}.webp`)
      .sort(),
  )
})

test('the manifest names an icon that is there', () => {
  assert.equal(manifest.icon, 'images/icon.png')
  assert.ok(existsSync(new URL('../../../../../images/icon.png', import.meta.url)))
})

test('the README shows every image, with the words of the manifest', () => {
  const readme = read('README.md')
  for (const { path, alt } of images) assert.ok(readme.includes(`![${alt}](${path})`), path)
})

test('every frame shows a page, and no path of this machine', () => {
  for (const [name, make] of Object.entries(FRAMES)) {
    const frame = make('file:///ui')
    assert.equal(frame.name, name)
    assert.ok(frame.pages.length > 0, `${name} shows no page`)
    for (const { html } of [frame, ...frame.pages]) {
      const own = html.replace(/file:\/\/\/[^"')]*/g, '')
      assert.ok(!/\/home\/(?!you\/)|\/tmp\/|\/Users\//.test(own), `${name} holds a local path`)
    }
  }
})
