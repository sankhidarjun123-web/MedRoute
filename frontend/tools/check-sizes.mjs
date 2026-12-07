/**
 * Screenshots of the live map at the screen sizes that matter, for checking the layout
 * by eye. Writes to the folder given as the second argument.
 *
 *   node tools/check-sizes.mjs http://localhost:5173 ./tmp-shots
 */
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { chromium } from '@playwright/test'

const base = process.argv[2] ?? 'http://localhost:8700'
const out = resolve(process.argv[3] ?? 'tmp-shots')
const channel = process.env.PW_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined)

const SIZES = [
  ['laptop-1280x720', 1280, 720],
  ['laptop-1366x768', 1366, 768],
  ['tablet-1024x768', 1024, 768],
  ['phone-390x844', 390, 844],
]

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.addInitScript(() => window.localStorage.setItem('medroute.welcomed', 'yes'))
  await page.request.post(`${base}/api/sim/reset`)
  await page.goto(base)
  await page.getByRole('button', { name: 'Run guided demo' }).click()
  await page.getByRole('article').waitFor()
  await page.waitForTimeout(2000)
  for (const [name, width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(out, `${name}.png`) })
    process.stdout.write(`saved ${name}.png\n`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: join(out, 'phone-full.png'), fullPage: true })
} finally {
  await browser.close()
}
