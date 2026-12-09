/**
 * The dashboard's one source of truth.
 *
 * The backend pushes two kinds of update over a single connection:
 *   state  everything, once a simulated minute and after any change
 *   frame  just the clock and where the ambulances are, several times a second
 */
import { create } from 'zustand'

import type { AmbulanceOut, ClockOut, EventOut, FrameOut, LatLon, StateOut, Tone } from '@/api/types'

export type View = 'dispatch' | 'crew' | 'desk' | 'resources' | 'hospitals' | 'evidence' | 'log'
export type Connection = 'connecting' | 'open' | 'lost'
export type MapStyle = 'clean' | 'streets'
export type Theme = 'dark' | 'light'

export interface Toast {
  id: number
  tone: Tone | 'error'
  title: string
  detail: string
  caseId: string | null
}

const MAX_TOASTS = 2
const WELCOMED_KEY = 'medroute.welcomed'
const THEME_KEY = 'medroute.theme'

/** Read a remembered choice. Storage can be unavailable (private windows), so never throw. */
function recall(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function remember(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not being able to remember a preference is harmless.
  }
}
/**
 * Event kinds worth interrupting the user for. Routine ones are left out, and the guided
 * demo's commentary has its own caption over the map.
 */
const TOAST_KINDS = new Set(['case', 'reroute', 'incident', 'arrival', 'care', 'ready'])

interface LiveStore {
  state: StateOut | null
  clock: ClockOut | null
  ambulances: AmbulanceOut[]
  connection: Connection

  view: View
  selectedCaseId: string | null
  selectedHospitalId: string | null
  /** The hospital whose desk is being shown on the Hospital desk screen. */
  deskHospitalId: string | null
  pin: LatLon | null
  paletteOpen: boolean
  /** The newest alert the user has already looked at. */
  seenEventId: number
  assistantOpen: boolean
  welcomeOpen: boolean
  mapStyle: MapStyle
  theme: Theme
  /** True while the side panel shows the new-emergency form instead of a case. */
  composing: boolean
  /** Goes up by one each time the user asks the map to show the whole journey again. */
  mapFocus: number
  toasts: Toast[]
  lastEventId: number
  nextToastId: number

  applyState: (state: StateOut) => void
  applyFrame: (frame: FrameOut) => void
  applyHospital: (hospital: StateOut['hospitals'][number]) => void
  setConnection: (connection: Connection) => void
  setView: (view: View) => void
  selectCase: (caseId: string | null) => void
  selectHospital: (hospitalId: string | null) => void
  /** Open the Hospital desk screen for one hospital. */
  openDesk: (hospitalId: string) => void
  /** Show one case on the Dispatch screen. */
  openCase: (caseId: string) => void
  setPaletteOpen: (open: boolean) => void
  markAlertsSeen: () => void
  setPin: (pin: LatLon | null) => void
  setAssistantOpen: (open: boolean) => void
  setWelcomeOpen: (open: boolean) => void
  setMapStyle: (style: MapStyle) => void
  setComposing: (composing: boolean) => void
  refocusMap: () => void
  toggleTheme: () => void
  notify: (toast: Omit<Toast, 'id' | 'caseId'> & { caseId?: string | null }) => void
  dismissToast: (id: number) => void
}

function toastFor(event: EventOut, id: number): Toast {
  return { id, tone: event.tone, title: event.title, detail: event.detail, caseId: event.case_id }
}

/**
 * The clock to show. The frequent frames can be ahead of a full state that was slow to
 * arrive; the time never goes backwards, but pause and speed always come from the newest.
 */
function laterClock(shown: ClockOut | null, next: ClockOut): ClockOut {
  if (!shown || next.minute >= shown.minute) return next
  return { ...next, minute: shown.minute, label: shown.label }
}

/** Which case should be selected once this state has arrived. */
function chooseCase(previous: StateOut | null, next: StateOut, selected: string | null): string | null {
  const ids = next.cases.map((item) => item.id)
  const known = new Set(previous?.cases.map((item) => item.id) ?? [])
  const fresh = ids.find((id) => !known.has(id))
  if (fresh && previous !== null) return fresh // a case just created takes focus
  if (selected && ids.includes(selected)) return selected
  return ids[0] ?? null
}

/**
 * Whether the side panel should show the new-emergency form. With no ambulance out
 * there is nothing else to show; a case that has just been created takes the panel.
 */
function nextComposing(
  store: { state: StateOut | null; composing: boolean },
  next: StateOut,
  chosen: string | null,
  /** The first state, or the first after a reset: case numbers start again, so every case is new. */
  freshWorld: boolean,
): boolean {
  if (next.cases.length === 0 || chosen === null) return true
  if (freshWorld) return false
  const known = store.state?.cases.some((item) => item.id === chosen) ?? false
  return known ? store.composing : false
}

/** Themes are switched by one attribute on the page; the stylesheet does the rest. */
function applyTheme(theme: Theme): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
}

export const useLive = create<LiveStore>((set, get) => ({
  state: null,
  clock: null,
  ambulances: [],
  connection: 'connecting',

  view: 'dispatch',
  selectedCaseId: null,
  selectedHospitalId: null,
  deskHospitalId: null,
  pin: null,
  paletteOpen: false,
  seenEventId: 0,
  assistantOpen: false,
  welcomeOpen: recall(WELCOMED_KEY) === null,
  // The detailed map needs the internet; the map falls back to its own drawing without it.
  mapStyle: 'streets',
  composing: true,
  mapFocus: 0,
  theme: recall(THEME_KEY) === 'dark' ? 'dark' : 'light',
  toasts: [],
  lastEventId: 0,
  nextToastId: 1,

  applyState: (next) =>
    set((store) => {
      const current = store.state
      // A reply to a request can arrive after a newer update from the stream. The server
      // numbers every state it sends, so an older one is simply ignored.
      if (current && next.generation < current.generation) return store
      if (current && next.generation === current.generation && next.revision <= current.revision) {
        return store
      }
      const newestEventId = next.events.reduce((highest, event) => Math.max(highest, event.id), 0)
      const firstLoad = current === null
      // A new generation means the simulation was reset: event numbering starts again from 1.
      const wasReset = current !== null && next.generation !== current.generation
      const since = wasReset ? 0 : store.lastEventId

      const chosen = chooseCase(store.state, next, store.selectedCaseId)
      let nextToastId = store.nextToastId
      const arrivals = firstLoad
        ? []
        : next.events
            .filter((event) => event.id > since && TOAST_KINDS.has(event.kind))
            .reverse()
            .map((event) => toastFor(event, nextToastId++))

      return {
        state: next,
        clock: laterClock(wasReset ? null : store.clock, next.clock),
        ambulances: next.ambulances,
        selectedCaseId: chosen,
        composing: nextComposing(store, next, chosen, firstLoad || wasReset),
        toasts: [...store.toasts, ...arrivals].slice(-MAX_TOASTS),
        lastEventId: newestEventId,
        // Alerts from before the page opened, or from before a reset, are not news.
        seenEventId: firstLoad ? newestEventId : wasReset ? 0 : store.seenEventId,
        nextToastId,
      }
    }),

  applyFrame: (frame) => set({ clock: frame.clock, ambulances: frame.ambulances }),
  applyHospital: (hospital) => set((store) => {
    if (!store.state) return store
    return {
      state: {
        ...store.state,
        hospitals: store.state.hospitals.map((item) => item.id === hospital.id ? hospital : item),
      },
    }
  }),
  setConnection: (connection) => set({ connection }),
  setView: (view) => set({ view }),
  selectCase: (selectedCaseId) => set(selectedCaseId ? { selectedCaseId, composing: false } : { selectedCaseId }),
  selectHospital: (selectedHospitalId) => set({ selectedHospitalId }),
  openDesk: (deskHospitalId) => set({ deskHospitalId, view: 'desk' }),
  openCase: (selectedCaseId) => set({ selectedCaseId, view: 'dispatch', composing: false }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  markAlertsSeen: () => set((store) => ({ seenEventId: store.lastEventId })),
  // Marking a spot on the map is the start of a new emergency, so the form comes forward.
  setPin: (pin) => set(pin ? { pin, composing: true } : { pin }),
  setAssistantOpen: (assistantOpen) => set({ assistantOpen }),
  setWelcomeOpen: (welcomeOpen) => {
    if (!welcomeOpen) remember(WELCOMED_KEY, 'yes')
    set({ welcomeOpen })
  },
  setMapStyle: (mapStyle) => set({ mapStyle }),
  setComposing: (composing) => set({ composing }),
  refocusMap: () => set((store) => ({ mapFocus: store.mapFocus + 1 })),
  toggleTheme: () => {
    const theme: Theme = get().theme === 'dark' ? 'light' : 'dark'
    remember(THEME_KEY, theme)
    // Applied before the state changes, so anything that redraws itself in response
    // (the map's canvas) already sees the new colours.
    applyTheme(theme)
    set({ theme })
  },

  notify: (toast) =>
    set((store) => ({
      toasts: [...store.toasts, { ...toast, caseId: toast.caseId ?? null, id: store.nextToastId }].slice(
        -MAX_TOASTS,
      ),
      nextToastId: store.nextToastId + 1,
    })),

  dismissToast: (id) => set((store) => ({ toasts: store.toasts.filter((toast) => toast.id !== id) })),
}))

applyTheme(useLive.getState().theme)

/*
 * Selectors must return the same value for the same state. A fresh "[]" on every call
 * looks like a change to React and makes it render forever, so the empty lists are
 * shared constants.
 */
const NO_CASES: StateOut['cases'] = []
const NO_HOSPITALS: StateOut['hospitals'] = []
const NO_INCIDENTS: StateOut['incidents'] = []
const NO_EVENTS: StateOut['events'] = []

export function useCases(): StateOut['cases'] {
  return useLive((store) => store.state?.cases ?? NO_CASES)
}

export function useHospitals(): StateOut['hospitals'] {
  return useLive((store) => store.state?.hospitals ?? NO_HOSPITALS)
}

export function useIncidents(): StateOut['incidents'] {
  return useLive((store) => store.state?.incidents ?? NO_INCIDENTS)
}

export function useEvents(): StateOut['events'] {
  return useLive((store) => store.state?.events ?? NO_EVENTS)
}

/** Simulated minutes since this case's emergency call, updated several times a second. */
export function useElapsed(createdMinute: number): number {
  return useLive((store) => Math.max(0, (store.clock?.minute ?? createdMinute) - createdMinute))
}

/** The case currently shown in the decision panel, if any. */
export function useSelectedCase(): StateOut['cases'][number] | null {
  return useLive((store) => store.state?.cases.find((item) => item.id === store.selectedCaseId) ?? null)
}
