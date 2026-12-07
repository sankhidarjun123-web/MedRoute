/**
 * Takes the screenshots in docs/screenshots by driving the running app.
 *
 *   node tools/screenshots.mjs                       (app on http://localhost:8700)
 *   node tools/screenshots.mjs http://localhost:5173 (the development server)
 *   node tools/screenshots.mjs http://localhost:5173 1366x768
 *
 * It restarts the simulation first, so only run it against a copy you are not
 * in the middle of demonstrating.
 */
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from '@playwright/test'

const base = process.argv[2] ?? 'http://localhost:8700'
const [width, height] = (process.argv[3] ?? '1440x900').split('x').map(Number)
const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'screenshots')
const channel = process.env.PW_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined)

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel })
const page = await browser.newPage({ viewport: { width, height } })

const shot = async (name) => {
  await page.waitForTimeout(700) // let transitions settle
  await page.screenshot({ path: join(out, `${name}.png`) })
  process.stdout.write(`saved ${name}.png\n`)
}
const openScreen = async (label) => {
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: label, exact: true }).click()
}

try {
  await page.request.post(`${base}/api/sim/reset`)
  await page.goto(base)
  await page.getByRole('dialog').waitFor()
  await shot('01-welcome')

  await page.getByRole('button', { name: 'Explore on my own' }).click()
  await page.waitForTimeout(4000) // the map draws
  await shot('02-ready')

  await page.getByRole('button', { name: 'Run guided demo' }).click()
  await page.getByRole('article').waitFor()
  await page.waitForTimeout(2500)
  await shot('03-recommendation')

  await openScreen('Ambulance')
  await page.getByRole('img', { name: /Route from the patient/ }).waitFor()
  await shot('04-ambulance-crew')

  await openScreen('Hospital desk')
  await page.getByRole('button', { name: 'We are ready' }).click()
  await page.getByText('Team is ready').waitFor()
  await shot('05-hospital-desk')

  // The demo blocks the road, then takes away the cath lab, and the ambulance is rerouted.
  await openScreen('Dispatch')
  await page.getByRole('article').getByRole('status').waitFor({ timeout: 180_000 })
  await page.waitForTimeout(1500)
  await shot('06-rerouted')

  await page.getByRole('button', { name: 'Alerts' }).click()
  await shot('07-alerts')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('hospital')
  await shot('08-search')
  await page.keyboard.press('Escape')

  await openScreen('All hospitals')
  await page.getByRole('table').first().waitFor()
  await shot('09-all-hospitals')
  await openScreen('Results')
  await page.waitForTimeout(2500)
  await shot('10-results')
  await openScreen('History')
  await page.waitForTimeout(1200)
  await shot('11-history')

  await openScreen('Dispatch')
  await page.getByRole('button', { name: 'Switch to the dark theme' }).click()
  await shot('12-dark-theme')
  await page.getByRole('button', { name: 'Switch to the light theme' }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  await shot('13-phone')
} finally {
  await browser.close()
}
