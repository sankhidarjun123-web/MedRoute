/** The Hospital desk: one hospital's side of the story, and what it can report back. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DeskStatus } from './DeskStatus'
import DeskView from './DeskView'
import { IncomingList } from './IncomingList'
import { api } from '@/api/client'
import type { AmbulanceOut, IncidentOut } from '@/api/types'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, handover: vi.fn(), addIncident: vi.fn(), removeIncident: vi.fn() } }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

const dhanvantari = hospital({ id: 'H06', name: 'Dhanvantari General', kind: 'general', inbound: 0 })

function ambulance(overrides: Partial<AmbulanceOut> = {}): AmbulanceOut {
  return { id: 'C-001', kind: 'case', lat: 28.595, lon: 77.19, destination_id: 'H01', eta_min: 9, acuity: 1, ...overrides }
}

function incident(overrides: Partial<IncidentOut>): IncidentOut {
  return {
    id: 'I-001',
    kind: 'closure',
    label: 'Aarogya Institute not accepting ambulances',
    started_clock: 'Tue 17:36',
    minutes_left: null,
    lat: null,
    lon: null,
    radius_m: null,
    hospital_id: 'H01',
    capability: null,
    ...overrides,
  }
}

/** The words and number of one headline tile, found by its label. */
function tile(label: string): HTMLElement {
  return screen.getByText(label).parentElement as HTMLElement
}

function world(overrides: Parameters<typeof makeState>[0] = {}): void {
  const state = makeState(overrides)
  useLive.setState({ state, clock: state.clock, ambulances: state.ambulances })
}

beforeEach(() => {
  vi.clearAllMocks()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  mocked.handover.mockResolvedValue(makeCase({ hospital_ready: true }))
  mocked.addIncident.mockImplementation(() => Promise.resolve(makeState()))
  mocked.removeIncident.mockImplementation(() => Promise.resolve(makeState()))
})

describe('choosing whose desk to sit at', () => {
  it('says so when no hospital has loaded yet', () => {
    world({ hospitals: [] })
    render(<DeskView />)
    expect(screen.getByText('No hospitals are loaded yet.')).toBeInTheDocument()
  })

  it('opens on the hospital an ambulance is heading to, so something is happening', () => {
    world({
      hospitals: [hospital(), dhanvantari],
      cases: [
        makeCase({ id: 'C-002', status: 'in_care', minutes_to_care: 19 }),
        makeCase({ destination_id: 'H06', destination_name: 'Dhanvantari General' }),
      ],
    })
    render(<DeskView />)
    const which = within(screen.getByRole('region', { name: 'Which hospital' }))
    expect(which.getByRole('heading', { name: 'Dhanvantari General' })).toBeInTheDocument()
    expect(which.getByText('General hospital')).toBeInTheDocument()
    expect(which.getByRole('combobox', { name: 'Switch hospital' })).toHaveValue('H06')
  })

  it('opens on the first hospital when no ambulance is out', () => {
    world({ hospitals: [hospital(), dhanvantari] })
    render(<DeskView />)
    expect(screen.getByRole('heading', { name: 'Aarogya Institute' })).toBeInTheDocument()
    expect(screen.getByText('Teaching hospital')).toBeInTheDocument()
  })

  it('opens the desk that was asked for, and switches to another from the picker', async () => {
    world({ hospitals: [hospital(), dhanvantari], cases: [makeCase()] })
    useLive.setState({ deskHospitalId: 'H06', view: 'desk' })
    render(<DeskView />)
    expect(screen.getByRole('heading', { name: 'Dhanvantari General' })).toBeInTheDocument()

    const picker = screen.getByRole('combobox', { name: 'Switch hospital' })
    expect(within(picker).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Aarogya Institute (1 on the way)',
      'Dhanvantari General',
    ])
    await userEvent.selectOptions(picker, 'H01')
    expect(useLive.getState()).toMatchObject({ deskHospitalId: 'H01', view: 'desk' })
    expect(screen.getByRole('heading', { name: 'Aarogya Institute' })).toBeInTheDocument()
  })

  it('falls back on a real hospital when the one asked for no longer exists', () => {
    world({ hospitals: [hospital()] })
    useLive.setState({ deskHospitalId: 'H99' })
    render(<DeskView />)
    expect(screen.getByRole('heading', { name: 'Aarogya Institute' })).toBeInTheDocument()
  })
})

describe('the desk at a glance', () => {
  it('says the hospital is accepting ambulances, or that it is not', () => {
    world({ hospitals: [hospital()] })
    const { unmount } = render(<DeskView />)
    const which = (): ReturnType<typeof within> => within(screen.getByRole('region', { name: 'Which hospital' }))
    expect(which().getByText('Accepting ambulances')).toBeInTheDocument()
    unmount()

    world({ hospitals: [hospital({ accepting: false })] })
    render(<DeskView />)
    expect(which().getByText('Not accepting ambulances')).toBeInTheDocument()
  })

  it('flags each service that is out of action', () => {
    const capabilities = [
      { key: 'cath_lab', label: 'Cardiac cath lab', available: false },
      { key: 'stroke_unit', label: 'Stroke unit', available: true },
    ]
    world({ hospitals: [hospital({ capabilities })] })
    render(<DeskView />)
    expect(screen.getByText('Cardiac cath lab out of action')).toBeInTheDocument()
    expect(screen.queryByText('Stroke unit out of action')).not.toBeInTheDocument()
  })

  it('gives the four numbers a desk needs: load, queue, ICU beds and ambulances coming', () => {
    world({ hospitals: [hospital()] })
    render(<DeskView />)
    expect(tile('Emergency department')).toHaveTextContent('117%full46 of 46 treatment bays in use')
    expect(tile('Waiting for a bay')).toHaveTextContent('8patients')
    expect(tile('ICU beds free')).toHaveTextContent('7of 30')
    expect(tile('Ambulances on the way')).toHaveTextContent('1')
  })

  it('finds the right words for one patient waiting and for a hospital with no ICU', () => {
    world({ hospitals: [hospital({ waiting: 1, icu_beds: 0, icu_free: 0, load: 0.4, occupied: 18, inbound: 0 })] })
    render(<DeskView />)
    expect(tile('Emergency department')).toHaveTextContent('40%quiet18 of 46 treatment bays in use')
    expect(tile('Waiting for a bay')).toHaveTextContent('1patient')
    expect(tile('Waiting for a bay')).not.toHaveTextContent('patients')
    expect(tile('ICU beds free')).toHaveTextContent('Noneno ICU here')
    expect(tile('Ambulances on the way')).toHaveTextContent('0')
  })

  it('lists the patients MedRoute has already brought here, and nobody else’s', () => {
    world({
      hospitals: [hospital(), dhanvantari],
      cases: [
        makeCase({ id: 'C-003', status: 'arrived', minutes_to_arrival: 12 }),
        makeCase({ id: 'C-002', status: 'in_care', minutes_to_care: 19 }),
        makeCase({ id: 'C-004', status: 'in_care', minutes_to_care: 30, destination_id: 'H06' }),
        makeCase({ id: 'C-001' }),
      ],
    })
    useLive.setState({ deskHospitalId: 'H01' })
    render(<DeskView />)
    const arrived = within(screen.getByRole('region', { name: 'Arrived from MedRoute' }))
    expect(arrived.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('C-003, suspected heart attackWaiting for a treatment bay'),
      expect.stringContaining('C-002, suspected heart attackIn treatment 19 min after the call'),
    ])
  })

  it('says when nobody has arrived yet', () => {
    world({ hospitals: [hospital()], cases: [makeCase()] })
    render(<DeskView />)
    expect(within(screen.getByRole('region', { name: 'Arrived from MedRoute' })).getByText('Nobody yet in this session.')).toBeInTheDocument()
  })
})

describe('who is on their way', () => {
  it('says so when no ambulance is heading here', () => {
    world({ cases: [makeCase({ destination_id: 'H06' })] })
    render(<IncomingList hospital={hospital()} />)
    const incoming = within(screen.getByRole('region', { name: 'On their way here' }))
    expect(incoming.getByText(/No ambulance is heading here right now\./)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'On their way here' }).closest('header')).toHaveTextContent(/0$/)
    expect(incoming.queryByRole('list')).not.toBeInTheDocument()
  })

  it('tells the team who is coming, how they are, what they need and when', () => {
    world({ cases: [makeCase()], ambulances: [ambulance({ eta_min: 4.4 })] })
    render(<IncomingList hospital={hospital()} />)
    const patient = within(within(screen.getByRole('list', { name: 'Patients sent by MedRoute' })).getByRole('listitem', { name: 'C-001, suspected heart attack' }))
    expect(patient.getByText('58-year-old man')).toBeInTheDocument()
    expect(patient.getByText('Immediate')).toBeInTheDocument()
    expect(patient.getByText('Heart rate 118, blood pressure 92/58, oxygen 91%, breathing 24 a minute.')).toBeInTheDocument()
    expect(patient.getByTitle('This patient must have this')).toHaveTextContent('Needs cardiac cath lab')
    expect(patient.getByTitle('Chance it is needed: 1 in 7')).toHaveTextContent('May need free ICU bed')
    // The live position is fresher than the last full update, so its arrival time wins.
    expect(patient.getByText('min away').parentElement).toHaveTextContent(/^4min away$/)
  })

  it('uses the last known arrival time when the ambulance is not in the live feed, and never says zero', () => {
    world({ cases: [makeCase({ eta_min: 0.2 })] })
    const { unmount } = render(<IncomingList hospital={hospital()} />)
    const eta = (): HTMLElement => within(screen.getByRole('listitem', { name: /C-001/ })).getByText('min away').parentElement as HTMLElement
    expect(eta()).toHaveTextContent(/^1min away$/)
    unmount()

    world({ cases: [makeCase({ needs: [] })] })
    render(<IncomingList hospital={hospital()} />)
    expect(eta()).toHaveTextContent(/^9min away$/)
    expect(screen.queryByText(/^Needs /)).not.toBeInTheDocument()
  })

  it('confirms the team is ready with one press', async () => {
    world({ cases: [makeCase()] })
    render(<IncomingList hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'We are ready' }))
    expect(mocked.handover).toHaveBeenCalledWith('C-001', 'H01', 'ready')
    expect(mocked.handover).toHaveBeenCalledTimes(1)
  })

  it('shows that the team is ready in place of the button once it has said so', () => {
    world({ cases: [makeCase({ hospital_ready: true })] })
    render(<IncomingList hospital={hospital()} />)
    expect(screen.getByText('Team is ready')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'We are ready' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cannot take this patient' })).toBeEnabled()
  })

  it('asks before turning a patient away, and does nothing if the answer is no', async () => {
    world({ cases: [makeCase()] })
    render(<IncomingList hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cannot take this patient' }))
    const question = screen.getByRole('alertdialog', { name: 'Turn C-001 away?' })
    expect(question).toHaveTextContent('Aarogya Institute will not be offered this patient again')
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(mocked.handover).not.toHaveBeenCalled()

    await userEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(mocked.handover).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Cannot take this patient' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(mocked.handover).not.toHaveBeenCalled()
  })

  it('turns the patient away once the answer is yes', async () => {
    mocked.handover.mockResolvedValue(makeCase({ destination_id: 'H06', declined_by: ['Aarogya Institute'] }))
    world({ cases: [makeCase()] })
    render(<IncomingList hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cannot take this patient' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Turn away' }))
    expect(mocked.handover).toHaveBeenCalledWith('C-001', 'H01', 'cannot_take')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(useLive.getState().toasts).toEqual([])
  })

  it('explains when the hospital’s answer is refused, and puts the question away', async () => {
    mocked.handover.mockRejectedValue(new Error('Aarogya Institute has already turned this patient away.'))
    world({ cases: [makeCase()] })
    render(<IncomingList hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cannot take this patient' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Turn away' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'Aarogya Institute has already turned this patient away.' })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('shows the patient on the dispatch map on request', async () => {
    world({ cases: [makeCase(), makeCase({ id: 'C-002' })] })
    useLive.setState({ view: 'desk', selectedCaseId: 'C-001' })
    render(<IncomingList hospital={hospital()} />)
    const second = within(screen.getByRole('listitem', { name: /C-002/ }))
    await userEvent.click(second.getByRole('button', { name: 'See on the map' }))
    expect(useLive.getState()).toMatchObject({ view: 'dispatch', selectedCaseId: 'C-002' })
  })

  it('lists the city’s other ambulances heading here, soonest first, and counts everyone', () => {
    world({
      cases: [makeCase(), makeCase({ id: 'C-002', destination_id: 'H06' }), makeCase({ id: 'C-003', status: 'arrived' })],
      ambulances: [
        ambulance(),
        ambulance({ id: 'B-17', kind: 'background', eta_min: 12, acuity: 3 }),
        ambulance({ id: 'B-04', kind: 'background', eta_min: 0.4, acuity: 5 }),
        ambulance({ id: 'B-09', kind: 'background', destination_id: 'H06', eta_min: 2 }),
      ],
    })
    render(<IncomingList hospital={hospital()} />)
    expect(screen.getByText('Other ambulances in the city')).toBeInTheDocument()
    const others = within(screen.getByRole('list', { name: 'Other ambulances' })).getAllByRole('listitem')
    expect(others.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Ambulance B-04 non-urgentunder 1 min'),
      expect.stringContaining('Ambulance B-17 urgent12 min'),
    ])
    expect(within(screen.getByRole('list', { name: 'Patients sent by MedRoute' })).getAllByRole('listitem', { name: /^C-/ })).toHaveLength(1)
    // The count in the corner of the card: one of ours and two others.
    expect(screen.getByRole('heading', { name: 'On their way here' }).closest('header')).toHaveTextContent(/3$/)
  })
})

describe('what the hospital reports about itself', () => {
  it('stops accepting ambulances when the switch is turned off', async () => {
    world()
    render(<DeskStatus hospital={hospital()} />)
    const accepting = screen.getByRole('switch', { name: 'Accepting ambulances' })
    expect(accepting).toBeChecked()
    expect(accepting).toHaveTextContent('Accepting')
    await userEvent.click(accepting)
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'closure', hospital_id: 'H01' })
    expect(mocked.removeIncident).not.toHaveBeenCalled()
  })

  it('accepts ambulances again by clearing its own closure, not another hospital’s', async () => {
    world({ incidents: [incident({ id: 'I-007', hospital_id: 'H06' }), incident({ id: 'I-008' })] })
    render(<DeskStatus hospital={hospital({ accepting: false })} />)
    const accepting = screen.getByRole('switch', { name: 'Accepting ambulances' })
    expect(accepting).not.toBeChecked()
    expect(accepting).toHaveTextContent('Not accepting')
    await userEvent.click(accepting)
    expect(mocked.removeIncident).toHaveBeenCalledWith('I-008')
    expect(mocked.addIncident).not.toHaveBeenCalled()
  })

  it('has a switch for each service, and reports one as out of action', async () => {
    const capabilities = [
      { key: 'cath_lab', label: 'Cardiac cath lab', available: true },
      { key: 'stroke_unit', label: 'Stroke unit', available: true },
    ]
    world()
    render(<DeskStatus hospital={hospital({ capabilities })} />)
    expect(screen.getAllByRole('switch').map((control) => control.getAttribute('aria-label'))).toEqual([
      'Accepting ambulances',
      'Cardiac cath lab',
      'Stroke unit',
    ])
    const stroke = screen.getByRole('switch', { name: 'Stroke unit' })
    expect(stroke).toBeChecked()
    expect(stroke).toHaveTextContent('Working')
    await userEvent.click(stroke)
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'outage', hospital_id: 'H01', capability: 'stroke_unit' })
    expect(mocked.addIncident).toHaveBeenCalledTimes(1)
  })

  it('puts a service back in action by clearing the outage for that service only', async () => {
    const capabilities = [
      { key: 'cath_lab', label: 'Cardiac cath lab', available: false },
      { key: 'stroke_unit', label: 'Stroke unit', available: false },
    ]
    world({
      incidents: [
        incident({ id: 'I-002', kind: 'outage', capability: 'stroke_unit', label: 'Stroke unit out of action' }),
        incident({ id: 'I-003', kind: 'outage', capability: 'cath_lab', label: 'Cardiac cath lab out of action' }),
        incident({ id: 'I-004', kind: 'outage', capability: 'cath_lab', hospital_id: 'H06' }),
      ],
    })
    render(<DeskStatus hospital={hospital({ capabilities })} />)
    const cathLab = screen.getByRole('switch', { name: 'Cardiac cath lab' })
    expect(cathLab).not.toBeChecked()
    expect(cathLab).toHaveTextContent('Out of action')
    await userEvent.click(cathLab)
    expect(mocked.removeIncident).toHaveBeenCalledWith('I-003')
    expect(mocked.removeIncident).toHaveBeenCalledTimes(1)
    expect(mocked.addIncident).not.toHaveBeenCalled()
  })

  it('says so when the hospital has no specialist services to switch', () => {
    world()
    render(<DeskStatus hospital={hospital({ capabilities: [] })} />)
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    expect(screen.getByText('This is an emergency department only, with no specialist services.')).toBeInTheDocument()
  })

  it('reports a rush of patients and a full ICU', async () => {
    world()
    render(<DeskStatus hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Report a rush of patients' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'er_surge', hospital_id: 'H01' })
    await userEvent.click(screen.getByRole('button', { name: 'Report the ICU as full' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'icu_full', hospital_id: 'H01' })
  })

  it('cannot report an ICU as full when none of its beds is free, and says why when there is no ICU', () => {
    world()
    const { rerender } = render(<DeskStatus hospital={hospital({ icu_free: 0 })} />)
    expect(screen.getByRole('button', { name: 'Report the ICU as full' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Report the ICU as full' })).toHaveAttribute('title', 'Every remaining ICU bed is taken')

    rerender(<DeskStatus hospital={hospital({ icu_free: 0, icu_beds: 0 })} />)
    expect(screen.getByRole('button', { name: 'Report the ICU as full' })).toHaveAttribute('title', 'This hospital has no ICU')
  })

  it('applies the new state of the city as soon as the server answers', async () => {
    world()
    const closed = makeState({ hospitals: [hospital({ accepting: false })], incidents: [incident({})] })
    mocked.addIncident.mockResolvedValue(closed)
    render(<DeskStatus hospital={hospital()} />)
    await userEvent.click(screen.getByRole('switch', { name: 'Accepting ambulances' }))
    await waitFor(() => expect(useLive.getState().state).toBe(closed))
  })

  it('explains a report the server refuses', async () => {
    mocked.addIncident.mockRejectedValue(new Error('No such hospital.'))
    world()
    render(<DeskStatus hospital={hospital()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Report a rush of patients' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', title: "That didn't work", detail: 'No such hospital.' })
  })

  it('forecasts the next half hour in words: busier, easing off or steady', () => {
    world()
    const { rerender } = render(<DeskStatus hospital={hospital({ reported_load: 1.2, forecast_load: 1.4 })} />)
    expect(screen.getByText('Forecast for 30 minutes from now')).toBeInTheDocument()
    expect(screen.getByText(/140% full/)).toHaveTextContent('getting busier')
    expect(screen.getByRole('img', { name: 'Load over the past hour at Aarogya Institute' })).toBeInTheDocument()

    rerender(<DeskStatus hospital={hospital({ reported_load: 1.2, forecast_load: 0.9 })} />)
    expect(screen.getByText(/90% full/)).toHaveTextContent('easing off')

    rerender(<DeskStatus hospital={hospital({ reported_load: 1.2, forecast_load: 1.21 })} />)
    expect(screen.getByText(/121% full/)).toHaveTextContent('holding steady')
  })
})

describe('the whole desk together', () => {
  it('puts the incoming patients, those who have arrived and the hospital’s own report on one screen', async () => {
    world({ hospitals: [hospital()], cases: [makeCase()], ambulances: [ambulance()] })
    render(<DeskView />)
    expect(screen.getByRole('region', { name: 'On their way here' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Arrived from MedRoute' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'What this hospital reports' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'We are ready' }))
    expect(mocked.handover).toHaveBeenCalledWith('C-001', 'H01', 'ready')
    await userEvent.click(screen.getByRole('switch', { name: 'Cardiac cath lab' }))
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'outage', hospital_id: 'H01', capability: 'cath_lab' })
  })
})
