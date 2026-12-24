// Builds the frames of the store images and shoots each one with Playwright core, at twice its size.
// Usage: node --experimental-strip-types --no-warnings --import ./frontends/orca/scripts/preview/register.mjs shoot.mjs <out-dir> <chromium> [name-filter]
/* global document -- used in code that runs inside the page */
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { FRAMES, HEIGHT, WIDTH } from './frames.ts'

const [out, executablePath, filter = ''] = process.argv.slice(2)
const css = pathToFileURL(fileURLToPath(new URL('../../ui/app.css', import.meta.url))).href
const names = Object.keys(FRAMES).filter((n) => n.includes(filter))
if (!names.length) throw new Error(`no store image has "${filter}" in its name`)
// Unhinted glyphs keep the letter spacing even at the pages' scales.
const browser = await chromium.launch({ executablePath, args: ['--font-render-hinting=none'] })
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 2,
  })
  for (const name of names) {
    const frame = FRAMES[name](css)
    for (const p of frame.pages) writeFileSync(join(out, p.file), p.html)
    writeFileSync(join(out, `${name}.html`), frame.html)
    await page.goto(pathToFileURL(resolve(out, `${name}.html`)).href, { waitUntil: 'load' })
    for (const f of page.frames()) await f.evaluate(() => document.fonts.ready.then(() => {}))
    await page.screenshot({ path: join(out, `${name}.png`) })
  }
} finally {
  await browser.close()
}
