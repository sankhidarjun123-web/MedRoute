/** The decision panel: three tabs for one ambulance. The answer and the reasons, the other hospitals, and the trip. */
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DecisionPanel } from './DecisionPanel'
import { DestinationSign } from './DestinationSign'
import { Journey } from './Journey'
import { RaceCard } from './RaceCard'
import { TripStatus } from './TripStatus'
import { api } from '@/api/client'
import type { CaseOut, DecisionOut } from '@/api/types'
import { useLive } from '@/store/live'
import { makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, override: vi.fn() } }
})

const mocked = vi.mocked(api)

function tab(name: string): HTMLElement {
  return screen.getByRole('tab', { name })
}
const initialStore = useLive.getState()

function decision(overrides: Partial<DecisionOut>): DecisionOut {
  return { minute: 2496, clock: 'Tue 17:36', kind: 'reroute', hospital_id: 'H01', hospital_name: 'Aarogya Institute', text: '', ...overrides }
}

/** Puts these cases on screen with the first one selected, at a number of minutes after its call. */
function follow(cases: CaseOut[], minutesIn = 0): void {
  const state = makeState({ cases, clock: { minute: 2490 + minutesIn, label: 'Tue 17:30', running: true, speed: 0.25 } })
  useLive.setState({ state, clock: state.clock, selectedCaseId: cases[0].id })
}

beforeEach(() => {
  vi.clearAllMocks()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
})

describe('the destination sign', () => {
  it('shows the time to care and its three parts while driving', () => {
    render(<DestinationSign item={makeCase()} />)
    expect(screen.getByText('Take this patient to')).toBeInTheDocument()
    expect(screen.getByText('Aarogya Institute')).toBeInTheDocument()
    expect(screen.getByText('min to the right care')).toBeInTheDocument()
    expect(screen.getByText('11 min')).toBeInTheDocument()
    expect(screen.getByText('3 min')).toBeInTheDocument()
    expect(screen.getByText('0 min')).toBeInTheDocument()
  })

  it('says when the hospital has confirmed it is ready, but only while the ambulance is on its way', () => {
    const { rerender } = render(<DestinationSign item={makeCase()} />)
    expect(screen.queryByText('The hospital has confirmed it is ready')).not.toBeInTheDocument()

    rerender(<DestinationSign item={makeCase({ hospital_ready: true })} />)
    expect(screen.getByText('The hospital has confirmed it is ready')).toBeInTheDocument()

    rerender(<DestinationSign item={makeCase({ hospital_ready: true, status: 'arrived', minutes_to_arrival: 17 })} />)
    expect(screen.queryByText('The hospital has confirmed it is ready')).not.toBeInTheDocument()
  })

  it('reports the drive once the ambulance has arrived and is waiting', () => {
    render(<DestinationSign item={makeCase({ status: 'arrived', minutes_to_arrival: 17, route: [] })} />)
    expect(screen.getByText('Taken to')).toBeInTheDocument()
    expect(screen.getByText('min to arrive, now waiting')).toBeInTheDocument()
    expect(screen.getByText('17', { selector: '[aria-hidden]' })).toBeInTheDocument()
    expect(screen.queryByText('Wait on arrival')).not.toBeInTheDocument()
  })

  it('reports how long it really took once treatment has begun', () => {
    render(<DestinationSign item={makeCase({ status: 'in_care', minutes_to_arrival: 17, minutes_to_care: 19, route: [] })} />)
    expect(screen.getByText('Taken to')).toBeInTheDocument()
    expect(screen.getByText('min from call to treatment')).toBeInTheDocument()
    expect(screen.queryByText('Wait on arrival')).not.toBeInTheDocument()
  })

  it('says so plainly when no hospital met the requirements', () => {
    render(<DestinationSign item={makeCase({ fallback: true })} />)
    expect(screen.getByText('Closest emergency department')).toBeInTheDocument()
  })

  it('falls back on the drive time when the destination was not scored', () => {
    render(<DestinationSign item={makeCase({ candidates: [] })} />)
    expect(screen.getByText('9', { selector: '[aria-hidden]' })).toBeInTheDocument()
    expect(screen.queryByText('Drive')).not.toBeInTheDocument()
  })
})

describe('the race against the nearest hospital', () => {
  function card(): ReturnType<typeof within> {
    return within(screen.getByRole('region', { name: 'Compared with the nearest hospital' }))
  }

  it('says how much sooner, against which hospital, and why that one was passed over', () => {
    follow([makeCase()])
    render(<RaceCard item={makeCase()} />)
    expect(card().getByText('About 27 min sooner')).toBeInTheDocument()
    expect(card().getByText('than the nearest hospital')).toBeInTheDocument()
    expect(card().getByText('MedRoute: Aarogya Institute')).toBeInTheDocument()
    expect(card().getByText('On the road, 9 min from the hospital')).toBeInTheDocument()
    expect(card().getByText('Nearest-hospital rule: Shubham Family Hospital')).toBeInTheDocument()
    expect(card().getByText('Would still be driving to Shubham Family Hospital')).toBeInTheDocument()
    expect(card().getByText('no cardiac cath lab')).toBeInTheDocument()
  })

  it('plays the journey that never happens forward on the same clock', () => {
    follow([makeCase()], 10)
    render(<RaceCard item={makeCase()} />)
    expect(card().getByText(/Would be stuck at Shubham Family Hospital, which cannot treat this/)).toBeInTheDocument()

    act(() => useLive.getState().applyFrame({ clock: { minute: 2526, label: 'Tue 18:06', running: true, speed: 1 }, ambulances: [] }))
    expect(card().getByText('Would be on the road again, to a hospital that can treat this')).toBeInTheDocument()
    expect(card().queryByText('Would be in care')).not.toBeInTheDocument()

    act(() => useLive.getState().applyFrame({ clock: { minute: 2535, label: 'Tue 18:15', running: true, speed: 1 }, ambulances: [] }))
    expect(card().getByText('Would only now be starting treatment')).toBeInTheDocument()
    expect(card().getByText('Would be in care')).toBeInTheDocument()
  })

  it('has the nearest hospital waiting for a bay when it could have treated the patient', () => {
    const baseline = { ...makeCase().baseline, nearest_transfer: false, nearest_care_min: 20, saved_min: 6, why_not: [] }
    follow([makeCase({ baseline })], 8)
    render(<RaceCard item={makeCase({ baseline })} />)
    expect(card().getByText('About 6 min sooner')).toBeInTheDocument()
    expect(card().getByText('Would be at Shubham Family Hospital, waiting for a treatment bay')).toBeInTheDocument()
    expect(card().queryByText(/Why not the nearest/)).not.toBeInTheDocument()
  })

  it('says the patient is waiting once the ambulance has arrived', () => {
    const arrived = makeCase({ status: 'arrived', minutes_to_arrival: 12 })
    follow([arrived], 12)
    render(<RaceCard item={arrived} />)
    expect(card().getByText('At the hospital, waiting for a treatment bay')).toBeInTheDocument()
  })

  it('reports the real saving once treatment has started', () => {
    const treated = makeCase({ status: 'in_care', minutes_to_arrival: 17, minutes_to_care: 19 })
    follow([treated], 25)
    render(<RaceCard item={treated} />)
    // The nearest-hospital journey would have ended at 41 minutes; this one ended at 19.
    expect(card().getByText('About 22 min sooner')).toBeInTheDocument()
    expect(card().getByText('In treatment 19 min after the call')).toBeInTheDocument()
    expect(card().getByText('In care')).toBeInTheDocument()
  })

  it('does not claim a saving when the nearest hospital is the one chosen', () => {
    const baseline = { ...makeCase().baseline, nearest_id: 'H01', nearest_name: 'Aarogya Institute', nearest_is_choice: true, saved_min: 0, why_not: [], route: [] }
    follow([makeCase({ baseline })])
    render(<RaceCard item={makeCase({ baseline })} />)
    expect(screen.getByText('Here the nearest hospital is also the best one.')).toBeInTheDocument()
    expect(screen.queryByText(/sooner/)).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('never shows a negative saving', () => {
    const level = { ...makeCase().baseline, nearest_care_min: 14, saved_min: 0 }
    follow([makeCase({ baseline: level })])
    render(<RaceCard item={makeCase({ baseline: level })} />)
    expect(screen.getByText('No slower')).toBeInTheDocument()

    const worse = { ...makeCase().baseline, saved_min: -6 }
    render(<RaceCard item={makeCase({ id: 'C-002', baseline: worse })} />)
    expect(screen.getAllByText('No slower')).toHaveLength(2)
  })
})

describe('the trip status', () => {
  it('lists the six steps in order and says in words how far each has got', () => {
    render(<TripStatus item={makeCase()} />)
    const steps = within(screen.getByRole('list', { name: 'Trip status' })).getAllByRole('listitem')
    expect(steps).toHaveLength(6)
    expect(steps[0]).toHaveTextContent('Done: Emergency call17:30')
    expect(steps[1]).toHaveTextContent('Done: Hospital chosenAarogya Institute')
    expect(steps[2]).toHaveTextContent('Done: Hospital told who is comingSent. Waiting for the hospital to confirm')
    expect(steps[3]).toHaveTextContent('Happening now: On the way9 min to go')
    expect(steps[4]).toHaveTextContent('Still to come: Arrived at the hospital')
    expect(steps[5]).toHaveTextContent('Still to come: Treatment started')
  })

  it('ticks everything off once treatment has started', () => {
    render(<TripStatus item={makeCase({ status: 'in_care', arrived_clock: 'Tue 17:47', minutes_to_arrival: 17, minutes_to_care: 19 })} />)
    const steps = screen.getAllByRole('listitem')
    expect(steps.every((step) => step.textContent?.startsWith('Done: '))).toBe(true)
    expect(steps[5]).toHaveTextContent('Treatment started19 min after the call')
  })
})

describe('the decision log', () => {
  it('names every kind of decision in plain words, and shows an unknown kind as it came', () => {
    const kinds = ['dispatch', 'reroute', 'replan', 'override', 'ready', 'declined', 'arrival', 'care', 'something_new']
    render(<Journey decisions={kinds.map((kind, index) => decision({ kind, minute: 2490 + index, text: `What happened ${index}` }))} />)
    const entries = screen.getAllByRole('listitem')
    const labels = ['Sent', 'Rerouted', 'New route', 'Crew decision', 'Hospital ready', 'Turned away', 'Arrived', 'Treatment', 'something_new']
    labels.forEach((label, index) => {
      expect(within(entries[index]).getByText(label)).toBeInTheDocument()
      expect(within(entries[index]).getByText('17:36')).toBeInTheDocument()
      expect(within(entries[index]).getByText(`What happened ${index}`)).toBeInTheDocument()
    })
  })
})

describe('the decision panel', () => {
  it('shows nothing at all when no ambulance is selected', () => {
    useLive.setState({ state: makeState({ cases: [makeCase()] }), selectedCaseId: null })
    const { container } = render(<DecisionPanel />)
    expect(container).toBeEmptyDOMElement()
  })

  it('leads with who the patient is, where they are going and how much sooner', () => {
    follow([makeCase()])
    render(<DecisionPanel />)
    const panel = within(screen.getByRole('article', { name: 'Case C-001' }))
    expect(panel.getByRole('heading', { name: 'C-001, suspected heart attack' })).toBeInTheDocument()
    expect(panel.getByText(/58-year-old man. On the way, arriving in 9 min/)).toBeInTheDocument()
    const summary = within(panel.getByRole('tabpanel', { name: 'Summary' }))
    expect(summary.getByText('Take this patient to')).toBeInTheDocument()
    expect(summary.getByRole('region', { name: 'Compared with the nearest hospital' })).toHaveTextContent('About 27 min sooner')
    expect(summary.getByRole('heading', { name: 'Why this hospital' })).toBeInTheDocument()
    expect(panel.queryByRole('status')).not.toBeInTheDocument() // nothing has been rerouted
    // The other hospitals and the trip are each one click away, not on the first view.
    expect(panel.queryByRole('heading', { name: /^Hospitals for/ })).not.toBeInTheDocument()
    expect(panel.queryByRole('list', { name: 'Trip status' })).not.toBeInTheDocument()
  })

  it('splits one ambulance into three tabs and opens on the summary', () => {
    follow([makeCase()])
    render(<DecisionPanel />)
    const tabs = within(screen.getByRole('tablist', { name: 'About this ambulance' })).getAllByRole('tab')
    expect(tabs.map((item) => item.textContent)).toEqual(['Summary', 'Hospitals', 'Trip'])
    expect(tabs.map((item) => item.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    // Tab reaches the strip once; the arrow keys do the rest.
    expect(tabs.map((item) => item.tabIndex)).toEqual([0, -1, -1])
    expect(tabs.every((item) => item.getAttribute('aria-controls') === screen.getByRole('tabpanel').id)).toBe(true)
  })

  it('lines the hospitals up under the Hospitals tab, where the crew can overrule the choice', async () => {
    mocked.override.mockResolvedValue(makeCase({ overridden: true }))
    follow([makeCase()])
    render(<DecisionPanel />)
    await userEvent.click(tab('Hospitals'))
    expect(tab('Hospitals')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Summary')).toHaveAttribute('aria-selected', 'false')
    const hospitals = within(screen.getByRole('tabpanel', { name: 'Hospitals' }))
    expect(hospitals.getByRole('heading', { name: 'Hospitals for C-001, best first' })).toBeInTheDocument()
    expect(screen.queryByText('Take this patient to')).not.toBeInTheDocument()

    await userEvent.click(hospitals.getByRole('button', { name: 'Send here instead: Dhanvantari General' }))
    expect(mocked.override).toHaveBeenCalledWith('C-001', 'H06')
  })

  it('gives the reasons and the cautions, with the working on urgency one click away', async () => {
    follow([makeCase()])
    render(<DecisionPanel />)
    expect(screen.getByRole('heading', { name: 'Why this hospital' })).toBeInTheDocument()
    expect(screen.getByText('Has what this patient must have: cardiac cath lab.')).toBeInTheDocument()
    expect(screen.getByText(/chance none is left on arrival/)).toBeInTheDocument()
    expect(screen.queryByText(/Early-warning score/)).not.toBeInTheDocument()

    const more = screen.getByRole('button', { name: 'How urgent, and how we know' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Level 1 of 5 \(immediate\), estimated by the trained model/)).toHaveTextContent('Early-warning score (NEWS2): 9.')
    expect(screen.getByText(/Raised because: Early-warning score of 9/)).toBeInTheDocument()
    expect(screen.getByText('What weighed most in the model: type of emergency.')).toBeInTheDocument()

    await userEvent.click(more)
    expect(screen.queryByText(/Early-warning score/)).not.toBeInTheDocument()
  })

  it('says when the rules decided the urgency, when the model disagreed with them, and leaves the adult score out for a child', async () => {
    const byRules = makeCase({ assessment: { ...makeCase().assessment, source: 'rules', red_flags: [], factors: [] } })
    follow([byRules])
    const { unmount } = render(<DecisionPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'How urgent, and how we know' }))
    expect(screen.getByText(/estimated by the early-warning rules/)).toBeInTheDocument()
    expect(screen.queryByText(/Raised because/)).not.toBeInTheDocument()
    expect(screen.queryByText(/What weighed most/)).not.toBeInTheDocument()
    unmount()

    const child = makeCase({
      patient: { ...patient, age: 6 },
      assessment: { ...makeCase().assessment, acuity: 2, acuity_label: 'Emergency', rule_acuity: 3 },
      explanation: { ...makeCase().explanation, narrative: 'A short account of the choice.' },
    })
    follow([child])
    render(<DecisionPanel />)
    expect(screen.getByText('A short account of the choice.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'How urgent, and how we know' }))
    expect(screen.getByText(/Level 2 of 5 \(emergency\)/)).toHaveTextContent('The rules alone would have said level 3.')
    expect(screen.queryByText(/NEWS2/)).not.toBeInTheDocument()
  })

  it('announces a reroute with its reason, and says when the system is holding course', () => {
    const rerouted = makeCase({
      reroutes: 2,
      review: { reason: 'gain_too_small', better_id: 'H06', better_name: 'Dhanvantari General', gain_min: 2, threshold_min: 3 },
      decisions: [
        ...makeCase().decisions,
        decision({ minute: 2493, clock: 'Tue 17:33', text: 'Rerouted to Dhanvantari General: traffic.' }),
        decision({ kind: 'replan', minute: 2494, clock: 'Tue 17:34', text: 'Route re-planned for traffic.' }),
        decision({ text: 'Rerouted to Aarogya Institute: the other hospital closed.' }),
      ],
    })
    follow([rerouted])
    render(<DecisionPanel />)
    // Only the latest reroute is announced.
    expect(screen.getByRole('status')).toHaveTextContent('Rerouted to Aarogya Institute: the other hospital closed.')
    expect(screen.getByRole('status')).not.toHaveTextContent('traffic')
    expect(
      screen.getByText('Dhanvantari General now looks about 2 min faster. Staying on course: the gain is under the 3 min needed to change course.'),
    ).toBeInTheDocument()
  })

  it('holds course for a different reason when the ambulance is almost there', () => {
    const review = { reason: 'too_close_to_arrival', better_id: 'H06', better_name: 'Dhanvantari General', gain_min: 5, threshold_min: 3 }
    follow([makeCase({ review })])
    render(<DecisionPanel />)
    expect(screen.getByText(/Staying on course: the ambulance is almost there\./)).toBeInTheDocument()
  })

  it('shows the trip as steps under the Trip tab, with every decision in full beneath', async () => {
    const decisions = [...makeCase().decisions, decision({ text: 'Rerouted to Aarogya Institute: the other hospital closed.' })]
    follow([makeCase({ decisions })])
    render(<DecisionPanel />)
    expect(screen.queryByText('Sent')).not.toBeInTheDocument()

    await userEvent.click(tab('Trip'))
    const trip = within(screen.getByRole('tabpanel', { name: 'Trip' }))
    expect(within(trip.getByRole('list', { name: 'Trip status' })).getAllByRole('listitem')).toHaveLength(6)
    const log = within(trip.getByRole('region', { name: 'Every decision' }))
    expect(log.getByText('Kept so the choice can be checked afterwards.')).toBeInTheDocument()
    expect(log.getAllByRole('listitem')).toHaveLength(2)
    expect(log.getByText('Sent')).toBeInTheDocument()
    expect(log.getByText('Rerouted')).toBeInTheDocument()
    // The log is simply there: nothing to unfold first.
    expect(trip.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument() // the reroute banner belongs to the summary
  })

  it('moves between the tabs with the arrow keys, Home and End, taking the focus along', async () => {
    follow([makeCase()])
    render(<DecisionPanel />)
    const selected = (): string | null => screen.getByRole('tab', { selected: true }).textContent
    await userEvent.click(tab('Summary'))

    await userEvent.keyboard('{ArrowRight}')
    expect(selected()).toBe('Hospitals')
    expect(tab('Hospitals')).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: 'Hospitals' })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    expect(selected()).toBe('Trip')
    await userEvent.keyboard('{ArrowRight}') // off the end: round to the start
    expect(selected()).toBe('Summary')
    expect(tab('Summary')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}') // and off the start: round to the end
    expect(selected()).toBe('Trip')
    expect(tab('Trip')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(selected()).toBe('Hospitals')
    await userEvent.keyboard('{Home}')
    expect(selected()).toBe('Summary')
    await userEvent.keyboard('{End}')
    expect(selected()).toBe('Trip')
    expect(tab('Trip')).toHaveFocus()
    expect(screen.getAllByRole('tab').map((item) => item.tabIndex)).toEqual([-1, -1, 0])

    await userEvent.keyboard('{ArrowDown}a') // any other key is left alone
    expect(selected()).toBe('Trip')
  })

  it('opens each ambulance on its summary, with the details folded away again', async () => {
    follow([makeCase(), makeCase({ id: 'C-002' })])
    render(<DecisionPanel />)
    await userEvent.click(screen.getByRole('button', { name: 'How urgent, and how we know' }))
    await userEvent.click(tab('Trip'))
    expect(screen.getByText('Sent')).toBeInTheDocument()

    act(() => useLive.getState().selectCase('C-002'))
    expect(screen.getByRole('article', { name: 'Case C-002' })).toBeInTheDocument()
    expect(tab('Summary')).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Sent')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'How urgent, and how we know' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('stays on the tab that is open while the same ambulance is updated', async () => {
    follow([makeCase()])
    render(<DecisionPanel />)
    await userEvent.click(tab('Trip'))
    act(() => useLive.getState().applyState(makeState({ cases: [makeCase({ eta_min: 4 })] })))
    expect(tab('Trip')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/On the way, arriving in 4 min/)).toBeInTheDocument()
  })

  it('names the hospitals that turned the patient away, and says when the crew chose', () => {
    follow([makeCase({ declined_by: ['Dhanvantari General', 'Niramaya Multi-Speciality'], overridden: true })])
    render(<DecisionPanel />)
    expect(screen.getByText('Said it could not take this patient: Dhanvantari General, Niramaya Multi-Speciality.')).toBeInTheDocument()
    expect(screen.getByText(/The crew chose this hospital\./)).toBeInTheDocument()
  })

  it('leaves testing the system to the map, and drops the hold note once the ambulance has arrived', () => {
    const review = { reason: 'gain_too_small', better_id: 'H06', better_name: 'Dhanvantari General', gain_min: 2, threshold_min: 3 }
    follow([makeCase({ review })])
    const { unmount } = render(<DecisionPanel />)
    expect(screen.getByText(/Staying on course/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /^Test it/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Traffic jam' })).not.toBeInTheDocument()
    unmount()

    follow([makeCase({ status: 'arrived', arrived_clock: 'Tue 17:47', minutes_to_arrival: 17, route: [], review })])
    render(<DecisionPanel />)
    expect(screen.getByText(/Arrived 17:47, waiting for a treatment bay/)).toBeInTheDocument()
    expect(screen.queryByText(/Staying on course/)).not.toBeInTheDocument()
  })

  it('says how long treatment took to start', () => {
    follow([makeCase({ status: 'in_care', arrived_clock: 'Tue 17:47', minutes_to_arrival: 17, minutes_to_care: 19, route: [] })])
    render(<DecisionPanel />)
    expect(screen.getByText(/In treatment since 19 min after the call/)).toBeInTheDocument()
  })
})
