import { useEffect, useState } from 'react'

import { api } from '@/api/client'
import type { PatientIn, PreviewOut } from '@/api/types'

const DEBOUNCE_MS = 220

interface Fetched {
  /** The exact patient this assessment was made for. */
  key: string
  preview: PreviewOut
}

/**
 * The system's assessment of the patient in the form, refreshed a moment after typing
 * stops.
 *
 * It returns null while the form is incomplete, while a new assessment is on its way,
 * and when the server cannot be reached. An assessment is only ever shown for the values
 * it was made from: showing the urgency of the previous values next to edited vital
 * signs would be worse than showing nothing.
 */
export function usePreview(patient: PatientIn | null): PreviewOut | null {
  const [fetched, setFetched] = useState<Fetched | null>(null)
  // Comparing by content means retyping the same value does not ask again.
  const key = patient ? JSON.stringify(patient) : null

  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api
        .preview(JSON.parse(key) as PatientIn, controller.signal)
        .then((preview) => setFetched({ key, preview }))
        .catch(() => {
          // Failed or cancelled: nothing is stored, so nothing stale can be shown.
        })
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [key])

  return fetched !== null && fetched.key === key ? fetched.preview : null
}
