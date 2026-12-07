/** The Ambulance screen: what a crew would see for one trip, and what it can do from the road. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import CrewView from './CrewView'
import { MiniMap } from './MiniMap'
import { api } from '@/api/client'
import type { AmbulanceOut, CaseOut, DecisionOut } from '@/api/types'
import { handoverMessage } from '@/lib/handover'
import { useLive } from '@/store/live'
import { candidate, hospital, makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, roads: vi.fn(), startDemo: vi.fn(), addIncident: vi.fn(), override: vi.fn() } }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

function show(ui: ReactElement): ReturnType<typeof render> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function ambulance(overrides: Partial<AmbulanceOut> = {}): AmbulanceOut {
  return { id: 'C-001', kind: 'case', lat: 28.595, lon: 77.19, destination_id: 'H01', eta_min: 9, acuity: 1, ...overrides }
}

const reroute: DecisionOut = {
  minute: 2496,
  clock: 'Tue 17:36',
  kind: 'reroute',
  hospital_id: 'H01',
  hospital_name: 'Aarogya Institute',
  text: 'Rerouted to Aarogya Institute: the other hospital closed.',
}

/** Puts these cases on the road with the first one selected. */
function onTheRoad(cases: CaseOut[], ambulances: AmbulanceOut[] = []): void {
  const state = makeState({ cases, ambulances })
  useLive.setState({ state, clock: state.clock, ambulances, selectedCaseId: cases[0]?.id ?? null })
}

function card(name: string): ReturnType<typeof within> {
  return within(screen.getByRole('region', { name }))
}

beforeEach(() => {
  vi.clearAllMocks()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  mocked.roads.mockResolvedValue({ major: [], medium: [], minor: [] })
  mocked.addIncident.mockImplementation(() => Promise.resolve(makeState()))
  mocked.override.mockResolvedValue(makeCase({ overridden: true }))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('before any ambulance is out', () => {
  it('says what this screen will show, and offers the guided demo', async () => {
    mocked.startDemo.mockResolvedValue(makeCase())
    useLive.setState({ state: makeState(), view: 'crew' })
    show(<CrewView />)
    expect(screen.getByRole('heading', { name: 'No ambulance is out yet' })).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Run the guided demo' }))
    expect(mocked.startDemo).toHaveBeenCalledTimes(1)
    expect(useLive.getState().view).toBe('dispatch')
  })

  it('leads back to Dispatch to send one by hand', async () => {
    useLive.setState({ state: makeState(), view: 'crew' })
    show(<CrewView />)
    await userEvent.click(screen.getByRole('button', { name: 'Go to Dispatch' }))
    expect(useLive.getState().view).toBe('dispatch')
    expect(mocked.startDemo).not.toHaveBeenCalled()
  })
})

describe('the trip on screen', () => {
  it('counts the ambulances on the road and our patients at each stage', () => {
    const cases = [
      makeCase(),
      makeCase({ id: 'C-002', status: 'arrived', minutes_to_arrival: 12 }),
      makeCase({ id: 'C-003', status: 'in_care', minutes_to_care: 19 }),
      makeCase({ id: 'C-004', status: 'in_care', minutes_to_care: 25 }),
    ]
    onTheRoad(cases, [ambulance(), ambulance({ id: 'B-17', kind: 'background' }), ambulance({ id: 'B-04', kind: 'background' })])
    show(<CrewView />)
    const tile = (label: string): HTMLElement => screen.getByText(label).parentElement as HTMLElement
    expect(tile('Ambulances on the road, whole city')).toHaveTextContent(/3$/)
    expect(tile('Our patients waiting at a hospital')).toHaveTextContent(/1$/)
    expect(tile('Our patients in treatment')).toHaveTextContent(/2$/)
  })

  it('lets the crew pick which trip to look at, and says how far each has got', async () => {
    onTheRoad([
      makeCase(),
      makeCase({ id: 'C-002', status: 'arrived', minutes_to_arrival: 12, destination_name: 'Dhanvantari General', destination_id: 'H06' }),
      makeCase({ id: 'C-003', status: 'in_care', minutes_to_care: 19 }),
    ])
    show(<CrewView />)
    const trips = within(screen.getByRole('group', { name: 'Choose a trip' }))
    const [first, second, third] = trips.getAllByRole('button')
    expect(first).toHaveTextContent('C-001, suspected heart attack9 min')
    expect(second).toHaveTextContent('C-002, suspected heart attackarrived')
    expect(third).toHaveTextContent('C-003, suspected heart attackin treatment')
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(second).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(second)
    expect(useLive.getState().selectedCaseId).toBe('C-002')
    expect(second).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('img', { name: 'Route from the patient to Dhanvantari General' })).toBeInTheDocument()
  })

  it('shows where to go, the way there, what the hospital was told and each step of the trip', () => {
    onTheRoad([makeCase()], [ambulance()])
    show(<CrewView />)
    expect(screen.getByText('Take this patient to')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Route from the patient to Aarogya Institute' })).toBeInTheDocument()
    expect(screen.getByText(/The dotted line is the way to the nearest hospital, which was not chosen\./)).toBeInTheDocument()
    expect(card('Sent ahead to the hospital').getByText(handoverMessage(makeCase()))).toBeInTheDocument()
    expect(within(card('Trip status').getByRole('list', { name: 'Trip status' })).getAllByRole('listitem')).toHaveLength(6)
    expect(screen.getByRole('region', { name: 'From the road' })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('announces a reroute while the ambulance is still moving, and not after', () => {
    const decisions = [...makeCase().decisions, reroute]
    onTheRoad([makeCase({ decisions })])
    const { unmount } = show(<CrewView />)
    expect(screen.getByRole('status')).toHaveTextContent('Rerouted to Aarogya Institute: the other hospital closed.')
    unmount()

    onTheRoad([makeCase({ decisions, status: 'arrived', minutes_to_arrival: 17 })])
    show(<CrewView />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'From the road' })).not.toBeInTheDocument()
  })
})

describe('the message sent ahead', () => {
  it('says whether the hospital has answered yet', () => {
    onTheRoad([makeCase()])
    const { unmount } = show(<CrewView />)
    expect(card('Sent ahead to the hospital').getByText('Waiting for the hospital to confirm')).toBeInTheDocument()
    unmount()

    onTheRoad([makeCase({ hospital_ready: true })])
    const ready = show(<CrewView />)
    expect(card('Sent ahead to the hospital').getByText('Aarogya Institute is ready')).toBeInTheDocument()
    ready.unmount()

    onTheRoad([makeCase({ hospital_ready: true, status: 'arrived', minutes_to_arrival: 17 })])
    show(<CrewView />)
    expect(card('Sent ahead to the hospital').getByText('Patient handed over')).toBeInTheDocument()
    expect(screen.queryByText('Aarogya Institute is ready')).not.toBeInTheDocument()
  })

  it('copies the message for the crew to paste elsewhere, and says it has', async () => {
    const user = userEvent.setup()
    onTheRoad([makeCase()])
    show(<CrewView />)
    await user.click(screen.getByRole('button', { name: 'Copy message' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'good', title: 'Copied' })
    await expect(navigator.clipboard.readText()).resolves.toBe(handoverMessage(makeCase()))
  })

  it('says how to copy by hand when the browser will not allow it', async () => {
    const user = userEvent.setup()
    const refused = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Permission denied'))
    onTheRoad([makeCase()])
    show(<CrewView />)
    await user.click(screen.getByRole('button', { name: 'Copy message' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(refused).toHaveBeenCalledWith(handoverMessage(makeCase()))
    expect(useLive.getState().toasts[0]).toMatchObject({
      tone: 'error',
      title: "Couldn't copy",
      detail: 'Select the text and copy it by hand.',
    })
  })
})

describe('what the crew can do from the road', () => {
  it('reports a traffic jam ahead of this ambulance', async () => {
    onTheRoad([makeCase()])
    show(<CrewView />)
    await userEvent.click(screen.getByRole('button', { name: 'Report a traffic jam ahead' }))
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'traffic_jam', case_id: 'C-001' })
  })

  it('offers every other hospital that can treat the patient, best first, with its time to care', () => {
    onTheRoad([makeCase()])
    show(<CrewView />)
    const choice = screen.getByRole('combobox', { name: 'Go to a different hospital' })
    expect(within(choice).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Dhanvantari General (18 min to care)',
      'Niramaya Multi-Speciality (21 min to care)',
    ])
    expect(choice).toHaveValue('H06')
  })

  it('goes to the first alternative unless another is picked', async () => {
    onTheRoad([makeCase()])
    show(<CrewView />)
    await userEvent.click(screen.getByRole('button', { name: 'Go there' }))
    expect(mocked.override).toHaveBeenLastCalledWith('C-001', 'H06')

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Go to a different hospital' }), 'H08')
    await userEvent.click(screen.getByRole('button', { name: 'Go there' }))
    expect(mocked.override).toHaveBeenLastCalledWith('C-001', 'H08')
    expect(mocked.override).toHaveBeenCalledTimes(2)
  })

  it('says so when nowhere else can treat the patient', () => {
    onTheRoad([makeCase({ candidates: [candidate({ is_destination: true }), candidate({ hospital_id: 'H10', name: 'Shubham Family Hospital', feasible: false })] })])
    show(<CrewView />)
    expect(screen.getByText('No other hospital can treat this patient right now.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go there' })).not.toBeInTheDocument()
  })

  it('explains when the change of hospital is refused', async () => {
    mocked.override.mockRejectedValue(new Error('Dhanvantari General is not accepting ambulances.'))
    onTheRoad([makeCase()])
    show(<CrewView />)
    await userEvent.click(screen.getByRole('button', { name: 'Go there' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'Dhanvantari General is not accepting ambulances.' })
  })
})

describe('the route picture', () => {
  const dashed = (map: HTMLElement): Element | null => map.querySelector('path[stroke-dasharray]')
  const routeLine = (map: HTMLElement): Element | null => map.querySelector('path[stroke="var(--route)"]')
  const marker = (map: HTMLElement): Element | null => map.querySelector('circle[r="7.5"]')

  function picture(item: CaseOut): HTMLElement {
    show(<MiniMap item={item} />)
    return screen.getByRole('img', { name: `Route from the patient to ${item.destination_name}` })
  }

  it('draws the way to go, the nearer hospital passed over, the ambulance and the destination’s name', () => {
    useLive.setState({ state: makeState({ cases: [makeCase()] }) })
    const map = picture(makeCase())
    expect(routeLine(map)?.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+$/)
    expect(dashed(map)).not.toBeNull()
    expect(marker(map)).not.toBeNull()
    expect(within(map).getByText('Aarogya Institute')).toBeInTheDocument()
  })

  it('leaves out the road not taken when the nearest hospital is where the ambulance is going', () => {
    const baseline = { ...makeCase().baseline, nearest_is_choice: true }
    useLive.setState({ state: makeState() })
    expect(dashed(picture(makeCase({ baseline })))).toBeNull()
  })

  it('shows only where the patient was taken once the ambulance has arrived', () => {
    useLive.setState({ state: makeState() })
    const map = picture(makeCase({ status: 'arrived', minutes_to_arrival: 17, route: [] }))
    expect(routeLine(map)).toBeNull()
    expect(dashed(map)).toBeNull()
    expect(marker(map)).toBeNull()
    expect(within(map).getByText('Aarogya Institute')).toBeInTheDocument()
  })

  it('starts the line from where the ambulance is now, not where it was at the last full update', () => {
    useLive.setState({ state: makeState() })
    const first = picture(makeCase())
    const before = routeLine(first)?.getAttribute('d')

    act(() => useLive.setState({ ambulances: [ambulance({ lat: 28.6, lon: 77.2 })] }))
    const after = routeLine(screen.getByRole('img'))?.getAttribute('d')
    expect(after).not.toBe(before)
    expect(after?.match(/L/g)).toHaveLength(1) // one stretch of road left: from here to the hospital
  })

  it('draws the streets around the journey once they have loaded, and none from across the city', async () => {
    mocked.roads.mockResolvedValue({
      major: [
        [
          [28.596, 77.191],
          [28.605, 77.205],
        ],
        [
          [28.9, 77.9],
          [28.91, 77.91],
        ],
      ],
      medium: [
        [
          [28.6, 77.2],
          [28.602, 77.202],
        ],
      ],
      minor: [],
    })
    useLive.setState({ state: makeState() })
    const map = picture(makeCase())
    const major = map.querySelector('path[stroke="var(--road-major)"]')
    const medium = map.querySelector('path[stroke="var(--road-medium)"]')
    expect(major?.getAttribute('d')).toBe('')
    await waitFor(() => expect(major?.getAttribute('d')).not.toBe(''))
    expect(major?.getAttribute('d')?.match(/M/g)).toHaveLength(1) // the far-away street is left out
    expect(medium?.getAttribute('d')?.match(/M/g)).toHaveLength(1)
  })

  it('writes the destination’s name on whichever side of it has room', () => {
    const journey = (hospitalLon: number): CaseOut =>
      makeCase({
        origin: [28.59, 77.18],
        position: [28.59, 77.18],
        route: [
          [28.59, 77.18],
          [28.59, hospitalLon],
        ],
        baseline: { ...makeCase().baseline, route: [] },
      })
    // A destination at the eastern edge of the journey has its name to the left of it.
    useLive.setState({ state: makeState({ hospitals: [hospital({ lat: 28.59, lon: 77.26 })] }) })
    const east = show(<MiniMap item={journey(77.26)} />)
    expect(within(screen.getByRole('img')).getByText('Aarogya Institute')).toHaveAttribute('text-anchor', 'end')
    east.unmount()

    useLive.setState({ state: makeState({ hospitals: [hospital({ lat: 28.59, lon: 77.1 })] }) })
    show(<MiniMap item={journey(77.1)} />)
    expect(within(screen.getByRole('img')).getByText('Aarogya Institute')).toHaveAttribute('text-anchor', 'start')
  })

  it('still draws something sensible for a journey with no length at all', () => {
    useLive.setState({ state: makeState({ hospitals: [] }) })
    const item = makeCase({ origin: [28.6, 77.2], position: [28.6, 77.2], route: [], baseline: { ...makeCase().baseline, route: [] } })
    const map = picture(item)
    const start = map.querySelector('circle[r="6"]')
    expect(Number(start?.getAttribute('cx'))).toBeCloseTo(320)
    expect(Number(start?.getAttribute('cy'))).toBeCloseTo(150)
  })
})
