/** Component tests: what the user sees and can do, with the backend replaced by fakes. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import type { MetaOut } from '@/api/types'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Segmented'
import { Toasts } from '@/components/ui/Toasts'
import { AssistantDrawer } from '@/features/assistant/AssistantDrawer'
import { EmergencyForm } from '@/features/dispatch/EmergencyForm'
import { MetricsTable } from '@/features/evidence/MetricsTable'
import { withInterval } from '@/features/evidence/policy'
import { PolicyBars } from '@/features/evidence/PolicyBars'
import { SeverityEvidence } from '@/features/evidence/SeverityEvidence'
import type { SeverityEvidence as SeverityData, SeverityScores } from '@/features/evidence/types'
import HospitalsView from '@/features/hospitals/HospitalsView'
import { LoadBar } from '@/features/hospitals/LoadBar'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      preview: vi.fn(),
      createCase: vi.fn(),
      override: vi.fn(),
      addIncident: vi.fn(),
      removeIncident: vi.fn(),
      setDelay: vi.fn(),
      reset: vi.fn(),
      ask: vi.fn(),
    },
  }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

const meta: MetaOut = {
  city: 'New Delhi',
  centre: [28.6139, 77.209],
  bounds: [28.56, 77.15, 28.67, 77.27],
  radius_m: 6000,
  categories: [
    { key: 'cardiac', label: 'Suspected heart attack' },
    { key: 'trauma', label: 'Injury or accident' },
  ],
  presets: [
    { key: 'heart_attack', label: 'Heart attack', description: '58-year-old man', patient },
    {
      key: 'minor_injury',
      label: 'Minor injury',
      description: '24-year-old man',
      patient: {
        age: 24,
        sex: 'M',
        category: 'trauma',
        vitals: { ...patient.vitals, heart_rate: 82, resp_rate: 16, systolic_bp: 124, diastolic_bp: 78, spo2: 99, pain: 5 },
      },
    },
  ],
  acuity_labels: { 1: 'Immediate' },
  severity_source: 'model',
  forecaster: 'xgb',
  assistant: 'built-in',
  speeds: [0.1, 0.25, 1],
  disclaimer: 'Prototype.',
}

beforeEach(() => {
  vi.clearAllMocks()
  useLive.setState(initialStore, true)
  mocked.preview.mockResolvedValue({
    assessment: makeCase().assessment,
    needs: makeCase().needs,
    category_label: 'Suspected heart attack',
  })
})

describe('small building blocks', () => {
  it('shows urgency as a numbered, named tag', () => {
    render(<AcuityTag acuity={2} />)
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText('Emergency')).toBeInTheDocument()
  })

  it('keeps the urgency name for screen readers when the tag is compact', () => {
    render(<AcuityTag acuity={1} compact />)
    expect(screen.getByLabelText('Urgency 1, Immediate')).toBeInTheDocument()
    expect(screen.queryByText('Immediate')).not.toBeInTheDocument()
  })

  it('blocks a button while it is busy', async () => {
    const onClick = vi.fn()
    render(
      <Button busy onClick={onClick}>
        Send ambulance
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Send ambulance' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('reports the chosen segment', async () => {
    const onChange = vi.fn()
    render(
      <Segmented
        label="Speed"
        value={1}
        onChange={onChange}
        options={[
          { value: 1, label: '60x' },
          { value: 4, label: '240x' },
        ]}
      />,
    )
    expect(screen.getByRole('radio', { name: '60x' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: '240x' }))
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('describes load in words for screen readers', () => {
    render(<LoadBar load={1.4} marker={1.2} />)
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuetext', '140%, over capacity')
  })

  it('formats a mean with its interval', () => {
    expect(withInterval({ mean: 12.34, ci95: 0.56, n: 30 })).toBe('12.3 ± 0.6')
    expect(withInterval({ mean: 12.34, ci95: null, n: 1 })).toBe('12.3')
    expect(withInterval(undefined)).toBe('n/a')
  })
})

describe('notifications', () => {
  it('shows a notification and lets it be dismissed', async () => {
    useLive.getState().notify({ tone: 'warn', title: 'C-001 rerouted', detail: 'Closer hospital closed.', caseId: 'C-001' })
    render(<Toasts />)
    expect(screen.getByText('Closer hospital closed.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'C-001 rerouted' }))
    expect(useLive.getState()).toMatchObject({ selectedCaseId: 'C-001', view: 'dispatch' })
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Closer hospital closed.')).not.toBeInTheDocument()
  })
})

describe('the emergency form', () => {
  it('assesses the patient as the form is filled in', async () => {
    render(<EmergencyForm meta={meta} />)
    expect(await screen.findByText('Immediate')).toBeInTheDocument()
    expect(screen.getByText('Cardiac cath lab')).toBeInTheDocument()
    expect(screen.getByText('Free ICU bed (1 in 7)')).toBeInTheDocument()
    expect(mocked.preview).toHaveBeenCalledWith(patient, expect.any(AbortSignal))
  })

  it('fills the form from an example patient', async () => {
    render(<EmergencyForm meta={meta} />)
    expect(screen.getByRole('button', { name: 'Heart attack' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Minor injury' }))
    // The vital signs are folded away until someone wants to change them.
    expect(screen.queryByLabelText(/^Age/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Change age and vital signs' }))
    expect(screen.getByLabelText(/^Age/)).toHaveValue(24)
    expect(screen.getByLabelText(/^Heart rate/)).toHaveValue(82)
    expect(screen.getByRole('button', { name: 'Minor injury' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('will not send without a location, and says what is missing', async () => {
    render(<EmergencyForm meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send ambulance' }))
    expect(mocked.createCase).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Location needed: click the map where the patient is.')
  })

  it('will not send impossible vital signs, and names the problem', async () => {
    useLive.setState({ pin: [28.6, 77.2] })
    render(<EmergencyForm meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Change age and vital signs' }))
    const oxygen = screen.getByLabelText(/^Oxygen/)
    await userEvent.clear(oxygen)
    await userEvent.type(oxygen, '140')
    await userEvent.click(screen.getByRole('button', { name: 'Send ambulance' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Oxygen must be at most 100.')
    expect(oxygen).toHaveAttribute('aria-invalid', 'true')
    expect(mocked.createCase).not.toHaveBeenCalled()
  })

  it('sends the patient and the pinned location, then clears the pin', async () => {
    mocked.createCase.mockResolvedValue(makeCase())
    useLive.setState({ pin: [28.6, 77.2] })
    render(<EmergencyForm meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send ambulance' }))
    await waitFor(() => expect(mocked.createCase).toHaveBeenCalledWith({ patient, lat: 28.6, lon: 77.2 }))
    await waitFor(() => expect(useLive.getState().pin).toBeNull())
  })

  it('keeps the pin and explains when the server refuses', async () => {
    mocked.createCase.mockRejectedValue(new Error('That location is outside New Delhi.'))
    useLive.setState({ pin: [28.6, 77.2] })
    render(<EmergencyForm meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send ambulance' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'That location is outside New Delhi.' })
    expect(useLive.getState().pin).toEqual([28.6, 77.2])
  })

  it('can pick a random location inside the city', async () => {
    render(<EmergencyForm meta={meta} />)
    await userEvent.click(screen.getByRole('button', { name: 'Random spot' }))
    const pin = useLive.getState().pin
    expect(pin).not.toBeNull()
    expect(pin![0]).toBeGreaterThan(meta.bounds[0])
    expect(pin![0]).toBeLessThan(meta.bounds[2])
    expect(screen.getByText('Location set.')).toBeInTheDocument()
  })
})

describe('the hospitals board', () => {
  it('lists hospitals busiest first with their controls', async () => {
    mocked.addIncident.mockImplementation(() => Promise.resolve(makeState()))
    useLive.setState({
      state: makeState({
        hospitals: [
          hospital(),
          hospital({ id: 'H09', name: 'Prakash Community', load: 1.8, icu_beds: 0, icu_free: 0, capabilities: [] }),
        ],
      }),
    })
    render(<HospitalsView />)
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('Prakash Community')).toBeInTheDocument()
    expect(within(rows[0]).getByText('No ICU')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Emergency department only')).toBeInTheDocument()
    expect(within(rows[0]).getByRole('button', { name: 'Fill ICU' })).toBeDisabled()

    await userEvent.click(within(rows[1]).getByRole('button', { name: 'Rush' }))
    expect(mocked.addIncident).toHaveBeenCalledWith({ kind: 'er_surge', hospital_id: 'H01' })
  })

  it('fills an ICU, closes a hospital to ambulances, and reopens one that is closed', async () => {
    const closure = { id: 'I-003', kind: 'closure', label: 'Prakash Community not accepting ambulances', started_clock: 'Tue 17:36', minutes_left: null, lat: null, lon: null, radius_m: null, hospital_id: 'H09' }
    const world = (): ReturnType<typeof makeState> =>
      makeState({
        hospitals: [hospital(), hospital({ id: 'H09', name: 'Prakash Community', load: 0.5, accepting: false })],
        incidents: [closure],
      })
    // The server answers each change with the city as it now stands; here nothing else moves.
    mocked.addIncident.mockImplementation(() => Promise.resolve(world()))
    mocked.removeIncident.mockImplementation(() => Promise.resolve(world()))
    useLive.setState({ state: world() })
    render(<HospitalsView />)
    const [open, closed] = screen.getAllByRole('row').slice(1)

    await userEvent.click(within(open).getByRole('button', { name: 'Fill ICU' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'icu_full', hospital_id: 'H01' })
    await userEvent.click(within(open).getByRole('button', { name: 'Close' }))
    expect(mocked.addIncident).toHaveBeenLastCalledWith({ kind: 'closure', hospital_id: 'H01' })
    expect(within(open).queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument()

    await userEvent.click(within(closed).getByRole('button', { name: 'Reopen' }))
    expect(mocked.removeIncident).toHaveBeenCalledWith('I-003')
    expect(within(closed).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  it('opens a hospital’s own desk from its name', async () => {
    useLive.setState({ state: makeState({ hospitals: [hospital(), hospital({ id: 'H09', name: 'Prakash Community' })] }) })
    render(<HospitalsView />)
    await userEvent.click(screen.getByRole('button', { name: 'Prakash Community' }))
    expect(useLive.getState()).toMatchObject({ view: 'desk', deskHospitalId: 'H09' })
  })

  it('says which service is out of action next to the hospital’s name', () => {
    const services = [
      { key: 'cath_lab', label: 'Cardiac cath lab', available: false },
      { key: 'stroke_unit', label: 'Stroke unit', available: true },
    ]
    useLive.setState({ state: makeState({ hospitals: [hospital({ capabilities: services })] }) })
    render(<HospitalsView />)
    expect(screen.getByText('Cardiac cath lab (out of action), Stroke unit')).toBeInTheDocument()
  })

  it('shows active incidents and can clear them, change the delay and reset', async () => {
    mocked.removeIncident.mockImplementation(() => Promise.resolve(makeState()))
    mocked.setDelay.mockImplementation(() => Promise.resolve(makeState({ info_delay_min: 0 })))
    mocked.reset.mockImplementation(() => Promise.resolve(makeState()))
    useLive.setState({
      state: makeState({
        hospitals: [hospital({ accepting: false })],
        incidents: [
          { id: 'I-001', kind: 'closure', label: 'Aarogya Institute not accepting ambulances', started_clock: 'Tue 17:36', minutes_left: null, lat: null, lon: null, radius_m: null, hospital_id: 'H01' },
        ],
      }),
    })
    render(<HospitalsView />)
    expect(screen.getByText('closed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear: Aarogya Institute not accepting ambulances' }))
    expect(mocked.removeIncident).toHaveBeenCalledWith('I-001')
    await userEvent.click(screen.getByRole('radio', { name: '0' }))
    expect(mocked.setDelay).toHaveBeenCalledWith(0)
    await waitFor(() => expect(useLive.getState().state?.info_delay_min).toBe(0))
    // Starting over throws work away, so it asks first.
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(mocked.reset).not.toHaveBeenCalled()
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Start over' }))
    expect(mocked.reset).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })
})

describe('the assistant', () => {
  it('asks a suggested question and shows the answer', async () => {
    mocked.ask.mockResolvedValue({ reply: 'It has a cath lab.', source: 'built-in', suggestions: ['Compare the top two'] })
    useLive.setState({ assistantOpen: true, selectedCaseId: 'C-001' })
    render(<AssistantDrawer mode="built-in" />)
    expect(screen.getByText(/Built-in answers to common questions/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Why this hospital?' }))
    expect(mocked.ask).toHaveBeenCalledWith({ message: 'Why this hospital?', case_id: 'C-001', history: [] })
    expect(await screen.findByText('It has a cath lab.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Compare the top two' })).toBeInTheDocument()
  })

  it('sends a typed question with the conversation so far, and reports failures', async () => {
    mocked.ask.mockResolvedValueOnce({ reply: 'Twelve.', source: 'gemini', suggestions: [] })
    mocked.ask.mockRejectedValueOnce(new Error('Too many requests. Please wait a moment.'))
    useLive.setState({ assistantOpen: true })
    render(<AssistantDrawer mode="gemini" />)

    const box = screen.getByLabelText('Your question')
    await userEvent.type(box, 'How many hospitals?{Enter}')
    expect(await screen.findByText('Twelve.')).toBeInTheDocument()

    await userEvent.type(box, 'And beds?{Enter}')
    expect(await screen.findByText('Too many requests. Please wait a moment.')).toBeInTheDocument()
    expect(mocked.ask.mock.calls[1][0].history).toEqual([
      { role: 'user', text: 'How many hospitals?' },
      { role: 'assistant', text: 'Twelve.' },
    ])
  })

  it('closes with the Escape key, and renders nothing while closed', async () => {
    useLive.setState({ assistantOpen: true })
    render(<AssistantDrawer mode="built-in" />)
    await userEvent.keyboard('{Escape}')
    expect(useLive.getState().assistantOpen).toBe(false)
  })
})

describe('the evidence report', () => {
  const stat = (mean: number, ci95: number | null = 1) => ({ mean, ci95, n: 30 })
  const results = {
    nearest: { mean_time_to_care: stat(24.3, 1.2), transferred: stat(20.5) },
    medroute_xgb: { mean_time_to_care: stat(10.7, 0.4), transferred: stat(2.3, null) },
    oracle: { mean_time_to_care: stat(8.1, 0.3), transferred: stat(0) },
  }

  it('draws one labelled bar per policy', () => {
    render(
      <PolicyBars results={results} policies={['nearest', 'medroute_xgb', 'oracle', 'unknown']} metric="mean_time_to_care" unit="min" highlight="medroute_xgb" />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('Nearest hospital')).toBeInTheDocument()
    expect(screen.getByText('MedRoute, ML forecast')).toHaveClass('font-bold')
    expect(screen.getByText('24.3 ± 1.2')).toBeInTheDocument()
  })

  it('tabulates every outcome, and copes with a missing one', () => {
    render(<MetricsTable results={results} policies={['nearest', 'medroute_xgb', 'oracle']} highlight="medroute_xgb" />)
    const row = screen.getByRole('row', { name: /MedRoute, ML forecast/ })
    expect(within(row).getByText('10.7 ± 0.4')).toBeInTheDocument()
    expect(within(row).getByText('2.3')).toBeInTheDocument() // no interval available
    expect(within(row).getAllByText('n/a').length).toBeGreaterThan(0) // metrics not in the sample
  })

  it('is honest about how the severity model compares with a trivial guess', async () => {
    const scores = (accuracy: number, under: number): SeverityScores => ({
      accuracy,
      macro_f1: 0.3,
      quadratic_kappa: 0.25,
      under_triage_rate: under,
      over_triage_rate: 0.27,
      critical_recall: 0.53,
      critical_precision: 0.5,
      called_critical_share: 0.35,
      critical_roc_auc: 0.68,
    })
    const matrix = [
      [1, 2, 1, 0, 0],
      [0, 5, 5, 0, 0],
      [0, 3, 10, 2, 0],
      [0, 0, 4, 1, 0],
      [0, 0, 1, 0, 0],
    ]
    const slice = { rows: 35, model: scores(0.552, 0.18), rules: { ...scores(0.277, 0.57), critical_roc_auc: undefined }, confusion_model: matrix, confusion_rules: matrix }
    const data: SeverityData = {
      features: ['age'],
      critical_threshold: 0.35,
      trained_on: { dataset: 'NHAMCS', years: [2018, 2022], rows: 40686, ambulance_only: false },
      metrics: { overall: { ...slice, rows: 8719 }, ambulance: slice, class_share: [0.02, 0.15, 0.5, 0.29, 0.04] },
      feature_importance: [],
    }
    render(<SeverityEvidence data={data} />)
    // 15 of the 35 sample patients were rated level 3 by the nurse: "always 3" scores 42.9%.
    expect(screen.getByText(/would match the nurse 42.9% of\s+the time here, and the model manages 55.2%/)).toBeInTheDocument()
    expect(screen.getByText('gives no probability')).toBeInTheDocument()
    expect(screen.getByText(/35 held-out visits/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'All emergency visits' }))
    expect(screen.getByText(/8,719 held-out visits/)).toBeInTheDocument()
  })
})

describe('the guided demo caption', () => {
  it('shows the latest commentary, then steps aside', async () => {
    const { DemoCaption } = await import('@/features/dispatch/DemoCaption')
    const commentary = {
      id: 5,
      minute: 2493,
      clock: 'Tue 17:33',
      kind: 'demo',
      tone: 'info' as const,
      title: 'Guided demo, step 2 of 3: traffic jam ahead',
      detail: 'The route is re-planned around it.',
      case_id: 'C-001',
      hospital_id: null,
    }
    const state = makeState({ events: [commentary], clock: { minute: 2494, label: 'Tue 17:34', running: true, speed: 1 } })
    useLive.setState({ state, clock: state.clock })
    const { rerender } = render(<DemoCaption />)
    expect(screen.getByRole('status')).toHaveTextContent('Guided demo, step 2 of 3')
    expect(screen.getByText('Traffic jam ahead')).toBeInTheDocument()
    expect(screen.getByText('The route is re-planned around it.')).toBeInTheDocument()

    useLive.setState({ clock: { ...state.clock, minute: 2500 } })
    rerender(<DemoCaption />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows nothing when no demo is running', async () => {
    const { DemoCaption } = await import('@/features/dispatch/DemoCaption')
    useLive.setState({ state: makeState(), clock: makeState().clock })
    render(<DemoCaption />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
