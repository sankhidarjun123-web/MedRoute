/** Data that is fetched on demand rather than streamed, and a helper for actions. */
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import { api, errorMessage } from './client'
import type { LogOut, MetaOut, RoadsOut, StateOut } from './types'
import type { Evidence } from '@/features/evidence/types'
import { useLive } from '@/store/live'

const FOREVER = Number.POSITIVE_INFINITY
const RETRY_CEILING_MS = 3000

/**
 * The city and form details. The dashboard cannot start without them, so this keeps
 * trying for as long as it takes: start the backend late and the page still connects.
 */
export function useMeta(): UseQueryResult<MetaOut> {
  return useQuery({
    queryKey: ['meta'],
    queryFn: api.meta,
    staleTime: FOREVER,
    retry: true,
    retryDelay: (attempt) => Math.min(500 * 2 ** attempt, RETRY_CEILING_MS),
  })
}

export function useRoads(): UseQueryResult<RoadsOut> {
  return useQuery({ queryKey: ['roads'], queryFn: api.roads, staleTime: FOREVER })
}

export function useEvidence(): UseQueryResult<Evidence> {
  return useQuery({ queryKey: ['evidence'], queryFn: api.evidence, staleTime: 60_000 })
}

export function useDecisionLog(enabled: boolean): UseQueryResult<LogOut> {
  return useQuery({
    queryKey: ['log'],
    queryFn: () => api.log(),
    enabled,
    refetchInterval: enabled ? 4000 : false,
  })
}

interface Action {
  /** Run something against the backend. Failures become a toast; returns whether it worked. */
  run: (work: () => Promise<unknown>) => Promise<boolean>
  busy: boolean
}

function isState(value: unknown): value is StateOut {
  return typeof value === 'object' && value !== null && 'hospitals' in value && 'clock' in value
}

/**
 * Wraps a change to the live world. If the backend answers with the new state it is
 * applied at once, so the screen never waits for the next stream update.
 */
export function useAction(): Action {
  const [busy, setBusy] = useState(false)

  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    try {
      const result = await work()
      if (isState(result)) useLive.getState().applyState(result)
      return true
    } catch (error: unknown) {
      useLive.getState().notify({ tone: 'error', title: "That didn't work", detail: errorMessage(error) })
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  return { run, busy }
}
