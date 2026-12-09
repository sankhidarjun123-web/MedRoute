/** Every call the dashboard makes to the backend, with one consistent way of failing. */
import type {
  AssistantOut,
  CaseOut,
  ChatTurn,
  Envelope,
  HospitalOut,
  IncidentIn,
  LogOut,
  MetaOut,
  PatientIn,
  PreviewOut,
  RoadsOut,
  StateOut,
} from './types'
import type { Evidence } from '@/features/evidence/types'

const UNREACHABLE = "Can't reach the MedRoute server. Check that the backend is running."
/** Gateway errors returned when the backend is down. */
const GATEWAY_ERRORS = new Set([502, 503, 504])
export const API_BASE_URL = 'https://medroute-u392.onrender.com'

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** A message a person can act on, whatever was thrown. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return 'Something went wrong. Please try again.'
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(localStorage.getItem('medroute.token') ? { Authorization: `Bearer ${localStorage.getItem('medroute.token')}` } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new ApiError(UNREACHABLE, 0)
  }

  let body: Envelope<T> | null = null
  try {
    body = (await response.json()) as Envelope<T>
  } catch {
    // Not JSON: usually the dev proxy answering because the backend is down.
  }

  if (!response.ok || !body?.success || body.data === null) {
    if (response.status === 401 && (path === '/api/auth/me' || !path.startsWith('/api/auth/'))) {
      localStorage.removeItem('medroute.token')
      localStorage.removeItem('medroute.user')
      window.location.reload()
    }
    const fallback = GATEWAY_ERRORS.has(response.status)
      ? UNREACHABLE
      : response.status >= 500
        ? `The server hit an error (${response.status}). Its log has the details.`
        : `The server answered ${response.status}.`
    throw new ApiError(body?.error ?? fallback, response.status)
  }
  return body.data
}

function post<T>(path: string, payload?: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    body: payload === undefined ? undefined : JSON.stringify(payload),
  })
}

export interface CaseRequest {
  patient: PatientIn
  lat: number
  lon: number
}

export interface AssistantRequest {
  message: string
  case_id: string | null
  history: ChatTurn[]
}

export interface HospitalResources {
  id: string
  name: string
  kind: 'tertiary' | 'general' | 'community'
  latitude: number
  longitude: number
  node: number
  er_bays: number
  icu_beds: number
  icu_beds_total: number
  icu_beds_available: number
  daily_walkins: number
  icu_target_occupancy: number
  accepting: boolean
  capabilities: { key: string; label: string; available: boolean }[]
  capability_options: { key: string; label: string }[]
}

export interface AmbulanceProfile {
  user_id: number
  email: string
  username: string
  ambulance_id: string
  registration_no: string
  ambulance_type: string
  vehicle_status: string
  hospital_id: string
  hospital_name: string
  hospital_latitude: number | null
  hospital_longitude: number | null
  spo2_monitor_available: boolean
  spo2_monitor_count: number
  onboard_oxygen_cylinders: number
  crew: { position: number; full_name: string; role: string; phone: string | null; license_no: string | null; shift_status: string }[]
  inventory: { item_name: string; quantity: number; unit: string; available: boolean; expires_on: string | null }[]
  status: 'available' | 'on_duty' | 'maintenance'
  notes: string
}

export type AmbulanceProfileUpdate = Pick<AmbulanceProfile, 'status' | 'notes' | 'spo2_monitor_available' | 'spo2_monitor_count' | 'onboard_oxygen_cylinders'> & {
  crew: { position: number; shift_status: string }[]
  inventory: { item_name: string; quantity: number; available: boolean; expires_on: string | null }[]
}

export interface HospitalNotification {
  id: number
  case_id: string
  hospital_id: string
  status: 'incoming' | 'ready' | 'arrived' | 'in_care'
  patient: PatientIn
  ambulance: {
    id: string
    registration_no: string
    type: string
    base_name: string
    crew: { name: string; role: string }[]
    equipment: { name: string; quantity: number; unit?: string }[]
    match: string[]
  }
  acuity: number
  eta_min: number
  created_at: string | null
}

export const api = {
  me: () => request<{ user: { id: number; email: string; username: string; role: string; resource_id: string | null } }>('/api/auth/me'),
  login: (username: string, password: string) => post<{ token: string; user: { id: number; email: string; username: string; role: string; resource_id: string | null } }>('/api/auth/login', { username, password }),
  register: (body: { email: string; username: string; password: string; role: string; resource_id?: string; invite_code?: string; enrollment_code?: string; ambulance_registration_no?: string }) =>
    post<{ token: string; user: { id: number; email: string; username: string; role: string; resource_id: string | null } }>('/api/auth/register', body),
  ambulanceProfile: (): Promise<AmbulanceProfile> => request('/api/portal/ambulance/profile'),
  updateAmbulanceProfile: (body: AmbulanceProfileUpdate): Promise<AmbulanceProfile> =>
    request('/api/portal/ambulance/profile', { method: 'PUT', body: JSON.stringify(body) }),
  updateHospitalStatus: (body: { accepting?: boolean; capability?: string; capability_available?: boolean }): Promise<HospitalOut> =>
    request('/api/portal/hospital/status', { method: 'PUT', body: JSON.stringify(body) }),
  hospitalResources: (): Promise<HospitalResources> =>
    request('/api/portal/hospital/resources'),
  hospitalNotifications: (): Promise<HospitalNotification[]> =>
    request('/api/portal/hospital/notifications'),
  updateHospitalResources: (body: { icu_beds_available: number }): Promise<HospitalResources> =>
    request('/api/portal/hospital/resources', { method: 'PUT', body: JSON.stringify(body) }),
  updateHospitalCapabilities: (body: { capabilities: { key: string; available: boolean }[] }): Promise<HospitalResources> =>
    request('/api/portal/hospital/capabilities', { method: 'PUT', body: JSON.stringify(body) }),
  rotateHospitalEnrollmentCode: (): Promise<{ enrollment_code: string }> =>
    post('/api/portal/hospital/enrollment-code/rotate'),
  meta: (): Promise<MetaOut> => request('/api/meta'),
  state: (): Promise<StateOut> => request('/api/state'),
  roads: (): Promise<RoadsOut> => request('/api/roads'),
  evidence: (): Promise<Evidence> => request('/api/evidence'),
  log: (limit = 100): Promise<LogOut> => request(`/api/log?limit=${limit}`),

  preview: (patient: PatientIn, signal?: AbortSignal): Promise<PreviewOut> =>
    request('/api/preview', { method: 'POST', body: JSON.stringify(patient), signal }),
  createCase: (body: CaseRequest): Promise<CaseOut> => post('/api/cases', body),
  override: (caseId: string, hospitalId: string): Promise<CaseOut> =>
    post(`/api/cases/${encodeURIComponent(caseId)}/override`, { hospital_id: hospitalId }),

  handover: (caseId: string, hospitalId: string, answer: 'ready' | 'cannot_take'): Promise<CaseOut> =>
    post(`/api/cases/${encodeURIComponent(caseId)}/handover`, { hospital_id: hospitalId, answer }),

  setClock: (change: { running?: boolean; speed?: number }): Promise<StateOut> =>
    post('/api/sim/clock', change),
  setDelay: (minutes: number): Promise<StateOut> => post('/api/sim/delay', { minutes }),
  reset: (): Promise<StateOut> => post('/api/sim/reset'),
  startDemo: (): Promise<CaseOut> => post('/api/sim/demo'),
  addIncident: (incident: Partial<IncidentIn> & Pick<IncidentIn, 'kind'>): Promise<StateOut> =>
    post('/api/sim/incidents', incident),
  removeIncident: (incidentId: string): Promise<StateOut> =>
    request(`/api/sim/incidents/${encodeURIComponent(incidentId)}`, { method: 'DELETE' }),

  ask: (body: AssistantRequest): Promise<AssistantOut> => post('/api/assistant', body),
}
