import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, api, errorMessage } from './client'
import { makeCase, makeState, patient } from '@/test/fixtures'

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function mockFetch(response: Response | Error): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the API client', () => {
  it('unwraps the data from a successful reply', async () => {
    const state = makeState()
    mockFetch(reply({ success: true, data: state, error: null }))
    await expect(api.state()).resolves.toEqual(state)
  })

  it('sends JSON with the right method and path', async () => {
    const fetchMock = mockFetch(reply({ success: true, data: makeState(), error: null }))
    await api.addIncident({ kind: 'closure', hospital_id: 'H01' })
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/sim/incidents')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ kind: 'closure', hospital_id: 'H01' })
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' })
  })

  it('escapes identifiers placed in the path', async () => {
    const fetchMock = mockFetch(reply({ success: true, data: makeState(), error: null }))
    await api.removeIncident('I-001/../x')
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('/api/sim/incidents/I-001%2F..%2Fx')
  })

  it("sends a hospital's answer about one patient: ready, or cannot take them", async () => {
    const fetchMock = mockFetch(reply({ success: true, data: makeCase({ hospital_ready: true }), error: null }))
    await expect(api.handover('C-001', 'H01', 'ready')).resolves.toMatchObject({ id: 'C-001', hospital_ready: true })
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/cases/C-001/handover')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ hospital_id: 'H01', answer: 'ready' })

    mockFetch(reply({ success: true, data: makeCase({ declined_by: ['Aarogya Institute'] }), error: null }))
    await expect(api.handover('C-001', 'H01', 'cannot_take')).resolves.toMatchObject({ declined_by: ['Aarogya Institute'] })
  })

  it('escapes the case number of a handover, and passes on a refusal', async () => {
    const fetchMock = mockFetch(reply({ success: false, data: null, error: 'Aarogya Institute has already turned this patient away.' }, 409))
    const failure = await api.handover('C 1/x', 'H01', 'cannot_take').catch((error: unknown) => error)
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('/api/cases/C%201%2Fx/handover')
    expect((failure as ApiError).status).toBe(409)
    expect((failure as ApiError).message).toBe('Aarogya Institute has already turned this patient away.')
  })

  it('reports one service of a hospital as out of action', async () => {
    const fetchMock = mockFetch(reply({ success: true, data: makeState(), error: null }))
    await api.addIncident({ kind: 'outage', hospital_id: 'H01', capability: 'cath_lab' })
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/sim/incidents')
    expect(JSON.parse(init.body as string)).toEqual({ kind: 'outage', hospital_id: 'H01', capability: 'cath_lab' })
  })

  it('uses the right address and method for every other call', async () => {
    const calls: [() => Promise<unknown>, string, string][] = [
      [() => api.roads(), '/api/roads', 'GET'],
      [() => api.evidence(), '/api/evidence', 'GET'],
      [() => api.log(), '/api/log?limit=100', 'GET'],
      [() => api.log(20), '/api/log?limit=20', 'GET'],
      [() => api.preview(patient), '/api/preview', 'POST'],
      [() => api.override('C-001', 'H06'), '/api/cases/C-001/override', 'POST'],
      [() => api.setClock({ running: false }), '/api/sim/clock', 'POST'],
      [() => api.setDelay(5), '/api/sim/delay', 'POST'],
      [() => api.reset(), '/api/sim/reset', 'POST'],
      [() => api.startDemo(), '/api/sim/demo', 'POST'],
      [() => api.ask({ message: 'Why?', case_id: null, history: [] }), '/api/assistant', 'POST'],
    ]
    for (const [call, path, method] of calls) {
      const fetchMock = mockFetch(reply({ success: true, data: {}, error: null }))
      await call()
      const [calledPath, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined]
      expect(calledPath).toBe(path)
      expect(init?.method ?? 'GET').toBe(method)
    }
  })

  it('points at the server log when the server itself fails', async () => {
    mockFetch(new Response('boom', { status: 500 }))
    const failure = await api.meta().catch((error: unknown) => error)
    expect((failure as ApiError).message).toBe('The server hit an error (500). Its log has the details.')
  })

  it("passes on the server's own explanation when a request is refused", async () => {
    mockFetch(reply({ success: false, data: null, error: 'That location is outside New Delhi.' }, 422))
    const failure = await api.createCase({ patient, lat: 0, lon: 0 }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect((failure as ApiError).status).toBe(422)
    expect((failure as ApiError).message).toBe('That location is outside New Delhi.')
  })

  it('explains a server that cannot be reached', async () => {
    mockFetch(new TypeError('Failed to fetch'))
    const failure = await api.meta().catch((error: unknown) => error)
    expect((failure as ApiError).status).toBe(0)
    expect((failure as ApiError).message).toContain("Can't reach the MedRoute server")
  })

  it('copes with a reply that is not JSON, such as a proxy error page', async () => {
    mockFetch(new Response('<html>Bad Gateway</html>', { status: 502 }))
    const failure = await api.meta().catch((error: unknown) => error)
    expect((failure as ApiError).status).toBe(502)
    expect((failure as ApiError).message).toContain("Can't reach the MedRoute server")
  })

  it('treats an empty success as a failure rather than returning nothing', async () => {
    mockFetch(reply({ success: true, data: null, error: null }))
    await expect(api.meta()).rejects.toBeInstanceOf(ApiError)
  })

  it('reports an unexplained client error by its status', async () => {
    mockFetch(new Response('nope', { status: 404 }))
    const failure = await api.meta().catch((error: unknown) => error)
    expect((failure as ApiError).message).toBe('The server answered 404.')
  })
})

describe('errorMessage', () => {
  it('always produces something a person can read', () => {
    expect(errorMessage(new ApiError('No such hospital.', 404))).toBe('No such hospital.')
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage('weird')).toBe('Something went wrong. Please try again.')
    expect(errorMessage(new Error(''))).toBe('Something went wrong. Please try again.')
  })
})
