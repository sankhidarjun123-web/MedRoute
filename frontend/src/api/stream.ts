/** Keeps the store in step with the backend over one server-sent-events connection. */
import { useEffect } from 'react'

import { api, API_BASE_URL } from './client'
import type { FrameOut, StateOut } from './types'
import { useLive } from '@/store/live'

function streamUrl(): string {
  const token = localStorage.getItem('medroute.token')
  const path = token ? `/api/stream?access_token=${encodeURIComponent(token)}` : '/api/stream'
  return `${API_BASE_URL}${path}`
}
/** Waits between attempts to rebuild a dead connection: quick at first, then steady. */
const RETRY_MS = [1000, 2000, 4000]

function parse<T>(event: MessageEvent<string>): T | null {
  try {
    return JSON.parse(event.data) as T
  } catch {
    return null // a malformed message is skipped; the next one replaces it anyway
  }
}

/**
 * Open the live stream for as long as the component is mounted, and keep it open.
 *
 * A browser reconnects a dropped stream by itself, but gives up for good if the server
 * answers with an error status. That is exactly what happens when the dashboard starts
 * before the backend, or the backend restarts. So when the browser gives up, the
 * connection is rebuilt here, for as long as it takes.
 */
export function useLiveStream(): void {
  useEffect(() => {
    const { applyState, applyFrame, setConnection } = useLive.getState()
    let source: EventSource | null = null
    let retry: number | undefined
    let statePoll: number | undefined
    let attempts = 0
    let stopped = false

    const syncState = (): void => {
      void api.state().then(applyState).catch(() => {})
    }

    const connect = (): void => {
      if (stopped) return
      const stream = new EventSource(streamUrl())
      source = stream

      stream.onopen = () => {
        attempts = 0
        setConnection('open')
        window.clearInterval(statePoll)
        statePoll = undefined
      }
      stream.onerror = () => {
        setConnection('lost')
        if (statePoll === undefined) statePoll = window.setInterval(syncState, 5000)
        if (stream.readyState !== EventSource.CLOSED) return // the browser is retrying by itself
        stream.close()
        const wait = RETRY_MS[Math.min(attempts, RETRY_MS.length - 1)]
        attempts += 1
        retry = window.setTimeout(connect, wait)
      }
      stream.addEventListener('state', (event) => {
        const state = parse<StateOut>(event as MessageEvent<string>)
        if (state) applyState(state)
      })
      stream.addEventListener('frame', (event) => {
        const frame = parse<FrameOut>(event as MessageEvent<string>)
        if (frame) applyFrame(frame)
      })
    }

    // Load an authenticated snapshot independently of SSE so a dropped stream cannot
    // leave the hospital desk blank while EventSource retries.
    syncState()
    connect()
    return () => {
      stopped = true
      window.clearTimeout(retry)
      window.clearInterval(statePoll)
      source?.close()
    }
  }, [])
}
