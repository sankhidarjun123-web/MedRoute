/** Whole screens, with the backend replaced by fakes and the map by a placeholder. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import type { MetaOut } from '@/api/types'
import { App } from '@/App'
import { StartupScreen } from '@/components/StartupScreen'
import { HospitalCard } from '@/features/dispatch/HospitalCard'
import EvidenceView from '@/features/evidence/EvidenceView'
import type { Evidence, Experiments, ForecastScores, SeverityScores, Stat } from '@/features/evidence/types'
import LogView from '@/features/log/LogView'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      meta: vi.fn(),
      roads: vi.fn(),
      evidence: vi.fn(),
      log: vi.fn(),
      preview: vi.fn(),
      addIncident: vi.fn(),
    },
  }
})
// The live stream and the map need a real browser; the end-to-end tests cover them.
vi.mock('@/api/stream', () => ({ useLiveStream: () => undefined }))
vi.mock('@/features/map/CityMap', () => ({ CityMap: () => <div data-testid="map" /> }))

// Charts measure their container, which the test environment cannot do.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
)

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

function show(ui: ReactElement): ReturnType<typeof render> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  mocked.meta.mockResolvedValue(meta)
  mocked.preview.mockResolvedValue({
    assessment: makeCase().assessment,
    needs: makeCase().needs,
    category_label: 'Suspected heart attack',
  })
})

describe('starting up', () => {
  it('shows progress while the first data is on its way', () => {
    render(<StartupScreen failed={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('Starting the simulation…')
  })

  it('says how to start the server when it cannot be reached', () => {
    render(<StartupScreen failed />)
    expect(screen.getByRole('alert')).toHaveTextContent('Waiting for the MedRoute server')
    expect(screen.getByRole('alert')).toHaveTextContent('Start MedRoute')
  })

  it('waits on the start-up screen until both the city and the live state have arrived', async () => {
    show(<App />)
    expect(screen.getByRole('status')).toHaveTextContent('Starting the simulation…')
    await waitFor(() => expect(mocked.meta).toHaveBeenCalled())
    expect(screen.queryByRole('heading', { name: 'New emergency' })).not.toBeInTheDocument()

    const state = makeState()
    useLive.getState().applyState(state)
    expect(await screen.findByRole('heading', { name: 'New emergency' })).toBeInTheDocument()
    expect(screen.getByTestId('map')).toBeInTheDocument()
  })
})

describe('the whole app', () => {
  beforeEach(() => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
  })

  it('greets a first-time visitor with the explanation', async () => {
    useLive.setState({ welcomeOpen: true })
    show(<App />)
    expect(await screen.findByRole('dialog')).toHaveTextContent('The nearest hospital is not always the right one.')
  })

  it('opens the dispatch screen on the map and the ambulance already out, with the session total in the header', async () => {
    show(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Dispatch' })).toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('region', { name: 'Map' })).toBeInTheDocument()
    const panel = within(screen.getByRole('complementary', { name: 'The selected ambulance' }))
    expect(panel.getByRole('article', { name: 'Case C-001' })).toBeInTheDocument()
    // The session total sits in the page header now, not over the map.
    const total = screen.getByRole('group', { name: 'This session so far' })
    expect(total).toHaveTextContent('27 min sooner')
    expect(screen.getByRole('main')).not.toContainElement(total)

    // The hospitals for this patient are one tab away.
    expect(screen.queryByRole('heading', { name: /Hospitals for/ })).not.toBeInTheDocument()
    await userEvent.click(panel.getByRole('tab', { name: 'Hospitals' }))
    expect(panel.getByRole('heading', { name: 'Hospitals for C-001, best first' })).toBeInTheDocument()
  })

  it('swaps the panel to the new-emergency form on request, and back to the ambulance', async () => {
    show(<App />)
    await screen.findByRole('heading', { level: 1, name: 'Dispatch' })
    const pills = within(screen.getByRole('group', { name: 'New emergency, or an ambulance already out' }))
    await userEvent.click(pills.getByRole('button', { name: 'New emergency' }))
    expect(screen.getByRole('complementary', { name: 'New emergency' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Case C-001' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'No ambulance selected' })).not.toBeInTheDocument() // that empty state is gone

    await userEvent.click(pills.getByRole('button', { name: /C-001/ }))
    expect(screen.getByRole('complementary', { name: 'The selected ambulance' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Case C-001' })).toBeInTheDocument()
  })

  it('opens every other screen from the side menu and keeps the map alive underneath', async () => {
    mocked.log.mockResolvedValue({ total: 0, entries: [] })
    mocked.evidence.mockResolvedValue({ experiments: null, forecast: null, severity: null })
    mocked.roads.mockResolvedValue({ major: [], medium: [], minor: [] })
    show(<App />)
    const screens = within(await screen.findByRole('navigation', { name: 'Screens' }))
    const title = (): HTMLElement => screen.getByRole('heading', { level: 1 })
    // Each screen's code is fetched the first time it is opened, which can take a moment.
    const patient = { timeout: 10_000 }

    await userEvent.click(screens.getByRole('button', { name: 'Ambulance' }))
    expect(title()).toHaveTextContent('Ambulance')
    expect(await screen.findByRole('img', { name: 'Route from the patient to Aarogya Institute' }, patient)).toBeInTheDocument()
    expect(screen.getByTestId('map')).toBeInTheDocument()

    await userEvent.click(screens.getByRole('button', { name: 'Hospital desk' }))
    expect(title()).toHaveTextContent('Hospital desk')
    expect(await screen.findByRole('combobox', { name: 'Switch hospital' }, patient)).toHaveValue('H01')

    await userEvent.click(screens.getByRole('button', { name: 'All hospitals' }))
    expect(title()).toHaveTextContent('All hospitals')
    expect(await screen.findByRole('button', { name: 'Sort by load now' }, patient)).toBeInTheDocument()

    await userEvent.click(screens.getByRole('button', { name: 'Results' }))
    expect(title()).toHaveTextContent('Results')
    expect(await screen.findByRole('heading', { name: 'What this does not show' }, patient)).toBeInTheDocument()

    await userEvent.click(screens.getByRole('button', { name: 'History' }))
    expect(title()).toHaveTextContent('History')
    expect(await screen.findByText(/Nothing recorded yet/, {}, patient)).toBeInTheDocument()
    expect(screen.getByTestId('map')).toBeInTheDocument()
  }, 60_000)

  it('opens search with Ctrl+K and jumps to the screen that was typed', async () => {
    mocked.evidence.mockResolvedValue({ experiments: null, forecast: null, severity: null })
    show(<App />)
    await screen.findByRole('heading', { level: 1, name: 'Dispatch' })
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(screen.getByRole('combobox'), 'results{Enter}')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Results')
    expect(screen.queryByRole('dialog', { name: 'Search' })).not.toBeInTheDocument()
  })

  it('says so when the connection to the server is lost', async () => {
    useLive.setState({ connection: 'lost' })
    show(<App />)
    expect(await screen.findByText('Connection to the server lost. Reconnecting…')).toBeInTheDocument()
  })
})

describe('the hospital card on the map', () => {
  it('shows nothing until a hospital is picked, then its numbers and controls', async () => {
    mocked.addIncident.mockImplementation(() => Promise.resolve(makeState()))
    useLive.setState({ state: makeState({ hospitals: [hospital(), hospital({ id: 'H09', name: 'Prakash Community', kind: 'community', accepting: false, icu_beds: 0, capabilities: [] })] }) })
    const { container } = render(<HospitalCard />)
    expect(container).toBeEmptyDOMElement()

    useLive.getState().selectHospital('H01')
    const card = await screen.findByRole('complementary', { name: 'Aarogya Institute' })
    expect(within(card).getByText('Teaching hospital')).toBeInTheDocument()
    expect(within(card).getByText('7 of 30')).toBeInTheDocument()
    expect(within(card).getByText('1 ambulance')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Rush of patients' }))
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'er_surge', hospital_id: 'H01' })

    await userEvent.click(within(card).getByRole('button', { name: 'Close hospital details' }))
    expect(useLive.getState().selectedHospitalId).toBeNull()
  })

  it('leads on to that hospital’s own desk, putting the card away', async () => {
    useLive.setState({ state: makeState({ hospitals: [hospital()] }), selectedHospitalId: 'H01' })
    render(<HospitalCard />)
    await userEvent.click(screen.getByRole('button', { name: 'Open this hospital’s desk' }))
    expect(useLive.getState()).toMatchObject({ view: 'desk', deskHospitalId: 'H01', selectedHospitalId: null })
  })

  it('says which of its services is out of action', () => {
    const services = [{ key: 'cath_lab', label: 'Cardiac cath lab', available: false }]
    useLive.setState({ state: makeState({ hospitals: [hospital({ capabilities: services })] }), selectedHospitalId: 'H01' })
    render(<HospitalCard />)
    expect(screen.getByText('Cardiac cath lab (out of action)')).toBeInTheDocument()
  })

  it('makes it plain when a hospital is closed or has no ICU', async () => {
    useLive.setState({
      state: makeState({ hospitals: [hospital({ id: 'H09', name: 'Prakash Community', kind: 'community', accepting: false, icu_beds: 0, capabilities: [] })] }),
      selectedHospitalId: 'H09',
    })
    render(<HospitalCard />)
    expect(screen.getByText('Not accepting ambulances')).toBeInTheDocument()
    expect(screen.getByText('None')).toBeInTheDocument()
    expect(screen.getByText('Emergency department only')).toBeInTheDocument()
  })
})

describe('the history screen', () => {
  it('lists every recorded decision with its case and urgency', async () => {
    mocked.log.mockResolvedValue({
      total: 14,
      entries: [
        { id: 2, recorded_at: '2026-11-15T01:23:10Z', case_id: 'C-001', clock: 'Tue 17:36', kind: 'reroute', hospital_name: 'Dhanvantari General', category: 'cardiac', acuity: 1, text: 'Rerouted to Dhanvantari General.' },
        { id: 1, recorded_at: 'not a date', case_id: 'C-001', clock: 'Tue 17:30', kind: 'something_new', hospital_name: 'Aarogya Institute', category: 'cardiac', acuity: 1, text: 'Aarogya Institute: about 14 min.' },
      ],
    })
    show(<LogView />)
    expect(await screen.findByText('Showing 2 of 14 entries.')).toBeInTheDocument()
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('Rerouted')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Rerouted to Dhanvantari General.')).toBeInTheDocument()
    // An unreadable date and an unknown kind are shown as they came, not hidden.
    expect(within(rows[1]).getByText('not a date')).toBeInTheDocument()
    expect(within(rows[1]).getByText('something_new')).toBeInTheDocument()
  })

  it('explains a failure to load', async () => {
    mocked.log.mockRejectedValue(new Error('The server is not answering.'))
    show(<LogView />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is not answering.')
  })
})

describe('the results screen', () => {
  const stat = (mean: number | null, ci95: number | null = 0.4): Stat => ({ mean, ci95, n: 30 })
  const errors = (mae: number | null) => ({ mae, rmse: mae })
  const band = (label: string | undefined, xgb: number | null): ForecastScores => ({
    label,
    n: 1000,
    persistence: errors(0.109),
    seasonal: errors(0.102),
    xgb: errors(xgb),
  })
  const policies = ['nearest', 'nearest_capable', 'medroute_current', 'medroute_xgb', 'oracle']
  const outcomes = (time: number, critical: number, transfers: number) => ({
    mean_time_to_care: stat(time),
    p95_time_to_care: stat(time * 3),
    critical_within_target: stat(critical),
    transferred: stat(transfers),
    reroutes_per_100: stat(4),
  })
  const everyPolicy = () => ({
    nearest: outcomes(31.3, 40.5, 21.5),
    nearest_capable: outcomes(26.2, 89.7, 5.9),
    medroute_current: outcomes(11.7, 97.3, 1.8),
    medroute_xgb: outcomes(11.5, 97, 1.9),
    oracle: outcomes(9, 99.4, 0.1),
  })

  const experiments: Experiments = {
    meta: {
      generated_at: '2026-11-14T23:48:24+00:00',
      city: 'New Delhi',
      hospitals: 12,
      days_simulated: 3,
      days_measured: 2,
      seeds: 30,
      sweep_seeds: 10,
      cases_per_run: { normal: 824 },
      policies: policies.map((name) => ({ name, label: name })),
      scenarios: [
        { name: 'normal', label: 'Normal days' },
        { name: 'surge', label: 'Mass-casualty incident' },
      ],
      metrics: {},
      lower_is_better: {},
    },
    main: { normal: everyPolicy(), surge: everyPolicy() },
    versus_nearest: { normal: { medroute_xgb: { mean_time_to_care: stat(-19.8, 1.5) } } },
    sweeps: {
      info_delay: {
        title: 'How old the hospital reports are',
        policies: ['nearest_capable', 'medroute_current', 'medroute_xgb'],
        scenarios: ['normal'],
        variants: ['0 min', '30 min'],
        results: { normal: { '0 min': everyPolicy(), '30 min': everyPolicy() } },
      },
      reroute_rule: {
        title: 'When to change destination',
        policies: ['medroute_xgb'],
        scenarios: ['normal'],
        variants: ['never', 'threshold'],
        results: { normal: { never: everyPolicy(), threshold: everyPolicy() } },
      },
    },
  }
  const scores: SeverityScores = {
    accuracy: 0.55,
    macro_f1: 0.3,
    quadratic_kappa: 0.25,
    under_triage_rate: 0.18,
    over_triage_rate: 0.27,
    critical_recall: 0.53,
    critical_precision: 0.5,
    called_critical_share: 0.35,
    critical_roc_auc: 0.68,
  }
  const matrix = [
    [1, 2, 1, 0, 0],
    [0, 5, 5, 0, 0],
    [0, 3, 10, 2, 0],
    [0, 0, 4, 1, 0],
    [0, 0, 1, 0, 0],
  ]
  const slice = { rows: 35, model: scores, rules: scores, confusion_model: matrix, confusion_rules: matrix }
  const evidence: Evidence = {
    experiments,
    forecast: {
      generated_at: '2026-11-14T23:27:46+00:00',
      trained_on: {
        source: 'simulated history',
        city: 'New Delhi',
        runs: { train: 16, validation: 4, test: 6 },
        days_per_run: 8,
        moments: { train: 96000, validation: 24000, test: 36000 },
        trees: 138,
      },
      unit: 'load',
      metrics: {
        overall: band(undefined, 0.092),
        by_horizon: [band('5-15 min', 0.06), band('45-60 min', 0.12), band('unknown', null)],
        ambulances_inbound: band(undefined, 0.11),
      },
      feature_importance: [{ feature: 'load_now', share: 0.6 }],
    },
    severity: {
      features: ['age'],
      critical_threshold: 0.35,
      trained_on: { dataset: 'NHAMCS', years: [2018, 2022], rows: 40686, ambulance_only: false },
      metrics: { overall: slice, ambulance: slice, class_share: [0.02, 0.15, 0.5, 0.29, 0.04] },
      feature_importance: [{ feature: 'age', gain: 1 }],
    },
  }

  it('leads with the answer, then shows the working and the limits', async () => {
    mocked.evidence.mockResolvedValue(evidence)
    show(<EvidenceView />)
    expect(screen.getByText('Loading the results…')).toBeInTheDocument()

    expect(await screen.findByText('63%')).toBeInTheDocument()
    // The page title now lives in the header, so the report does not repeat it.
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(screen.getByText(/30 simulated runs for every policy and scenario/)).toHaveTextContent('about 824 ambulance calls')
    expect(screen.getByText(/11.5 minutes against 31.3 for the nearest hospital: 63%/)).toBeInTheDocument()
    expect(screen.getByText(/the difference is -19.8 ± 1.5 minutes/)).toBeInTheDocument()
    expect(screen.getByText('How old the hospital reports are')).toBeInTheDocument()
    expect(screen.getByText('When to change destination')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Is the load forecast better than a simple guess?' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Is the urgency estimate any good?' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'What this does not show' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Mass-casualty incident' }))
    expect(screen.getByRole('radio', { name: 'Mass-casualty incident' })).toBeChecked()
  })

  it('says how to produce any part that has not been generated', async () => {
    mocked.evidence.mockResolvedValue({ experiments: null, forecast: null, severity: null })
    show(<EvidenceView />)
    expect(await screen.findAllByText('These results have not been generated yet.')).toHaveLength(4)
    expect(screen.getAllByText('python -m experiments.run')).toHaveLength(2)
    expect(screen.getByText('python -m training.forecast.train')).toBeInTheDocument()
    expect(screen.queryByText('63%')).not.toBeInTheDocument()
  })

  it('offers to try again when the results cannot be loaded', async () => {
    mocked.evidence.mockRejectedValueOnce(new Error('The results could not be read.'))
    mocked.evidence.mockResolvedValueOnce({ experiments: null, forecast: null, severity: null })
    show(<EvidenceView />)
    expect(await screen.findByRole('alert')).toHaveTextContent('The results could not be read.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'What this does not show' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
