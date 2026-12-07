/** The dispatch screen: the map and one side panel, the pills that choose what the panel shows, the hospitals for one patient, and the what-ifs on the map. */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CaseTabs } from './CaseTabs'
import { DemoCaption } from './DemoCaption'
import { DispatchView } from './DispatchView'
import { HospitalLineup } from './HospitalLineup'
import { TryIt } from './TryIt'
import { api } from '@/api/client'
import type { CaseOut, MetaOut } from '@/api/types'
import { useLive } from '@/store/live'
import { candidate, candidates, event, hospital, makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, override: vi.fn(), preview: vi.fn(), addIncident: vi.fn() } }
})
// The real map needs a browser; its own tests and the end-to-end tests cover it.
vi.mock('@/features/map/CityMap', () => ({ CityMap: () => <div data-testid="map" /> }))

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

const meta: MetaOut = {
  city: 'New Delhi',
  centre: [28.6139, 77.209],
  bounds: [28.56, 77.15, 28.67, 77.27],
  radius_m: 6000,
  categories: [{ key: 'cardiac', label: 'Suspected heart attack' }],
  presets: [{ key: 'heart_attack', label: 'Heart attack', description: '58-year-old man', patient }],
  acuity_labels: { 1: 'Immediate' },
  severity_source: 'model',
  forecaster: 'xgb',
  assistant: 'built-in',
  speeds: [0.25, 1],
  disclaimer: 'Prototype.',
}

/** One hospital's row in the line-up. */
function row(name: string): ReturnType<typeof within> {
  return within(screen.getByRole('listitem', { name }))
}

/** Puts these cases on screen with the first one open in the side panel. */
function follow(cases: CaseOut[]): void {
  const state = makeState({ cases })
  useLive.setState({ state, clock: state.clock, selectedCaseId: cases[0].id, composing: false })
}

function pills(): ReturnType<typeof within> {
  return within(screen.getByRole('group', { name: 'New emergency, or an ambulance already out' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  useLive.setState({ state: makeState() })
  mocked.preview.mockResolvedValue({ assessment: makeCase().assessment, needs: makeCase().needs, category_label: 'Suspected heart attack' })
})

describe('the hospitals lined up for one patient', () => {
  it('lists every hospital as a row, in the order they were scored', () => {
    render(<HospitalLineup item={makeCase()} />)
    const lineup = within(screen.getByRole('region', { name: 'Hospitals for C-001, best first' }))
    expect(lineup.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'Hospitals for C-001, best first',
      'Aarogya Institute',
      'Dhanvantari General',
      'Niramaya Multi-Speciality',
      'Shubham Family Hospital',
    ])
    // The key to the three colours of each bar.
    expect(lineup.getByText('Minutes until the right care begins:')).toBeInTheDocument()
    expect(lineup.getByText('drive')).toBeInTheDocument()
    expect(lineup.getByText('wait on arrival')).toBeInTheDocument()
    expect(lineup.getByText('transfer risk')).toBeInTheDocument()
    expect(lineup.queryByRole('img')).not.toBeInTheDocument() // rows of facts, no pictures
  })

  it('marks where the ambulance is going, with the score and what it is made of', () => {
    render(<HospitalLineup item={makeCase()} />)
    const going = row('Aarogya Institute')
    expect(going.getByText('1')).toHaveTextContent(/^Number 1$/)
    expect(going.getByText('14')).toBeInTheDocument()
    expect(going.getByText('min')).toBeInTheDocument()
    expect(going.getByText('11 drive, 3 wait, 0 transfer risk')).toBeInTheDocument()
    expect(going.getByText('Ambulance is heading here')).toBeInTheDocument()
    expect(going.queryByText('Best right now')).not.toBeInTheDocument() // being the destination already says so
    expect(going.queryByRole('button')).not.toBeInTheDocument()
  })

  it('draws every bar to the same scale: the slowest hospital that can treat the patient', () => {
    render(<HospitalLineup item={makeCase()} />)
    const parts = (name: string): string[] => {
      const bar = screen.getByRole('listitem', { name }).querySelector<HTMLElement>('[aria-hidden="true"].flex')
      return Array.from(bar?.children ?? []).map((part) => (part as HTMLElement).style.width)
    }
    // Niramaya takes longest, 21 minutes, so its bar is full: 15 drive, 5 wait, 1 risk.
    expect(parts('Niramaya Multi-Speciality').map(parseFloat).reduce((total, width) => total + width, 0)).toBeCloseTo(100)
    const [drive, wait, risk] = parts('Aarogya Institute').map(parseFloat)
    expect(drive).toBeCloseTo((11 / 21) * 100)
    expect(wait).toBeCloseTo((3 / 21) * 100)
    expect(risk).toBe(0)
    expect(parts('Shubham Family Hospital')).toEqual([]) // nothing to draw for a hospital that is ruled out
  })

  it('shows what the patient must have, free ICU beds and how full it will be', () => {
    render(<HospitalLineup item={makeCase()} />)
    const going = row('Aarogya Institute')
    expect(going.getByText('Cardiac cath lab').parentElement).toHaveClass('text-ok')
    expect(going.getByTitle('Free intensive-care beds')).toHaveTextContent('7 ICU')
    expect(going.getByTitle('How full the emergency department will be on arrival')).toHaveTextContent('119% full')
    // A free ICU bed is only a possibility for this patient, so it is not listed as a must.
    expect(going.queryByText('Free ICU bed')).not.toBeInTheDocument()
  })

  it('warns when a must-have service is out of action, or no ICU bed is free', () => {
    const broken = hospital({ capabilities: [{ key: 'cath_lab', label: 'Cardiac cath lab', available: false }] })
    useLive.setState({ state: makeState({ hospitals: [broken] }) })
    const full = [candidate({ is_destination: true, icu_free: 0 })]
    render(<HospitalLineup item={makeCase({ candidates: full })} />)
    expect(row('Aarogya Institute').getByText('Cardiac cath lab').parentElement).toHaveClass('text-danger')
    expect(row('Aarogya Institute').getByTitle('Free intensive-care beds')).toHaveClass('text-warn')
  })

  it('numbers the others and lets the crew send the ambulance to one of them instead', async () => {
    mocked.override.mockResolvedValue(makeCase({ overridden: true }))
    render(<HospitalLineup item={makeCase()} />)
    expect(row('Dhanvantari General').getByText('2')).toHaveTextContent(/^Number 2$/)
    expect(row('Dhanvantari General').getByText('18')).toBeInTheDocument()
    expect(row('Niramaya Multi-Speciality').getByText('3')).toBeInTheDocument()
    expect(row('Niramaya Multi-Speciality').getByText('15 drive, 5 wait, 1 transfer risk')).toBeInTheDocument()

    const instead = screen.getAllByRole('button', { name: /^Send here instead: / })
    expect(instead).toHaveLength(2) // not offered for the destination or a ruled-out hospital
    expect(instead[0]).toHaveTextContent('Send here instead')
    await userEvent.click(row('Dhanvantari General').getByRole('button', { name: 'Send here instead: Dhanvantari General' }))
    expect(mocked.override).toHaveBeenCalledWith('C-001', 'H06')
    expect(mocked.override).toHaveBeenCalledTimes(1)
  })

  it('puts a ruled-out hospital last with the reasons in place of a score, and offers nothing for it', () => {
    const out = candidate({
      hospital_id: 'H10',
      name: 'Shubham Family Hospital',
      rank: 4,
      feasible: false,
      excluded_because: ['No cardiac cath lab', 'Not accepting ambulances'],
      is_nearest: true,
    })
    render(<HospitalLineup item={makeCase({ candidates: [...candidates.slice(0, 3), out] })} />)
    const last = row('Shubham Family Hospital')
    expect(last.getByText('Ruled out')).toBeInTheDocument()
    expect(last.queryByText('4')).not.toBeInTheDocument() // no place in the ranking
    expect(last.getByText('Nearest')).toBeInTheDocument()
    const reasons = within(last.getByRole('list', { name: 'Why it is ruled out' })).getAllByRole('listitem')
    expect(reasons.map((reason) => reason.textContent)).toEqual(['No cardiac cath lab', 'Not accepting ambulances'])
    expect(last.queryByText('min')).not.toBeInTheDocument()
    expect(last.queryByText(/drive,/)).not.toBeInTheDocument()
    expect(last.getByTitle('Free intensive-care beds')).toHaveTextContent('7 ICU')
    expect(last.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says which hospital is best right now when the crew has chosen another', () => {
    const chosen = [candidate({ is_best: true }), candidate({ hospital_id: 'H06', name: 'Dhanvantari General', rank: 2, is_destination: true })]
    render(<HospitalLineup item={makeCase({ candidates: chosen, destination_id: 'H06', destination_name: 'Dhanvantari General', overridden: true })} />)
    expect(row('Aarogya Institute').getByText('Best right now')).toBeInTheDocument()
    expect(row('Aarogya Institute').getByRole('button', { name: 'Send here instead: Aarogya Institute' })).toBeInTheDocument()
    expect(row('Dhanvantari General').getByText('Ambulance is heading here')).toBeInTheDocument()
    expect(row('Dhanvantari General').queryByRole('button')).not.toBeInTheDocument()
  })

  it('offers no change of hospital once the ambulance has arrived', () => {
    render(<HospitalLineup item={makeCase({ status: 'arrived', minutes_to_arrival: 17 })} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(row('Dhanvantari General').getByText('2')).toBeInTheDocument()
    expect(row('Aarogya Institute').getByText('Ambulance is heading here')).toBeInTheDocument()
  })

  it('explains when the change of hospital is refused', async () => {
    mocked.override.mockRejectedValue(new Error('Dhanvantari General is not accepting ambulances.'))
    render(<HospitalLineup item={makeCase()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send here instead: Dhanvantari General' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'Dhanvantari General is not accepting ambulances.' })
  })

  it('copes with a patient no hospital can treat', () => {
    const none = candidates.map((item) => ({ ...item, feasible: false, is_destination: false, excluded_because: ['Not accepting ambulances'] }))
    render(<HospitalLineup item={makeCase({ candidates: none, fallback: true })} />)
    expect(screen.getAllByText('Ruled out')).toHaveLength(4)
    expect(screen.getAllByRole('list', { name: 'Why it is ruled out' })).toHaveLength(4)
    expect(screen.queryByText('Ambulance is heading here')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('still lists a hospital it has no details for', () => {
    useLive.setState({ state: makeState({ hospitals: [] }) })
    render(<HospitalLineup item={makeCase()} />)
    // With nothing known about its services, the must-have is shown as missing.
    expect(row('Aarogya Institute').getByText('Cardiac cath lab').parentElement).toHaveClass('text-danger')
  })
})

describe('the pills that choose what the side panel shows', () => {
  it('offers only a new emergency while no ambulance is out, and shows it as chosen', () => {
    useLive.setState({ composing: false }) // even if the form was put away earlier
    render(<CaseTabs />)
    const buttons = pills().getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAccessibleName('New emergency')
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true')
  })

  it('has one pill per ambulance, saying how urgent it is and how far it has got', () => {
    const cases = [
      makeCase({ id: 'C-003', status: 'in_care', minutes_to_care: 19, assessment: { ...makeCase().assessment, acuity: 3 } }),
      makeCase({ id: 'C-002', status: 'arrived', minutes_to_arrival: 12 }),
      makeCase(),
    ]
    useLive.setState({ state: makeState({ cases }), selectedCaseId: 'C-001', composing: false })
    render(<CaseTabs />)
    const [fresh, treated, waiting, moving] = pills().getAllByRole('button')
    expect(fresh).toHaveAccessibleName('New emergency')
    expect(fresh).toHaveAttribute('aria-pressed', 'false')
    expect(treated).toHaveAccessibleName(/^Urgency 3,\s*C-003\s*in care$/)
    expect(waiting).toHaveAccessibleName(/^Urgency 1,\s*C-002\s*arrived$/)
    expect(moving).toHaveAccessibleName(/^Urgency 1,\s*C-001\s*9 min$/)
    expect(moving).toHaveAttribute('title', 'Suspected heart attack, heading to Aarogya Institute')
    expect([treated, waiting, moving].map((pill) => pill.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true'])
  })

  it('opens the ambulance whose pill is pressed, and goes back to the form from New emergency', async () => {
    useLive.setState({ state: makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }), selectedCaseId: 'C-002', composing: false })
    render(<CaseTabs />)
    const fresh = pills().getByRole('button', { name: 'New emergency' })
    const first = pills().getByRole('button', { name: /C-001/ })
    const second = pills().getByRole('button', { name: /C-002/ })

    await userEvent.click(first)
    expect(useLive.getState()).toMatchObject({ selectedCaseId: 'C-001', composing: false })
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(second).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(fresh)
    expect(useLive.getState()).toMatchObject({ selectedCaseId: 'C-001', composing: true })
    expect(fresh).toHaveAttribute('aria-pressed', 'true')
    expect(first).toHaveAttribute('aria-pressed', 'false') // only one thing is ever open

    await userEvent.click(first)
    expect(useLive.getState().composing).toBe(false)
    expect(fresh).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('testing the system from the map', () => {
  function tryIt(): ReturnType<typeof within> {
    return within(screen.getByRole('group', { name: 'Test it: change something on the way' }))
  }

  it('offers four ways to change the world under the ambulance that is being followed', async () => {
    mocked.addIncident.mockImplementation(() => Promise.resolve(makeState({ cases: [makeCase()] })))
    follow([makeCase()])
    render(<TryIt />)
    expect(tryIt().getAllByRole('button').map((button: HTMLElement) => button.textContent)).toEqual([
      'Traffic jam',
      'Patient rush',
      'Fill ICU',
      'Close hospital',
    ])
    expect(tryIt().getByRole('button', { name: 'Traffic jam' })).toHaveAttribute('title', 'Block the road in front of the ambulance')

    // A jam is put in front of the ambulance; the rest happen at the hospital it is heading to.
    await userEvent.click(tryIt().getByRole('button', { name: 'Traffic jam' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'traffic_jam', case_id: 'C-001' })
    await userEvent.click(tryIt().getByRole('button', { name: 'Patient rush' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'er_surge', hospital_id: 'H01' })
    await userEvent.click(tryIt().getByRole('button', { name: 'Fill ICU' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'icu_full', hospital_id: 'H01' })
    await userEvent.click(tryIt().getByRole('button', { name: 'Close hospital' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'closure', hospital_id: 'H01' })
    expect(mocked.addIncident).toHaveBeenCalledTimes(4)
  })

  it('takes one change at a time, and shows the result as soon as the server answers', async () => {
    let answer: (state: ReturnType<typeof makeState>) => void = () => undefined
    mocked.addIncident.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    follow([makeCase()])
    render(<TryIt />)
    await userEvent.click(tryIt().getByRole('button', { name: 'Fill ICU' }))
    expect(tryIt().getAllByRole('button').every((button: HTMLButtonElement) => button.disabled)).toBe(true)

    const rerouted = makeState({ cases: [makeCase({ destination_id: 'H06', destination_name: 'Dhanvantari General' })] })
    await act(async () => answer(rerouted))
    expect(useLive.getState().state).toBe(rerouted)
    expect(tryIt().getAllByRole('button').some((button: HTMLButtonElement) => button.disabled)).toBe(false)

    await userEvent.click(tryIt().getByRole('button', { name: 'Close hospital' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'closure', hospital_id: 'H06' })
  })

  it('explains when a change is refused', async () => {
    mocked.addIncident.mockRejectedValue(new Error('That hospital is already closed.'))
    follow([makeCase()])
    render(<TryIt />)
    await userEvent.click(tryIt().getByRole('button', { name: 'Close hospital' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', title: "That didn't work", detail: 'That hospital is already closed.' })
  })

  it('offers nothing when no ambulance is followed, or once it is no longer on the road', () => {
    const { container, rerender } = render(<TryIt />)
    expect(container).toBeEmptyDOMElement()

    follow([makeCase({ status: 'arrived', minutes_to_arrival: 17 })])
    rerender(<TryIt />)
    expect(container).toBeEmptyDOMElement()

    follow([makeCase({ status: 'in_care', minutes_to_arrival: 17, minutes_to_care: 19 })])
    rerender(<TryIt />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the guided demo banner', () => {
  it('shows a step that has no headline or detail as it is', () => {
    const state = makeState({ events: [event({ id: 3, kind: 'demo', title: 'Guided demo finished', detail: '' })] })
    useLive.setState({ state, clock: state.clock })
    render(<DemoCaption />)
    expect(screen.getByRole('status')).toHaveTextContent(/^Guided demo finished$/)
  })

  it('keeps a headline that itself contains a colon whole', () => {
    const title = 'Guided demo, step 3 of 3: the destination can no longer treat this patient: rerouting'
    const state = makeState({ events: [event({ id: 3, kind: 'demo', title, detail: 'Watch the sign change.' })] })
    useLive.setState({ state, clock: state.clock })
    render(<DemoCaption />)
    expect(screen.getByText('The destination can no longer treat this patient: rerouting')).toBeInTheDocument()
    expect(screen.getByText('Guided demo, step 3 of 3')).toBeInTheDocument()
  })

  it('shows the newest commentary when there are several', () => {
    const events = [
      event({ id: 6, kind: 'demo', title: 'Guided demo, step 2 of 3: traffic jam ahead' }),
      event({ id: 5, kind: 'case', title: 'C-001 dispatched' }),
      event({ id: 4, kind: 'demo', title: 'Guided demo, step 1 of 3: a heart attack' }),
    ]
    const state = makeState({ events })
    useLive.setState({ state, clock: state.clock })
    render(<DemoCaption />)
    expect(screen.getByText('Traffic jam ahead')).toBeInTheDocument()
    expect(screen.queryByText('A heart attack')).not.toBeInTheDocument()
  })
})

describe('the dispatch screen', () => {
  function map(): ReturnType<typeof within> {
    return within(screen.getByRole('region', { name: 'Map' }))
  }

  /** The wrapper that keeps the form on the page but out of sight while a case is open. */
  function formHolder(): HTMLElement | null {
    return screen.getByRole('heading', { name: 'New emergency' }).closest('section')?.parentElement ?? null
  }

  it('is the map and one panel, which starts on the form for a new emergency', async () => {
    render(<DispatchView meta={meta} active />)
    expect(await screen.findByText('Immediate')).toBeInTheDocument() // the form's urgency estimate
    expect(map().getByTestId('map')).toBeInTheDocument()
    expect(map().getByRole('radiogroup', { name: 'Map style' })).toBeInTheDocument()
    expect(map().queryByRole('group', { name: /^Test it/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument() // no demo commentary

    const panel = within(screen.getByRole('complementary', { name: 'New emergency' }))
    expect(panel.getByRole('button', { name: 'New emergency' })).toHaveAttribute('aria-pressed', 'true')
    expect(panel.getByRole('heading', { name: 'New emergency' })).toBeInTheDocument()
    expect(formHolder()).not.toHaveClass('hidden')
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
  })

  it('gives the panel to the selected ambulance, with its what-ifs and the demo commentary over the map', async () => {
    const demo = event({ id: 2, kind: 'demo', title: 'Guided demo, step 1 of 3: a heart attack', detail: 'The nearest hospital has no cath lab.' })
    const state = makeState({ cases: [makeCase()], events: [demo] })
    useLive.setState({ state, clock: state.clock, selectedCaseId: 'C-001', composing: false })
    render(<DispatchView meta={meta} active />)
    await screen.findByText('Immediate')

    const panel = within(screen.getByRole('complementary', { name: 'The selected ambulance' }))
    expect(panel.getByRole('button', { name: /C-001/ })).toHaveAttribute('aria-pressed', 'true')
    expect(panel.getByRole('article', { name: 'Case C-001' })).toBeInTheDocument()
    expect(panel.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected', 'true')
    expect(formHolder()).toHaveClass('hidden')

    expect(map().getByRole('group', { name: 'Test it: change something on the way' })).toBeInTheDocument()
    expect(panel.queryByRole('button', { name: 'Traffic jam' })).not.toBeInTheDocument()
    expect(map().getByRole('status')).toHaveTextContent('A heart attack')
    expect(map().getByText('The nearest hospital has no cath lab.')).toBeInTheDocument()

    // The hospitals are no longer under the map: they are one of the panel's tabs.
    expect(screen.queryByRole('region', { name: /^Hospitals for/ })).not.toBeInTheDocument()
    await userEvent.click(panel.getByRole('tab', { name: 'Hospitals' }))
    expect(panel.getByRole('region', { name: 'Hospitals for C-001, best first' })).toBeInTheDocument()
  })

  it('swaps between the form and the ambulance without losing what was typed', async () => {
    follow([makeCase()])
    render(<DispatchView meta={meta} active />)
    await screen.findByText('Immediate')
    await userEvent.click(pills().getByRole('button', { name: 'New emergency' }))
    expect(screen.getByRole('complementary', { name: 'New emergency' })).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
    expect(formHolder()).not.toHaveClass('hidden')
    // The map keeps following the ambulance, so its what-ifs stay.
    expect(map().getByRole('group', { name: 'Test it: change something on the way' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Change age and vital signs' }))
    await userEvent.clear(screen.getByLabelText(/^Age/))
    await userEvent.type(screen.getByLabelText(/^Age/), '71')

    await userEvent.click(pills().getByRole('button', { name: /C-001/ }))
    expect(screen.getByRole('complementary', { name: 'The selected ambulance' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Case C-001' })).toBeInTheDocument()
    expect(formHolder()).toHaveClass('hidden')

    await userEvent.click(pills().getByRole('button', { name: 'New emergency' }))
    expect(screen.getByLabelText(/^Age/)).toHaveValue(71)
  })

  it('brings the form forward when a spot is marked on the map, and the new ambulance once it is sent', async () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    render(<DispatchView meta={meta} active />)
    await screen.findByText('Immediate')
    expect(screen.getByRole('complementary', { name: 'The selected ambulance' })).toBeInTheDocument()

    act(() => useLive.getState().setPin([28.6, 77.2]))
    expect(screen.getByRole('complementary', { name: 'New emergency' })).toBeInTheDocument()
    expect(screen.queryByRole('article')).not.toBeInTheDocument()

    act(() => useLive.getState().applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] })))
    expect(screen.getByRole('complementary', { name: 'The selected ambulance' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Case C-002' })).toBeInTheDocument()
  })

  it('falls back on the form when the open ambulance is gone', async () => {
    follow([makeCase()])
    render(<DispatchView meta={meta} active />)
    await screen.findByText('Immediate')
    act(() => useLive.setState({ selectedCaseId: null }))
    expect(screen.getByRole('complementary', { name: 'New emergency' })).toBeInTheDocument()
    expect(formHolder()).not.toHaveClass('hidden')
    expect(map().queryByRole('group', { name: /^Test it/ })).not.toBeInTheDocument()
  })

  it('shows the details of a hospital picked on the map, over the map', async () => {
    useLive.setState({ selectedHospitalId: 'H01' })
    render(<DispatchView meta={meta} active />)
    await screen.findByText('Immediate')
    expect(map().getByRole('complementary', { name: 'Aarogya Institute' })).toBeInTheDocument()
  })
})
