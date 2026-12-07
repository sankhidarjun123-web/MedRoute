import { expect, test, type Locator, type Page } from '@playwright/test'

/** One of the six screens, by its name in the side menu. */
function screenButton(page: Page, name: string): Locator {
  return page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name, exact: true })
}

/** Goes to a screen and waits for the page title to say so. */
async function goTo(page: Page, name: string): Promise<void> {
  await screenButton(page, name).click()
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
}

/** Opens the app as someone who has already seen the welcome screen. */
async function openDashboard(page: Page): Promise<void> {
  await page.addInitScript(() => window.localStorage.setItem('medroute.welcomed', 'yes'))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Dispatch' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'New emergency' })).toBeVisible()
}

/** The row of pills over the side panel: a new emergency, or one of the ambulances already out. */
function pills(page: Page): Locator {
  return page.getByRole('group', { name: 'New emergency, or an ambulance already out' })
}

/** Opens one of the three tabs about the selected ambulance: Summary, Hospitals or Trip. */
async function openTab(page: Page, name: 'Summary' | 'Hospitals' | 'Trip'): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

/** The buttons in the map's dock that change the world under the ambulance being followed. */
function tryIt(page: Page): Locator {
  return page.getByRole('group', { name: 'Test it: change something on the way' })
}

async function setSpeed(page: Page, label: string): Promise<void> {
  await page.getByRole('radio', { name: label, exact: true }).click()
  await expect(page.getByRole('radio', { name: label, exact: true })).toBeChecked()
}

/** Stops the clock, so an ambulance stays on the road for as long as a test needs it there. */
async function pause(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Pause the simulation' }).click()
  await expect(page.getByRole('button', { name: 'Resume the simulation' })).toBeVisible()
}

/** Sends the example heart-attack patient from a random spot, and returns the decision panel. */
async function sendAmbulance(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Random spot' }).click()
  await expect(page.getByText('Location set.')).toBeVisible()
  await page.getByRole('button', { name: 'Send ambulance' }).click()
  const panel = page.getByRole('article', { name: 'Case C-001' })
  await expect(panel.getByRole('heading', { name: 'C-001, suspected heart attack' })).toBeVisible()
  return panel
}

/** The hospitals lined up for the selected case. They are on the panel's Hospitals tab. */
function lineup(page: Page): Locator {
  return page.getByRole('region', { name: 'Hospitals for C-001, best first' })
}

/** The name of the hospital the selected ambulance is heading to, read from the Hospitals tab. */
function headingTo(page: Page): Locator {
  return lineup(page).getByRole('listitem').filter({ hasText: 'Ambulance is heading here' }).getByRole('heading')
}

/** The guided demo's commentary over the map. */
function caption(page: Page, step: number): Locator {
  return page.getByRole('region', { name: 'Map' }).getByRole('status').filter({ hasText: `Guided demo, step ${step} of 3` })
}

// The detailed map is made of pictures from OpenStreetMap. The tests must not depend on
// the internet, so every request for one is answered here with a tiny transparent picture.
const TILES = '**/tile.openstreetmap.org/**'
const BLANK_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

test.beforeEach(async ({ page, request }) => {
  await page.route(TILES, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_TILE }))
  // Every test starts from the same moment in the same world, with the clock running at its usual speed.
  const reset = await request.post('/api/sim/reset')
  expect(reset.ok()).toBeTruthy()
  const clock = await request.post('/api/sim/clock', { data: { running: true, speed: 1 } })
  expect(clock.ok()).toBeTruthy()
})

test('first visit: the welcome screen explains the idea, starts the demo, and the ambulance is rerouted', async ({ page }) => {
  await page.goto('/')
  const welcome = page.getByRole('dialog', { name: 'The nearest hospital is not always the right one.' })
  await expect(welcome).toBeVisible()
  await expect(welcome.getByRole('listitem')).toHaveCount(3)
  await expect(welcome).toContainText('Dispatch, Ambulance and Hospital desk')

  await welcome.getByRole('button', { name: 'Watch the one-minute demo' }).click()
  await expect(welcome).toHaveCount(0)
  const panel = page.getByRole('article', { name: 'Case C-001' })
  await expect(panel.getByText('Take this patient to')).toBeVisible()

  // The point of the product, stated up front: sooner than the nearest hospital, and why.
  const race = panel.getByRole('region', { name: 'Compared with the nearest hospital' })
  await expect(race.getByText(/About \d+ min sooner/)).toBeVisible()
  await expect(race.getByText('no cardiac cath lab')).toBeVisible()
  await expect(page.getByLabel('This session so far')).toContainText('min sooner')

  // The demo takes the destination's cath lab out of action, and the system reroutes by itself.
  await expect(panel.getByRole('status')).toContainText('Rerouted to', { timeout: 90_000 })

  // The welcome screen is shown once. The help button brings it back. With an ambulance
  // already out, the page opens on that ambulance, not on the form.
  await page.reload()
  await expect(pills(page).getByRole('button', { name: /C-001/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('complementary', { name: 'The selected ambulance' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'New emergency' })).toBeHidden()
  await expect(welcome).toHaveCount(0)
  await page.getByRole('button', { name: 'How it works' }).click()
  await expect(welcome).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(welcome).toHaveCount(0)
})

test('guided demo: dispatch, traffic jam, a service outage, reroute, arrival', async ({ page }) => {
  test.setTimeout(300_000)
  await openDashboard(page)
  // The page is the map and one panel, which starts on the form for a new emergency.
  await expect(page.getByRole('complementary', { name: 'New emergency' })).toBeVisible()
  await expect(pills(page).getByRole('button', { name: 'New emergency' })).toHaveAttribute('aria-pressed', 'true')
  await expect(pills(page).getByRole('button')).toHaveCount(1)
  // The detailed map is the default, with its credit; its pictures are answered by the test.
  await expect(page.getByRole('radio', { name: 'Detailed' })).toBeChecked()
  await expect(page.locator('.leaflet-tile-pane img').first()).toBeAttached()
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap')
  await expect(tryIt(page)).toHaveCount(0)

  await setSpeed(page, '15x') // slow enough to read each step before the next one
  await page.getByRole('button', { name: 'Run guided demo' }).click()
  const panel = page.getByRole('article', { name: 'Case C-001' })
  await expect(panel.getByRole('heading', { name: 'C-001, suspected heart attack' })).toBeVisible()
  await expect(panel.getByText('Take this patient to')).toBeVisible()
  await expect(caption(page, 1)).toContainText('Emergency call')
  await expect(page.getByRole('button', { name: 'Restart guided demo' })).toBeVisible()

  // The new ambulance takes the panel: it has its own pill, and the panel opens on its summary.
  await expect(page.getByRole('complementary', { name: 'The selected ambulance' })).toBeVisible()
  await expect(pills(page).getByRole('button', { name: /C-001/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(pills(page).getByRole('button', { name: 'New emergency' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected', 'true')
  // While it is on the road, the ways to test the system are on the map.
  await expect(tryIt(page).getByRole('button')).toHaveText(['Traffic jam', 'Patient rush', 'Fill ICU', 'Close hospital'])
  await expect(page.getByRole('region', { name: 'Map' }).getByText(/^arriving in /)).toBeVisible()

  // Every hospital is listed on the Hospitals tab. The closest has no cath lab, so it is ruled out, with the reason.
  await openTab(page, 'Hospitals')
  await expect(headingTo(page)).toBeVisible()
  const ruledOut = lineup(page).getByRole('listitem').filter({ hasText: 'Nearest' }).first()
  await expect(ruledOut).toContainText('Ruled out')
  await expect(ruledOut.getByRole('list', { name: 'Why it is ruled out' })).toContainText('No cardiac cath lab')
  const firstChoice = await headingTo(page).innerText()

  // The arrow keys move along the tabs: the next one is the trip, with every decision in full.
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Trip' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'Trip' })).toBeFocused()
  await expect(panel.getByRole('list', { name: 'Trip status' }).getByRole('listitem')).toHaveCount(6)
  await expect(panel.getByRole('heading', { name: 'Every decision' })).toBeVisible()

  // Step 2 of the script: a traffic jam on the road ahead.
  await expect(panel.getByText(/Route re-planned for traffic/)).toBeVisible({ timeout: 90_000 })

  // Step 3: the destination's cath lab goes out of action, and the system reroutes by itself.
  await expect(caption(page, 3)).toContainText('The destination can no longer treat this patient', { timeout: 120_000 })
  await openTab(page, 'Summary')
  const banner = panel.getByRole('status')
  await expect(banner).toContainText('Rerouted to', { timeout: 30_000 })
  await expect(banner).toContainText('can no longer take this patient')
  await openTab(page, 'Hospitals')
  await expect(headingTo(page)).not.toHaveText(firstChoice)

  // The outage is a real incident that every screen can see.
  await goTo(page, 'All hospitals')
  await expect(page.getByRole('list', { name: 'Active incidents' })).toContainText('Cardiac cath lab out of action at')
  await expect(page.locator('tbody tr').filter({ hasText: firstChoice })).toContainText('Cardiac cath lab (out of action)')
  await goTo(page, 'Dispatch')

  await setSpeed(page, '240x')
  await openTab(page, 'Summary')
  await expect(panel.getByText('Taken to')).toBeVisible({ timeout: 90_000 })
  await openTab(page, 'Trip')
  await expect(panel.getByText(/^\d+ min after the call$/)).toBeVisible({ timeout: 90_000 })
  await expect(pills(page).getByRole('button', { name: /C-001/ })).toContainText('in care')
  // Nothing is left to test once the ambulance is off the road.
  await expect(tryIt(page)).toHaveCount(0)
})

test('a new emergency: validation, dispatch, crew override and a what-if', async ({ page }) => {
  await openDashboard(page)
  await setSpeed(page, '6x')

  // Impossible vital signs are refused before anything is sent.
  await page.getByRole('button', { name: 'Change age and vital signs' }).click()
  const oxygen = page.getByLabel(/^Oxygen/)
  await oxygen.fill('140')
  await page.getByRole('button', { name: 'Send ambulance' }).click()
  await expect(page.getByText('Oxygen must be at most 100.')).toBeVisible()
  await expect(oxygen).toHaveAttribute('aria-invalid', 'true')

  // An example patient fills the form, and the urgency estimate updates.
  await page.getByRole('button', { name: 'Stroke', exact: true }).click()
  await expect(page.getByText('Stroke unit')).toBeVisible()

  // Sending needs a location.
  await page.getByRole('button', { name: 'Send ambulance' }).click()
  await expect(page.getByText('Location needed: click the map where the patient is.')).toBeVisible()
  await page.getByRole('button', { name: 'Random spot' }).click()
  await expect(page.getByText('Location set.')).toBeVisible()
  await page.getByRole('button', { name: 'Send ambulance' }).click()

  const panel = page.getByRole('article', { name: 'Case C-001' })
  await expect(panel.getByRole('heading', { name: 'C-001, suspected stroke' })).toBeVisible()
  await expect(panel.getByText('Has what this patient must have: stroke unit.')).toBeVisible()
  await panel.getByRole('button', { name: 'How urgent, and how we know' }).click()
  await expect(panel.getByText(/Level \d of 5/)).toBeVisible()
  await openTab(page, 'Hospitals')
  const recommended = await headingTo(page).innerText()

  // The crew can overrule the system from the list of hospitals.
  const alternative = lineup(page).getByRole('button', { name: /^Send here instead: / }).first()
  await expect(alternative).toHaveText('Send here instead')
  await alternative.focus()
  await alternative.click()
  await expect(headingTo(page)).not.toHaveText(recommended)
  await openTab(page, 'Summary')
  await expect(panel.getByText('The crew chose this hospital.')).toBeVisible()

  // Closing the crew's hospital, from the map, is the one thing that makes the system step back in.
  await tryIt(page).getByRole('button', { name: 'Close hospital' }).click()
  await expect(panel.getByRole('status')).toContainText('can no longer take this patient')
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('rerouted')
})

test('the hospital desk: the team says it is ready, and dispatch and the crew are told', async ({ page }) => {
  await openDashboard(page)
  await pause(page)
  const panel = await sendAmbulance(page)
  await openTab(page, 'Hospitals')
  const destination = await headingTo(page).innerText()
  await openTab(page, 'Summary')
  await expect(panel.getByText('The hospital has confirmed it is ready')).toHaveCount(0)

  // The desk opens on the hospital the ambulance is heading to.
  await goTo(page, 'Hospital desk')
  await expect(page.getByRole('region', { name: 'Which hospital' }).getByRole('heading')).toHaveText(destination)
  const patient = page.getByRole('list', { name: 'Patients sent by MedRoute' }).getByRole('listitem').filter({ hasText: 'C-001' })
  await expect(patient).toContainText('58-year-old man')
  await expect(patient).toContainText('Needs cardiac cath lab')

  await patient.getByRole('button', { name: 'We are ready' }).click()
  await expect(patient.getByText('Team is ready')).toBeVisible()
  await expect(patient.getByRole('button', { name: 'We are ready' })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('is ready for C-001')

  // "See on the map" leads back to the case, where the destination card now says so.
  await patient.getByRole('button', { name: 'See on the map' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Dispatch' })).toBeVisible()
  await expect(panel.getByText('The hospital has confirmed it is ready')).toBeVisible()
  await openTab(page, 'Trip')
  await expect(panel.getByRole('list', { name: 'Trip status' })).toContainText('The hospital confirmed it is ready')

  await goTo(page, 'Ambulance')
  await expect(page.getByRole('region', { name: 'Sent ahead to the hospital' })).toContainText(`${destination} is ready`)
})

test('the hospital desk: a patient is turned away, and the ambulance goes somewhere else', async ({ page }) => {
  await openDashboard(page)
  await pause(page)
  const panel = await sendAmbulance(page)
  await openTab(page, 'Hospitals')
  const firstChoice = await headingTo(page).innerText()

  await goTo(page, 'Hospital desk')
  const patient = page.getByRole('list', { name: 'Patients sent by MedRoute' }).getByRole('listitem').filter({ hasText: 'C-001' })
  const question = page.getByRole('alertdialog', { name: 'Turn C-001 away?' })

  // Turning a patient away asks first, and cancelling leaves the ambulance on its way.
  await patient.getByRole('button', { name: 'Cannot take this patient' }).click()
  await expect(question).toContainText(firstChoice)
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(question).toHaveCount(0)
  await expect(patient.getByRole('button', { name: 'We are ready' })).toBeVisible()

  await patient.getByRole('button', { name: 'Cannot take this patient' }).click()
  await question.getByRole('button', { name: 'Turn away' }).click()
  await expect(question).toHaveCount(0)

  // Dispatch shows the new destination, why it changed and who said no.
  await goTo(page, 'Dispatch')
  await expect(headingTo(page)).not.toHaveText(firstChoice)
  await openTab(page, 'Summary')
  await expect(panel.getByRole('status')).toContainText('Rerouted to')
  await expect(panel.getByText(`Said it could not take this patient: ${firstChoice}.`)).toBeVisible()
  await openTab(page, 'Trip')
  await expect(panel.getByText('Turned away')).toBeVisible()
})

test('the hospital desk: a service switched off shows on All hospitals, and can be switched back', async ({ page }) => {
  await openDashboard(page)
  await goTo(page, 'Hospital desk')
  await page.getByRole('combobox', { name: 'Switch hospital' }).selectOption('H01')
  const which = page.getByRole('region', { name: 'Which hospital' })
  const hospital = await which.getByRole('heading').innerText()
  await expect(which).toContainText('Accepting ambulances')

  const cathLab = page.getByRole('switch', { name: 'Cardiac cath lab' })
  await expect(cathLab).toBeChecked()
  await cathLab.click()
  await expect(cathLab).not.toBeChecked()
  await expect(cathLab).toContainText('Out of action')
  await expect(which).toContainText('Cardiac cath lab out of action')

  await goTo(page, 'All hospitals')
  const row = page.locator('tbody tr').filter({ hasText: hospital })
  await expect(row).toContainText('Cardiac cath lab (out of action)')
  await expect(page.getByRole('list', { name: 'Active incidents' })).toContainText(`Cardiac cath lab out of action at ${hospital}`)

  // The hospital's name on the board opens its desk again.
  await row.getByRole('button', { name: hospital }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Hospital desk' })).toBeVisible()
  await cathLab.click()
  await expect(cathLab).toBeChecked()
  await expect(cathLab).toContainText('Working')
  await goTo(page, 'All hospitals')
  await expect(row).not.toContainText('out of action')
  await expect(page.getByRole('list', { name: 'Active incidents' })).toHaveCount(0)
})

test('the ambulance screen: the route, the message sent ahead, and a change of hospital from the road', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openDashboard(page)
  await goTo(page, 'Ambulance')
  await expect(page.getByRole('heading', { name: 'No ambulance is out yet' })).toBeVisible()
  await page.getByRole('button', { name: 'Go to Dispatch' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Dispatch' })).toBeVisible()

  await pause(page)
  const panel = await sendAmbulance(page)
  await openTab(page, 'Hospitals')
  const destination = await headingTo(page).innerText()

  await goTo(page, 'Ambulance')
  await expect(page.getByRole('img', { name: `Route from the patient to ${destination}` })).toBeVisible()
  const sent = page.getByRole('region', { name: 'Sent ahead to the hospital' })
  await expect(sent).toContainText('58-year-old man, suspected heart attack.')
  await expect(sent).toContainText('Needs: cardiac cath lab.')
  await expect(sent).toContainText('Waiting for the hospital to confirm')
  await expect(page.getByRole('region', { name: 'Trip status' }).getByRole('listitem')).toHaveCount(6)

  await sent.getByRole('button', { name: 'Copy message' }).click()
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('58-year-old man, suspected heart attack.')

  // The crew can choose a different hospital from the road.
  const road = page.getByRole('region', { name: 'From the road' })
  await expect(road.getByRole('combobox', { name: 'Go to a different hospital' })).toBeVisible()
  await road.getByRole('button', { name: 'Go there' }).click()
  await expect(page.getByRole('img', { name: `Route from the patient to ${destination}` })).toHaveCount(0)
  await expect(page.getByRole('img', { name: /^Route from the patient to / })).toBeVisible()
  await goTo(page, 'Dispatch')
  await expect(headingTo(page)).not.toHaveText(destination)
  await openTab(page, 'Summary')
  await expect(panel.getByText('The crew chose this hospital.')).toBeVisible()
})

test('search: Ctrl+K jumps to a screen or a hospital from the keyboard', async ({ page }) => {
  await openDashboard(page)
  const search = page.getByRole('dialog', { name: 'Search' })
  const box = search.getByRole('combobox')

  await page.keyboard.press('Control+K')
  await expect(box).toBeFocused()
  await box.fill('history')
  await expect(search.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(search).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible()

  // The arrow keys move through the results: the second one down from Dispatch is the Hospital desk.
  await page.keyboard.press('Control+K')
  await expect(search.getByRole('option', { selected: true })).toContainText('Dispatch')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(search.getByRole('option', { selected: true })).toContainText('Hospital desk')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Hospital desk' })).toBeVisible()

  // The button in the header opens the same search; a hospital's name opens its desk.
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await box.fill('sanjeevani')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Which hospital' }).getByRole('heading')).toContainText('Sanjeevani')

  await page.keyboard.press('Control+K')
  await box.fill('no such thing')
  await expect(search.getByRole('status')).toContainText('Nothing matches')
  await page.keyboard.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Hospital desk' })).toBeVisible()
})

test('all hospitals, results, history, alerts and the assistant', async ({ page }) => {
  await openDashboard(page)
  await page.getByRole('button', { name: 'Run guided demo' }).click()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toBeVisible()

  await goTo(page, 'All hospitals')
  await expect(page.locator('tbody tr')).toHaveCount(12)
  await page.locator('tbody tr').first().getByRole('button', { name: 'Rush' }).click()
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('Rush at')

  await goTo(page, 'Results')
  await expect(page.getByText('less time until the right care begins')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Does it get patients to care sooner?' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Is the load forecast better than a simple guess?' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What this does not show' })).toBeVisible()

  await goTo(page, 'History')
  await expect(page.getByRole('cell', { name: 'Sent', exact: true }).first()).toBeVisible()

  // The bell counts what has happened, lists it, and leads back to the case it is about.
  const bell = page.getByRole('button', { name: /^Alerts/ })
  await expect(bell).toHaveAccessibleName(/^Alerts, \d+ new$/)
  await bell.click()
  const alerts = page.getByRole('dialog', { name: 'Alerts' })
  await expect(alerts.getByRole('listitem').first()).toBeVisible()
  await expect(bell).toHaveAccessibleName('Alerts')
  await alerts.getByRole('button').first().click()
  await expect(alerts).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Dispatch' })).toBeVisible()

  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'Ask MedRoute' })
  await drawer.getByRole('button', { name: 'Why this hospital?' }).click()
  await expect(drawer.getByText(/to the right care/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})

test('themes, the map controls, the pills and starting over', async ({ page }) => {
  await openDashboard(page)

  // The app opens in the light theme; the choice of dark is remembered.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'Switch to the dark theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Switch to the light theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await page.getByRole('button', { name: 'Map key' }).click()
  await expect(page.getByText('What the map shows')).toBeVisible()
  await expect(page.getByText('Hospital. The ring fills as it gets busier')).toBeVisible()
  await expect(page.getByText('Where the patient was picked up')).toBeVisible()
  await page.getByRole('button', { name: 'Close the map key' }).click()
  await expect(page.getByText('What the map shows')).toHaveCount(0)

  // The simple map is drawn from the project's own road data, and needs no credit.
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap')
  await page.getByRole('radio', { name: 'Simple' }).click()
  await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked()
  await expect(page.locator('.leaflet-base-roads-pane canvas')).toBeVisible()
  await expect(page.locator('.leaflet-control-attribution')).toHaveCount(0)
  await expect(page.locator('.leaflet-tile-pane img')).toHaveCount(0)
  await page.getByRole('radio', { name: 'Detailed' }).click()
  await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap')
  await expect(page.locator('.leaflet-top.leaflet-right').getByRole('button', { name: 'Zoom in' })).toBeVisible()

  await pause(page)
  await page.getByRole('button', { name: 'Run guided demo' }).click()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toBeVisible()

  // Zooming in loses sight of the journey; Recentre brings the whole of it back.
  const destinationLabel = page.getByRole('region', { name: 'Map' }).getByText(/^arriving in /)
  await expect(destinationLabel).toBeInViewport()
  const zoomIn = page.getByRole('button', { name: 'Zoom in' })
  await expect(async () => {
    await zoomIn.click()
    await expect(zoomIn).toHaveAttribute('aria-disabled', 'true', { timeout: 500 }) // as close as the map goes
  }).toPass()
  await expect(page.locator('.leaflet-marker-icon[title="Ambulance for C-001"]')).not.toBeInViewport()
  await page.getByRole('button', { name: 'Recentre' }).click()
  await expect(page.locator('.leaflet-marker-icon[title="Ambulance for C-001"]')).toBeInViewport()
  await expect(destinationLabel).toBeInViewport()

  // The pills swap the panel between the form and the ambulance; marking a spot on the map opens the form.
  await pills(page).getByRole('button', { name: 'New emergency' }).click()
  await expect(page.getByRole('complementary', { name: 'New emergency' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toHaveCount(0)
  await expect(tryIt(page)).toBeVisible() // the map is still following the ambulance
  await pills(page).getByRole('button', { name: /C-001/ }).click()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'New emergency' })).toBeHidden()
  await page.getByRole('application').click({ position: { x: 40, y: 300 } })
  await expect(page.getByRole('complementary', { name: 'New emergency' })).toBeVisible()
  await expect(page.getByText('Location set.')).toBeVisible()
  await pills(page).getByRole('button', { name: /C-001/ }).click()

  // Starting over asks first, and cancelling leaves everything alone.
  await page.getByRole('button', { name: 'Start over' }).click()
  const question = page.getByRole('alertdialog', { name: 'Start the simulation again?' })
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toBeVisible()

  await page.getByRole('button', { name: 'Start over' }).click()
  await question.getByRole('button', { name: 'Start over' }).click()
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('Started over')
  // With no ambulance left, the panel is the form again and its pill is the only one.
  await expect(page.getByRole('article', { name: 'Case C-001' })).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'New emergency' })).toBeVisible()
  await expect(pills(page).getByRole('button')).toHaveCount(1)
  await expect(tryIt(page)).toHaveCount(0)
})

test('without the internet: the detailed map gives way to the built-in one, and says why', async ({ page }) => {
  // Registered after the stand-in above, so this is the answer the map gets: no connection.
  let asked = 0
  await page.route(TILES, (route) => {
    asked += 1
    return route.abort('internetdisconnected')
  })
  await openDashboard(page)

  const notice = page.getByRole('list', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Showing the built-in map' })
  await expect(notice).toBeVisible({ timeout: 20_000 })
  await expect(notice).toContainText('The detailed map needs the internet. Everything else works the same.')
  expect(asked).toBeGreaterThan(0)

  await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked()
  await expect(page.locator('.leaflet-base-roads-pane canvas')).toBeVisible()
  await expect(page.locator('.leaflet-control-attribution')).toHaveCount(0)
  await expect(page.locator('.leaflet-tile-pane img')).toHaveCount(0)

  // Everything else does work the same: an ambulance can be sent and followed on the built-in map.
  await pause(page)
  const panel = await sendAmbulance(page)
  await expect(panel.getByText('Take this patient to')).toBeVisible()
  await expect(page.locator('.leaflet-marker-icon[title="Ambulance for C-001"]')).toBeVisible()
})

test('the page reports no errors while the demo runs, and the map survives a reroute behind another screen', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text())
  })
  await openDashboard(page)
  await page.getByRole('button', { name: 'Run guided demo' }).click()
  await expect(page.getByRole('article', { name: 'Case C-001' })).toBeVisible()

  // The reroute happens while another screen is showing. The hidden map must cope,
  // and be in one piece when we come back to it.
  await goTo(page, 'All hospitals')
  await expect(page.getByRole('list', { name: 'Notifications' })).toContainText('rerouted', { timeout: 90_000 })
  await goTo(page, 'Dispatch')
  await expect(page.getByRole('article', { name: 'Case C-001' }).getByRole('status')).toContainText('Rerouted to')
  await expect(page.locator('.leaflet-container')).toBeVisible()
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0)

  for (const view of ['Ambulance', 'Hospital desk', 'All hospitals', 'Results', 'History', 'Dispatch']) {
    await goTo(page, view)
    await expect(page.getByText(/Something went wrong/)).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Switch to the dark theme' }).click()
  await page.getByRole('button', { name: 'Switch to the light theme' }).click()
  expect(problems).toEqual([])
})
