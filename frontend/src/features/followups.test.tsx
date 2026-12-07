/** Small behaviours that were got wrong once and fixed: each has a test so it stays fixed. */
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AlertsMenu } from '@/components/AlertsMenu'
import CrewView from '@/features/crew/CrewView'
import DeskView from '@/features/desk/DeskView'
import { lowerFirst } from '@/lib/format'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, roads: vi.fn(() => Promise.resolve({ major: [], medium: [], minor: [] })) } }
})
vi.mock('@/api/hooks', async (original) => {
  const actual = await original<typeof import('@/api/hooks')>()
  return { ...actual, useRoads: () => ({ data: { major: [], medium: [], minor: [] } }) }
})

const initialStore = useLive.getState()
const dhanvantari = hospital({ id: 'H06', name: 'Dhanvantari General', kind: 'general' })

function event(id: number, title: string): ReturnType<typeof makeState>['events'][number] {
  return { id, minute: 2490 + id, clock: 'Tue 17:31', kind: 'incident', tone: 'warn', title, detail: '', case_id: null, hospital_id: null }
}

beforeEach(() => {
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
})

describe('the hospital desk stays where it is', () => {
  it('does not follow the ambulance to another hospital once it has opened', () => {
    useLive.getState().applyState(makeState({ hospitals: [hospital(), dhanvantari], cases: [makeCase()] }))
    render(<DeskView />)
    const which = within(screen.getByRole('region', { name: 'Which hospital' }))
    expect(which.getByRole('heading', { name: 'Aarogya Institute' })).toBeInTheDocument()
    expect(useLive.getState().deskHospitalId).toBe('H01')

    // The ambulance is turned away and heads for the other hospital.
    const moved = makeCase({ destination_id: 'H06', destination_name: 'Dhanvantari General', declined_by: ['Aarogya Institute'] })
    act(() => {
      useLive.getState().applyState({ ...makeState({ hospitals: [hospital(), dhanvantari], cases: [moved] }), revision: 99 })
    })
    expect(which.getByRole('heading', { name: 'Aarogya Institute' })).toBeInTheDocument()
  })
})

describe('the alerts bell', () => {
  it('does not count as new something that arrived while the list was open', async () => {
    useLive.getState().applyState(makeState({ events: [] }))
    act(() => {
      useLive.getState().applyState({ ...makeState({ events: [event(1, 'Traffic jam')] }), revision: 50 })
    })
    render(<AlertsMenu />)
    await userEvent.click(screen.getByRole('button', { name: 'Alerts, 1 new' }))
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeInTheDocument()

    act(() => {
      useLive.getState().applyState({ ...makeState({ events: [event(2, 'Rush at Aarogya'), event(1, 'Traffic jam')] }), revision: 51 })
    })
    expect(screen.getByText('Rush at Aarogya')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new/ })).toBeNull()
  })
})

describe('the ambulance screen', () => {
  it('shows the newest trip when the selected one no longer exists', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    act(() => useLive.setState({ selectedCaseId: 'C-777' }))
    render(<CrewView />)
    expect(screen.queryByText('No ambulance is out yet')).toBeNull()
    expect(screen.getByRole('img', { name: /Route from the patient to Aarogya Institute/ })).toBeInTheDocument()
  })
})

describe('labels put into a sentence', () => {
  it('keeps the capitals of an abbreviation that comes first', () => {
    expect(lowerFirst('ICU bed')).toBe('ICU bed')
    expect(lowerFirst('Burn unit')).toBe('burn unit')
  })
})

describe('restarting the guided demo', () => {
  it('shows the new ambulance even if the form was open and the case number is reused', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    act(() => useLive.getState().setComposing(true))
    // The demo resets the world and creates a new C-001 in the same update.
    act(() => {
      useLive.getState().applyState({ ...makeState({ cases: [makeCase()] }), generation: 99, revision: 1 })
    })
    expect(useLive.getState().composing).toBe(false)
    expect(useLive.getState().selectedCaseId).toBe('C-001')
  })
})
