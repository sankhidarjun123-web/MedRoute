/** The frame around every screen: the side menu, the header and its tools, and the small shared parts. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Activity } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AlertsMenu } from './AlertsMenu'
import { Brand, BrandMark } from './Brand'
import { Header } from './Header'
import { HospitalArt } from './HospitalArt'
import { SCREENS, screenFor } from './screens'
import { Sidebar } from './Sidebar'
import { SimClock } from './SimClock'
import { Button } from './ui/Button'
import { Card, Chip, IconTile, StatTile } from './ui/Card'
import { Switch } from './ui/Switch'
import { api } from '@/api/client'
import type { MetaOut } from '@/api/types'
import { useLive, type View } from '@/store/live'
import { event, makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, startDemo: vi.fn(), reset: vi.fn(), setClock: vi.fn() } }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

const meta: MetaOut = {
  city: 'New Delhi',
  centre: [28.6139, 77.209],
  bounds: [28.56, 77.15, 28.67, 77.27],
  radius_m: 6000,
  categories: [],
  presets: [],
  acuity_labels: {},
  severity_source: 'model',
  forecaster: 'xgb',
  assistant: 'built-in',
  speeds: [0.25, 1],
  disclaimer: 'Prototype.',
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  const state = makeState()
  useLive.setState({ state, clock: state.clock })
})

describe('the list of screens', () => {
  it('has seven screens, each with a name, a short name and a line saying what it is for', () => {
    expect(SCREENS.map((item) => item.id)).toEqual(['dispatch', 'crew', 'desk', 'resources', 'hospitals', 'evidence', 'log'])
    for (const item of SCREENS) {
      expect(item.label.length).toBeGreaterThan(0)
      expect(item.short.length).toBeLessThanOrEqual(item.label.length)
      expect(item.subtitle.endsWith('.')).toBe(true)
    }
  })

  it('finds a screen by its id, and falls back on Dispatch for one it does not know', () => {
    expect(screenFor('desk').label).toBe('Hospital desk')
    expect(screenFor('nowhere' as View).label).toBe('Dispatch')
  })
})

describe('the side menu', () => {
  it('names the screens in plain words and marks the current one', async () => {
    render(<Sidebar />)
    const screens = within(screen.getByRole('navigation', { name: 'Screens' }))
    expect(screens.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Dispatch',
      'Ambulance',
      'Hospital desk',
      'Hospital management',
      'All hospitals',
      'Results',
      'History',
    ])
    expect(screens.getByRole('button', { name: 'Dispatch' })).toHaveAttribute('aria-current', 'page')
    expect(screens.getByRole('button', { name: 'Results' })).not.toHaveAttribute('aria-current')

    await userEvent.click(screens.getByRole('button', { name: 'Results' }))
    expect(useLive.getState().view).toBe('evidence')
    expect(screens.getByRole('button', { name: 'Results' })).toHaveAttribute('aria-current', 'page')
    expect(screens.getByRole('button', { name: 'Dispatch' })).not.toHaveAttribute('aria-current')
  })

  it('reaches every screen', async () => {
    render(<Sidebar />)
    for (const item of SCREENS) {
      await userEvent.click(screen.getByRole('button', { name: item.label }))
      expect(useLive.getState().view).toBe(item.id)
    }
  })

  it('counts the ambulances on the road against Dispatch and Ambulance, in words as well as a badge', () => {
    const cases = [makeCase(), makeCase({ id: 'C-002' }), makeCase({ id: 'C-003', status: 'arrived' })]
    useLive.setState({ state: makeState({ cases }) })
    render(<Sidebar />)
    for (const name of ['Dispatch', 'Ambulance']) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAccessibleDescription('2 ambulances on the road')
      expect(within(button).getByText('2', { selector: '[aria-hidden]' })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Hospital desk' })).not.toHaveAccessibleDescription(/on the road/)
  })

  it('says "1 ambulance" for one, and shows no count when none is out', () => {
    useLive.setState({ state: makeState({ cases: [makeCase()] }) })
    const { unmount } = render(<Sidebar />)
    expect(screen.getByRole('button', { name: 'Dispatch' })).toHaveAccessibleDescription('1 ambulance on the road')
    unmount()

    useLive.setState({ state: makeState({ cases: [makeCase({ status: 'in_care' })] }) })
    render(<Sidebar />)
    expect(screen.getByRole('button', { name: 'Dispatch' })).not.toHaveAccessibleDescription(/on the road/)
  })

  it('starts in the light theme, switches at once and remembers the choice', async () => {
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: 'Switch to the dark theme' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('medroute.theme')).toBe('dark')
    await userEvent.click(screen.getByRole('button', { name: 'Switch to the light theme' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('medroute.theme')).toBe('light')
    expect(screen.getByRole('button', { name: 'Switch to the dark theme' })).toBeInTheDocument()
  })

  it('brings the explanation back on request', async () => {
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: 'How it works' }))
    expect(useLive.getState().welcomeOpen).toBe(true)
  })

  it('asks before starting over, then clears the simulation', async () => {
    mocked.reset.mockResolvedValue(makeState())
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    const question = within(screen.getByRole('alertdialog', { name: 'Start the simulation again?' }))
    expect(mocked.reset).not.toHaveBeenCalled()
    await userEvent.click(question.getByRole('button', { name: 'Start over' }))
    expect(mocked.reset).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'good', title: 'Started over' }))
  })

  it('leaves the simulation alone, and says why, when starting over fails', async () => {
    mocked.reset.mockRejectedValue(new Error('The server is not answering.'))
    render(<Sidebar />)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Start over' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'The server is not answering.' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})

describe('the header', () => {
  it('titles the page after the screen that is showing, and says what it is for', () => {
    const { rerender } = render(<Header meta={meta} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Dispatch' })).toBeInTheDocument()
    expect(screen.getByText('Send an ambulance to the hospital that starts the right care soonest.')).toBeInTheDocument()

    for (const item of SCREENS) {
      useLive.setState({ view: item.id })
      rerender(<Header meta={meta} />)
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(item.label)
      expect(screen.getByText(item.subtitle)).toBeInTheDocument()
    }
  })

  it('keeps the session total to hand once an ambulance has been sent', () => {
    const { rerender } = render(<Header meta={meta} />)
    expect(screen.queryByRole('group', { name: 'This session so far' })).not.toBeInTheDocument()

    const cases = [makeCase(), makeCase({ id: 'C-002', reroutes: 1 })]
    useLive.setState({ state: makeState({ cases }) })
    rerender(<Header meta={meta} />)
    const total = within(screen.getByRole('banner')).getByRole('group', { name: 'This session so far' })
    expect(total).toHaveTextContent('54 min sooner')
    expect(total).toHaveTextContent('than the nearest hospital, across 2 patients, 1 reroute')
    expect(total).toHaveAttribute('title', expect.stringContaining('against the nearest one'))
  })

  it('opens search from its button', async () => {
    render(<Header meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(useLive.getState().paletteOpen).toBe(true)
  })

  it('opens and closes the assistant, and says which it is', async () => {
    render(<Header meta={meta} />)
    const ask = screen.getByRole('button', { name: 'Ask' })
    expect(ask).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(ask)
    expect(useLive.getState().assistantOpen).toBe(true)
    expect(ask).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(ask)
    expect(useLive.getState().assistantOpen).toBe(false)
  })

  it('starts the guided demo on the dispatch screen, from whichever screen is showing', async () => {
    mocked.startDemo.mockResolvedValue(makeCase())
    useLive.setState({ view: 'hospitals' })
    render(<Header meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Run guided demo' }))
    expect(mocked.startDemo).toHaveBeenCalledTimes(1)
    expect(useLive.getState().view).toBe('dispatch')
  })

  it('offers to restart the demo while one is running', () => {
    useLive.setState({ state: makeState({ demo_active: true }) })
    render(<Header meta={meta} />)
    expect(screen.getByRole('button', { name: 'Restart guided demo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run guided demo' })).not.toBeInTheDocument()
  })

  it('explains when the demo cannot be started', async () => {
    mocked.startDemo.mockRejectedValue(new Error('The demo is already finishing.'))
    render(<Header meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Run guided demo' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', title: "That didn't work", detail: 'The demo is already finishing.' })
  })
})

describe('the simulation clock', () => {
  it('shows the simulated day and time, and pauses', async () => {
    mocked.setClock.mockImplementation(() => Promise.resolve(makeState()))
    render(<SimClock meta={meta} />)
    const clock = within(screen.getByRole('group', { name: 'Simulation clock' }))
    expect(clock.getByText('Tue')).toBeInTheDocument()
    expect(clock.getByText('17:30')).toBeInTheDocument()
    await userEvent.click(clock.getByRole('button', { name: 'Pause the simulation' }))
    expect(mocked.setClock).toHaveBeenCalledWith({ running: false })
  })

  it('says it is paused, and resumes', async () => {
    mocked.setClock.mockImplementation(() => Promise.resolve(makeState()))
    useLive.setState({ clock: { minute: 2490, label: 'Tue 17:30', running: false, speed: 0.25 } })
    render(<SimClock meta={meta} />)
    expect(screen.getByText('Paused')).toBeInTheDocument()
    expect(screen.queryByText('Tue')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Resume the simulation' }))
    expect(mocked.setClock).toHaveBeenCalledWith({ running: true })
  })

  it('changes the speed, labelled as a multiple of real time', async () => {
    mocked.setClock.mockImplementation(() => Promise.resolve(makeState()))
    render(<SimClock meta={meta} />)
    expect(screen.getByRole('radio', { name: '15x' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: '60x' }))
    expect(mocked.setClock).toHaveBeenCalledWith({ speed: 1 })
  })

  it('shows a stopped, empty clock before the first update arrives', () => {
    useLive.setState({ clock: null })
    render(<SimClock meta={meta} />)
    expect(screen.getByText('Paused')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume the simulation' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '15x' })).toBeChecked() // the slowest speed until told otherwise
  })
})

describe('the alerts bell', () => {
  const news = [
    event({ id: 4, kind: 'reroute', tone: 'warn', title: 'C-001 rerouted', detail: 'Its hospital closed.', clock: 'Tue 17:36', case_id: 'C-001' }),
    event({ id: 3, kind: 'ready', tone: 'good', title: 'Aarogya Institute is ready', clock: 'Tue 17:34', case_id: 'C-001' }),
    event({ id: 2, kind: 'incident', tone: 'info', title: 'Traffic jam cleared', clock: 'Tue 17:33' }),
    event({ id: 1 }),
  ]

  /** The page opens on one old event, then three more things happen. */
  function threeNewAlerts(): void {
    useLive.setState(initialStore, true)
    useLive.getState().applyState(makeState({ events: [event({ id: 1 })] }))
    useLive.getState().applyState(makeState({ cases: [makeCase()], events: news }))
  }

  it('is quiet when nothing has happened, and says so when opened', async () => {
    useLive.setState({ state: makeState({ events: [] }) })
    render(<AlertsMenu />)
    const bell = screen.getByRole('button', { name: 'Alerts' })
    expect(bell).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(bell)
    expect(bell).toHaveAttribute('aria-expanded', 'true')
    expect(within(screen.getByRole('dialog', { name: 'Alerts' })).getByText(/Nothing yet\./)).toBeInTheDocument()
  })

  it('counts what has happened since the alerts were last looked at', () => {
    threeNewAlerts()
    render(<AlertsMenu />)
    const bell = screen.getByRole('button', { name: 'Alerts, 3 new' })
    expect(within(bell).getByText('3')).toBeInTheDocument()
  })

  it('does not count what had already happened when the page opened', () => {
    useLive.setState(initialStore, true)
    useLive.getState().applyState(makeState({ events: news }))
    render(<AlertsMenu />)
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeInTheDocument()
  })

  it('stops counting at nine', () => {
    useLive.setState(initialStore, true)
    useLive.getState().applyState(makeState({ events: [] }))
    const many = Array.from({ length: 12 }, (_, index) => event({ id: 12 - index, title: `Event ${12 - index}` }))
    useLive.getState().applyState(makeState({ events: many }))
    render(<AlertsMenu />)
    expect(within(screen.getByRole('button', { name: 'Alerts, 12 new' })).getByText('9+')).toBeInTheDocument()
  })

  it('lists the newest first with a word for the tone, and clears the count once opened', async () => {
    threeNewAlerts()
    render(<AlertsMenu />)
    await userEvent.click(screen.getByRole('button', { name: 'Alerts, 3 new' }))

    const dialog = screen.getByRole('dialog', { name: 'Alerts' })
    expect(dialog).toHaveFocus()
    const rows = within(dialog).getAllByRole('listitem')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Warning: C-001 rerouted17:36Its hospital closed.',
      'Good news: Aarogya Institute is ready17:34',
      'Note: Traffic jam cleared17:33',
      'Note: Simulation ready17:30',
    ])
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeInTheDocument()
    expect(useLive.getState().seenEventId).toBe(4)
  })

  it('opens the case an alert is about, and closes', async () => {
    threeNewAlerts()
    useLive.setState({ view: 'hospitals', selectedCaseId: null })
    render(<AlertsMenu />)
    await userEvent.click(screen.getByRole('button', { name: /^Alerts/ }))
    await userEvent.click(screen.getByRole('button', { name: /C-001 rerouted/ }))
    expect(useLive.getState()).toMatchObject({ view: 'dispatch', selectedCaseId: 'C-001' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers nothing to press on an alert that is not about a case', async () => {
    threeNewAlerts()
    render(<AlertsMenu />)
    await userEvent.click(screen.getByRole('button', { name: /^Alerts/ }))
    expect(screen.queryByRole('button', { name: /Traffic jam cleared/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Traffic jam cleared/)).toBeInTheDocument()
  })

  it('closes with Escape and hands focus back to the bell', async () => {
    threeNewAlerts()
    render(<AlertsMenu />)
    const bell = screen.getByRole('button', { name: /^Alerts/ })
    await userEvent.click(bell)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bell).toHaveFocus()
  })

  it('closes when the bell is pressed again, or anything outside it', async () => {
    threeNewAlerts()
    render(
      <div>
        <AlertsMenu />
        <p>Somewhere else</p>
      </div>,
    )
    const bell = screen.getByRole('button', { name: /^Alerts/ })
    await userEvent.click(bell)
    await userEvent.click(bell)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(bell)
    await userEvent.click(screen.getByText('What just happened')) // inside: stays open
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Somewhere else'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows only the latest fourteen', async () => {
    const many = Array.from({ length: 20 }, (_, index) => event({ id: 20 - index, title: `Event ${20 - index}` }))
    useLive.setState({ state: makeState({ events: many }) })
    render(<AlertsMenu />)
    await userEvent.click(screen.getByRole('button', { name: /^Alerts/ }))
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(14)
    expect(rows[0]).toHaveTextContent('Event 20')
    expect(rows[13]).toHaveTextContent('Event 7')
  })
})

describe('the brand', () => {
  it('shows the name and the promise beside the mark', () => {
    const { container } = render(<Brand size="lg" />)
    expect(container).toHaveTextContent('MedRoute AI')
    expect(screen.getByText('Right hospital. Right now.')).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('keeps the name for screen readers when only the mark is shown', () => {
    render(<Brand markOnly />)
    expect(screen.getByText('Right hospital. Right now.').parentElement).toHaveClass('sr-only')
  })

  it('draws the mark larger on request, with a gradient of its own each time', () => {
    const { container } = render(
      <>
        <BrandMark />
        <BrandMark large />
      </>,
    )
    const [small, large] = [...container.querySelectorAll('svg')]
    expect(small).toHaveClass('size-9')
    expect(large).toHaveClass('size-12')
    const ids = [...container.querySelectorAll('linearGradient')].map((gradient) => gradient.id)
    expect(new Set(ids).size).toBe(2)
  })
})

describe('the drawing of a hospital', () => {
  /** The shapes of the drawing, without the generated ids that differ on every render. */
  function shapes(id: string, kind = 'general', muted = false): { drawing: string; svg: SVGSVGElement } {
    const { container } = render(<HospitalArt id={id} kind={kind} muted={muted} />)
    const svg = container.querySelector('svg') as SVGSVGElement
    const drawing = [...svg.querySelectorAll('rect, circle')]
      .map((shape) => ['x', 'y', 'cx', 'width', 'height', 'opacity'].map((name) => shape.getAttribute(name)).join(' '))
      .join('|')
    return { drawing, svg }
  }

  it('is always the same for the same hospital, and different for another', () => {
    expect(shapes('H01').drawing).toBe(shapes('H01').drawing)
    expect(shapes('H01').drawing).not.toBe(shapes('H02').drawing)
  })

  it('is decoration: hidden from screen readers', () => {
    expect(shapes('H01').svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('colours each kind of hospital differently, and an unknown kind like a general hospital', () => {
    const wall = (kind: string): string | null => shapes('H01', kind).svg.querySelector('rect[rx="3"]')?.getAttribute('fill') ?? null
    expect(new Set([wall('tertiary'), wall('general'), wall('community')]).size).toBe(3)
    expect(wall('field-tent')).toBe(wall('general'))
  })

  it('is greyed out for a hospital that cannot take the patient', () => {
    expect(shapes('H01', 'general', true).svg.style.filter).toContain('grayscale')
    expect(shapes('H01', 'general', false).svg.style.filter).toBe('')
  })
})

describe('cards, tiles and chips', () => {
  it('makes a titled card a region of the page, with a hint and room for an action', () => {
    render(
      <Card title="On their way here" hint="Told to you before they arrive." icon={Activity} headingId="incoming" action={<button type="button">Refresh</button>}>
        <p>Nobody yet</p>
      </Card>,
    )
    const card = within(screen.getByRole('region', { name: 'On their way here' }))
    expect(card.getByRole('heading', { level: 2, name: 'On their way here' })).toBeInTheDocument()
    expect(card.getByText('Told to you before they arrive.')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Refresh' })).toBeInTheDocument()
    expect(card.getByText('Nobody yet')).toBeInTheDocument()
  })

  it('makes do with a title alone', () => {
    const { container } = render(<Card title="Plain">Body</Card>)
    expect(screen.getByRole('heading', { name: 'Plain' })).toBeInTheDocument()
    expect(container.querySelector('.icon-tile')).toBeNull()
  })

  it('shows one headline number with its label, unit and note', () => {
    render(<StatTile icon={Activity} label="ICU beds free" value={7} unit="of 30" note="At the last report" />)
    expect(screen.getByText('ICU beds free')).toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
    expect(screen.getByText('of 30')).toBeInTheDocument()
    expect(screen.getByText('At the last report')).toBeInTheDocument()
  })

  it('leaves out the unit and note of a number that has none', () => {
    const { container } = render(<StatTile icon={Activity} label="Ambulances on the way" value={0} />)
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(container.querySelectorAll('p')).toHaveLength(2)
  })

  it('labels a fact with a chip, crossed out when it no longer holds', () => {
    render(
      <>
        <Chip tint="ok" icon={Activity} title="This patient must have this">
          Cardiac cath lab
        </Chip>
        <Chip struck>Stroke unit</Chip>
      </>,
    )
    expect(screen.getByTitle('This patient must have this')).toHaveTextContent('Cardiac cath lab')
    expect(screen.getByTitle('This patient must have this')).toHaveClass('text-ok')
    expect(screen.getByText('Stroke unit').parentElement).toHaveClass('line-through')
    expect(screen.getByText('Cardiac cath lab').parentElement).not.toHaveClass('line-through')
  })

  it('keeps an icon tile out of the way of screen readers, in three sizes', () => {
    const { container } = render(
      <>
        <IconTile icon={Activity} size="sm" />
        <IconTile icon={Activity} />
        <IconTile icon={Activity} tint="danger" size="lg" />
      </>,
    )
    const tiles = [...container.querySelectorAll('.icon-tile')]
    expect(tiles.map((tile) => tile.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true'])
    expect(tiles[0]).toHaveClass('size-8')
    expect(tiles[1]).toHaveClass('size-10', 'text-brand-strong')
    expect(tiles[2]).toHaveClass('size-12', 'text-danger')
  })
})

describe('the on/off switch', () => {
  it('says what it switches and which way it is set, in words as well as position', () => {
    const { rerender } = render(<Switch label="Cardiac cath lab" checked onChange={vi.fn()} onText="Working" offText="Out of action" />)
    const control = screen.getByRole('switch', { name: 'Cardiac cath lab' })
    expect(control).toBeChecked()
    expect(control).toHaveTextContent('Working')

    rerender(<Switch label="Cardiac cath lab" checked={false} onChange={vi.fn()} onText="Working" offText="Out of action" />)
    expect(control).not.toBeChecked()
    expect(control).toHaveTextContent('Out of action')
  })

  it('asks for the opposite of what it is, by mouse or keyboard', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<Switch label="Accepting ambulances" checked onChange={onChange} />)
    expect(screen.getByRole('switch')).toHaveTextContent('Yes')
    await userEvent.click(screen.getByRole('switch'))
    expect(onChange).toHaveBeenLastCalledWith(false)

    rerender(<Switch label="Accepting ambulances" checked={false} onChange={onChange} />)
    expect(screen.getByRole('switch')).toHaveTextContent('No')
    screen.getByRole('switch').focus()
    await userEvent.keyboard(' ')
    expect(onChange).toHaveBeenLastCalledWith(true)
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('does nothing while it is disabled', async () => {
    const onChange = vi.fn()
    render(<Switch label="Accepting ambulances" checked disabled onChange={onChange} />)
    await userEvent.click(screen.getByRole('switch'))
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('the softer buttons', () => {
  it('has a tinted style for a gentle action and a green one for a good one', () => {
    render(
      <>
        <Button variant="soft">Go there</Button>
        <Button variant="ok">We are ready</Button>
        <Button>Plain</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Go there' })).toHaveClass('bg-brand-tint', 'text-brand-strong')
    expect(screen.getByRole('button', { name: 'We are ready' })).toHaveClass('bg-ok-tint', 'text-ok')
    expect(screen.getByRole('button', { name: 'Plain' })).not.toHaveClass('bg-brand-tint')
  })

  it('is an ordinary button by default, so it never submits a form by accident', () => {
    render(
      <>
        <Button variant="soft">Go there</Button>
        <Button type="submit">Send</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Go there' })).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('type', 'submit')
  })
})
