import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCases, useElapsed, useEvents, useHospitals, useIncidents, useLive, useSelectedCase } from './live'
import { event, makeCase, makeState } from '@/test/fixtures'

const initial = useLive.getState()

beforeEach(() => {
  useLive.setState(initial, true)
})

describe('the live store', () => {
  it('takes the first state without raising old events as notifications', () => {
    useLive.getState().applyState(makeState({ events: [event({ id: 4, kind: 'reroute', title: 'Old news' })] }))
    const store = useLive.getState()
    expect(store.state?.clock.label).toBe('Tue 17:30')
    expect(store.toasts).toEqual([])
    expect(store.lastEventId).toBe(4)
  })

  it('notifies about new events that matter, oldest first', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    applyState(
      makeState({
        events: [
          event({ id: 4, kind: 'reroute', tone: 'warn', title: 'C-001 rerouted', case_id: 'C-001' }),
          event({ id: 3, kind: 'incident', tone: 'warn', title: 'Traffic jam' }),
          event({ id: 2, kind: 'case', title: 'C-001 dispatched' }), // routine: no notification
          event({ id: 1 }),
        ],
      }),
    )
    const { toasts } = useLive.getState()
    expect(toasts.map((toast) => toast.title)).toEqual(['Traffic jam', 'C-001 rerouted'])
    expect(toasts[1]).toMatchObject({ tone: 'warn', caseId: 'C-001' })
  })

  it('leaves the guided demo commentary to its own caption', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    applyState(makeState({ events: [event({ id: 2, kind: 'demo', title: 'Guided demo, step 1 of 3' }), event()] }))
    expect(useLive.getState().toasts).toEqual([])
  })

  it('does not repeat a notification when the same state arrives twice', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    const state = makeState({ events: [event({ id: 2, kind: 'arrival', title: 'Arrived' }), event()] })
    applyState(state)
    applyState(state)
    expect(useLive.getState().toasts).toHaveLength(1)
  })

  it('keeps at most two notifications', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    applyState(
      makeState({
        events: [7, 6, 5, 4, 3, 2].map((id) => event({ id, kind: 'incident', title: `Incident ${id}` })),
      }),
    )
    expect(useLive.getState().toasts.map((toast) => toast.title)).toEqual(['Incident 6', 'Incident 7'])
  })

  it('still notifies after a reset restarts the event numbering', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ events: [event({ id: 30 })] }))
    applyState(
      makeState({ generation: 2, events: [event({ id: 2, kind: 'reroute', title: 'C-001 rerouted' }), event()] }),
    )
    expect(useLive.getState().toasts.map((toast) => toast.title)).toEqual(['C-001 rerouted'])
    expect(useLive.getState().lastEventId).toBe(2)
  })

  it('ignores a reply that is older than what is already on screen', () => {
    // A request is answered with revision 1, but the stream delivers revision 2 first.
    const reply = makeState({ events: [event({ id: 1 })] })
    const fromStream = makeState({
      cases: [makeCase()],
      events: [event({ id: 2, kind: 'reroute', title: 'C-001 rerouted' }), event({ id: 1 })],
    })
    const { applyState } = useLive.getState()
    applyState(makeState({ revision: 0 }))
    applyState(fromStream)
    applyState(reply)

    const store = useLive.getState()
    expect(store.state).toBe(fromStream)
    expect(store.selectedCaseId).toBe('C-001')
    expect(store.toasts.map((toast) => toast.title)).toEqual(['C-001 rerouted'])
    expect(store.lastEventId).toBe(2)
  })

  it('accepts a lower revision when the simulation has been reset', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ generation: 1, revision: 500, cases: [makeCase()] }))
    const afterReset = makeState({ generation: 2, revision: 501 })
    applyState(afterReset)
    expect(useLive.getState().state).toBe(afterReset)
    expect(useLive.getState().selectedCaseId).toBeNull()
  })

  it('selects a newly created case, and keeps the selection otherwise', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    expect(useLive.getState().selectedCaseId).toBeNull()

    applyState(makeState({ cases: [makeCase()] }))
    expect(useLive.getState().selectedCaseId).toBe('C-001')

    applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    expect(useLive.getState().selectedCaseId).toBe('C-002')

    useLive.getState().selectCase('C-001')
    applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    expect(useLive.getState().selectedCaseId).toBe('C-001')
  })

  it('selects the newest case on first load, and none once the cases are gone', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    expect(useLive.getState().selectedCaseId).toBe('C-002')
    applyState(makeState())
    expect(useLive.getState().selectedCaseId).toBeNull()
  })

  it('updates the clock and ambulances from a frame without touching the rest', () => {
    const { applyState, applyFrame } = useLive.getState()
    applyState(makeState())
    applyFrame({
      clock: { minute: 2490.5, label: 'Tue 17:30', running: true, speed: 1 },
      ambulances: [{ id: 'C-001', kind: 'case', lat: 28.6, lon: 77.2, destination_id: 'H01', eta_min: 4, acuity: 1 }],
    })
    const store = useLive.getState()
    expect(store.clock?.speed).toBe(1)
    expect(store.ambulances).toHaveLength(1)
    expect(store.state?.clock.speed).toBe(0.25)
  })

  it('adds and dismisses its own notifications', () => {
    useLive.getState().notify({ tone: 'error', title: "That didn't work", detail: 'No such hospital.' })
    const [toast] = useLive.getState().toasts
    expect(toast).toMatchObject({ tone: 'error', caseId: null })
    useLive.getState().dismissToast(toast.id)
    expect(useLive.getState().toasts).toEqual([])
  })

  it('remembers simple interface choices', () => {
    const store = useLive.getState()
    store.setView('evidence')
    store.setPin([28.6, 77.2])
    store.setAssistantOpen(true)
    store.selectHospital('H01')
    store.setConnection('lost')
    store.setMapStyle('clean')
    expect(useLive.getState()).toMatchObject({
      view: 'evidence',
      pin: [28.6, 77.2],
      assistantOpen: true,
      selectedHospitalId: 'H01',
      connection: 'lost',
      mapStyle: 'clean',
    })
  })

  it('opens on the detailed map, which needs the internet', () => {
    expect(useLive.getState().mapStyle).toBe('streets')
  })

  it('counts each request to show the whole journey on the map again', () => {
    expect(useLive.getState().mapFocus).toBe(0)
    useLive.getState().refocusMap()
    useLive.getState().refocusMap()
    expect(useLive.getState().mapFocus).toBe(2)
  })
})

describe('what the side panel shows: the new-emergency form, or an ambulance', () => {
  const composing = (): boolean => useLive.getState().composing

  it('starts on the form, and stays there while no ambulance is out', () => {
    expect(composing()).toBe(true)
    useLive.getState().applyState(makeState())
    expect(composing()).toBe(true)
    useLive.getState().applyState(makeState())
    expect(composing()).toBe(true)
  })

  it('opens on the ambulance when the page loads with one already out', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: 'C-001' })
  })

  it('gives the panel to an ambulance that has just been sent', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    applyState(makeState({ cases: [makeCase()] }))
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: 'C-001' })

    // Also when the form was open again to send a second one.
    useLive.getState().setComposing(true)
    applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: 'C-002' })
  })

  it('leaves the panel as it is when an update brings no new ambulance', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ cases: [makeCase()] }))
    applyState(makeState({ cases: [makeCase({ eta_min: 8 })] }))
    expect(composing()).toBe(false)

    useLive.getState().setComposing(true)
    applyState(makeState({ cases: [makeCase({ eta_min: 7 })] }))
    expect(composing()).toBe(true) // filling in the form is not interrupted by the clock ticking
  })

  it('keeps showing the form when the ambulance behind it is replaced by one already known', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    useLive.getState().setComposing(true)
    applyState(makeState({ cases: [makeCase()] })) // C-002 is gone, C-001 takes its place
    expect(useLive.getState()).toMatchObject({ composing: true, selectedCaseId: 'C-001' })
  })

  it('goes back to the form once every ambulance is gone', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ cases: [makeCase()] }))
    expect(composing()).toBe(false)
    applyState(makeState({ generation: 2 }))
    expect(useLive.getState()).toMatchObject({ composing: true, selectedCaseId: null })
  })

  it('shows an ambulance when one is picked, from the pills, the map or another screen', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase({ id: 'C-002' }), makeCase()] }))
    useLive.getState().setComposing(true)
    useLive.getState().selectCase('C-001')
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: 'C-001' })

    useLive.getState().setComposing(true)
    useLive.getState().setView('desk')
    useLive.getState().openCase('C-002')
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: 'C-002', view: 'dispatch' })
  })

  it('does not change the panel when the selection is only cleared', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    useLive.getState().selectCase(null)
    expect(useLive.getState()).toMatchObject({ composing: false, selectedCaseId: null })

    useLive.getState().setComposing(true)
    useLive.getState().selectCase(null)
    expect(composing()).toBe(true)
  })

  it('brings the form forward when a spot is marked on the map, but not when the mark is removed', () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    useLive.getState().setPin([28.6, 77.2])
    expect(useLive.getState()).toMatchObject({ composing: true, pin: [28.6, 77.2] })

    useLive.getState().selectCase('C-001')
    useLive.getState().setPin(null) // what the form does after sending
    expect(useLive.getState()).toMatchObject({ composing: false, pin: null })
  })

  it('can be switched by hand either way', () => {
    useLive.getState().setComposing(false)
    expect(composing()).toBe(false)
    useLive.getState().setComposing(true)
    expect(composing()).toBe(true)
  })
})

describe('late and out-of-order updates', () => {
  it('ignores a state left over from before the simulation was reset', () => {
    const { applyState } = useLive.getState()
    const afterReset = makeState({ generation: 2 })
    applyState(afterReset)
    applyState(makeState({ generation: 1, cases: [makeCase()] }))
    expect(useLive.getState().state).toBe(afterReset)
    expect(useLive.getState().selectedCaseId).toBeNull()
  })

  it('never turns the clock back when a full state arrives behind the frames', () => {
    const { applyState, applyFrame } = useLive.getState()
    applyState(makeState())
    applyFrame({ clock: { minute: 2493, label: 'Tue 17:33', running: true, speed: 0.25 }, ambulances: [] })
    applyState(makeState({ clock: { minute: 2491, label: 'Tue 17:31', running: false, speed: 1 } }))
    // The time shown stays put, but pause and speed are the newest word from the server.
    expect(useLive.getState().clock).toEqual({ minute: 2493, label: 'Tue 17:33', running: false, speed: 1 })
  })

  it('moves the clock on when the new state is ahead', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    const later = { minute: 2495, label: 'Tue 17:35', running: true, speed: 0.25 }
    applyState(makeState({ clock: later }))
    expect(useLive.getState().clock).toEqual(later)
  })

  it('takes the earlier clock of a fresh simulation as it is', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ clock: { minute: 2600, label: 'Tue 19:20', running: true, speed: 1 } }))
    const restarted = { minute: 2490, label: 'Tue 17:30', running: true, speed: 0.25 }
    applyState(makeState({ generation: 2, clock: restarted }))
    expect(useLive.getState().clock).toEqual(restarted)
  })
})

describe('moving between screens', () => {
  it('opens the desk of one hospital', () => {
    useLive.getState().openDesk('H06')
    expect(useLive.getState()).toMatchObject({ view: 'desk', deskHospitalId: 'H06' })
  })

  it('shows one case on the dispatch screen, from wherever it was asked for', () => {
    useLive.getState().setView('desk')
    useLive.getState().openCase('C-002')
    expect(useLive.getState()).toMatchObject({ view: 'dispatch', selectedCaseId: 'C-002' })
  })

  it('opens and closes search', () => {
    expect(useLive.getState().paletteOpen).toBe(false)
    useLive.getState().setPaletteOpen(true)
    expect(useLive.getState().paletteOpen).toBe(true)
    useLive.getState().setPaletteOpen(false)
    expect(useLive.getState().paletteOpen).toBe(false)
  })
})

describe('alerts that have and have not been looked at', () => {
  it('counts nothing as new when the page first opens', () => {
    useLive.getState().applyState(makeState({ events: [event({ id: 9 }), event({ id: 8 })] }))
    expect(useLive.getState().seenEventId).toBe(9)
  })

  it('leaves later events unseen until the alerts are opened', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ events: [event({ id: 3 })] }))
    applyState(makeState({ events: [event({ id: 5 }), event({ id: 4 }), event({ id: 3 })] }))
    expect(useLive.getState()).toMatchObject({ seenEventId: 3, lastEventId: 5 })

    useLive.getState().markAlertsSeen()
    expect(useLive.getState().seenEventId).toBe(5)
  })

  it('starts counting again from nothing after a reset', () => {
    const { applyState } = useLive.getState()
    applyState(makeState({ events: [event({ id: 30 })] }))
    applyState(makeState({ generation: 2, events: [event({ id: 2 }), event({ id: 1 })] }))
    expect(useLive.getState()).toMatchObject({ seenEventId: 0, lastEventId: 2 })
  })

  it('tells the user when a hospital confirms it is ready', () => {
    const { applyState } = useLive.getState()
    applyState(makeState())
    applyState(
      makeState({
        events: [event({ id: 2, kind: 'ready', tone: 'good', title: 'Aarogya Institute is ready for C-001', case_id: 'C-001' }), event()],
      }),
    )
    expect(useLive.getState().toasts).toEqual([
      expect.objectContaining({ tone: 'good', title: 'Aarogya Institute is ready for C-001', caseId: 'C-001' }),
    ])
  })
})

describe('remembered choices', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens in the light theme, and flips to dark and back on request', () => {
    expect(useLive.getState().theme).toBe('light')
    useLive.getState().toggleTheme()
    expect(useLive.getState().theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('medroute.theme')).toBe('dark')
    useLive.getState().toggleTheme()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('medroute.theme')).toBe('light')
  })

  it('opens in the dark theme for someone who chose it last time', async () => {
    window.localStorage.setItem('medroute.theme', 'dark')
    vi.resetModules()
    const fresh = await import('./live')
    expect(fresh.useLive.getState().theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('remembers that the welcome screen has been closed, but not that it was opened', () => {
    useLive.getState().setWelcomeOpen(true)
    expect(window.localStorage.getItem('medroute.welcomed')).toBeNull()
    useLive.getState().setWelcomeOpen(false)
    expect(window.localStorage.getItem('medroute.welcomed')).toBe('yes')
  })

  it('carries on when the browser will not store anything', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage is disabled')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is disabled')
    })
    useLive.getState().toggleTheme()
    expect(useLive.getState().theme).toBe('dark')
    useLive.getState().setWelcomeOpen(false)
    expect(useLive.getState().welcomeOpen).toBe(false)

    vi.resetModules()
    const fresh = await import('./live')
    expect(fresh.useLive.getState()).toMatchObject({ theme: 'light', welcomeOpen: true })
  })
})

describe('reading the store from a component', () => {
  it('gives the same empty list every time before any state has arrived', () => {
    const cases = renderHook(() => useCases())
    const hospitals = renderHook(() => useHospitals())
    const incidents = renderHook(() => useIncidents())
    const events = renderHook(() => useEvents())
    for (const hook of [cases, hospitals, incidents, events]) {
      const first = hook.result.current
      hook.rerender()
      expect(hook.result.current).toBe(first)
      expect(first).toEqual([])
    }
    expect(renderHook(() => useSelectedCase()).result.current).toBeNull()
  })

  it('hands out the cases, hospitals, incidents and events of the latest state', () => {
    const state = makeState({ cases: [makeCase()] })
    useLive.getState().applyState(state)
    expect(renderHook(() => useCases()).result.current).toBe(state.cases)
    expect(renderHook(() => useHospitals()).result.current).toBe(state.hospitals)
    expect(renderHook(() => useIncidents()).result.current).toBe(state.incidents)
    expect(renderHook(() => useEvents()).result.current).toBe(state.events)
    expect(renderHook(() => useSelectedCase()).result.current?.id).toBe('C-001')
  })

  it('counts the simulated minutes since a call, following the clock', () => {
    const elapsed = renderHook(() => useElapsed(2490))
    expect(elapsed.result.current).toBe(0) // no clock yet

    act(() => useLive.getState().applyState(makeState()))
    expect(elapsed.result.current).toBe(0)
    act(() =>
      useLive.getState().applyFrame({ clock: { minute: 2496.5, label: 'Tue 17:36', running: true, speed: 1 }, ambulances: [] }),
    )
    expect(elapsed.result.current).toBe(6.5)
  })

  it('never counts backwards for a call logged ahead of the clock', () => {
    useLive.getState().applyState(makeState())
    expect(renderHook(() => useElapsed(2500)).result.current).toBe(0)
  })
})
