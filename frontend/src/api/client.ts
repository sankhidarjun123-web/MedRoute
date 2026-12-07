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
/** What a proxy answers when the server behind it is down. */
const GATEWAY_ERRORS = new Set([502, 503, 504])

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
    response = await fetch(path, {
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

export const api = {
  me: () => request<{ user: { id: number; username: string; role: string; resource_id: string | null } }>('/api/auth/me'),
  login: (username: string, password: string) => post<{ token: string; user: { id: number; username: string; role: string; resource_id: string | null } }>('/api/auth/login', { username, password }),
  register: (body: { username: string; password: string; role: string; resource_id?: string; invite_code?: string }) =>
    post<{ token: string; user: { id: number; username: string; role: string; resource_id: string | null } }>('/api/auth/register', body),
  ambulanceProfile: (): Promise<{ resource_id: string; status: string; notes: string }> => request('/api/portal/ambulance/profile'),
  updateAmbulanceProfile: (body: { status: 'available' | 'on_duty' | 'maintenance'; notes: string }) =>
    request('/api/portal/ambulance/profile', { method: 'PUT', body: JSON.stringify(body) }),
  updateHospitalStatus: (body: { accepting?: boolean; capability?: string; capability_available?: boolean }): Promise<HospitalOut> =>
    request('/api/portal/hospital/status', { method: 'PUT', body: JSON.stringify(body) }),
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
