import clsx from 'clsx'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect } from 'react'

import { useLive, type Toast } from '@/store/live'

const LIFETIME_MS = 6500

const TONES: Record<Toast['tone'], { bar: string; icon: typeof Info; iconColor: string }> = {
  info: { bar: 'bg-brand', icon: Info, iconColor: 'text-brand' },
  good: { bar: 'bg-ok', icon: CircleCheck, iconColor: 'text-ok' },
  warn: { bar: 'bg-warn', icon: TriangleAlert, iconColor: 'text-warn' },
  error: { bar: 'bg-danger', icon: CircleAlert, iconColor: 'text-danger' },
}

function ToastCard({ toast }: { toast: Toast }) {
  const dismiss = useLive((store) => store.dismissToast)
  const selectCase = useLive((store) => store.selectCase)
  const setView = useLive((store) => store.setView)
  const tone = TONES[toast.tone]
  const Icon = tone.icon

  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), LIFETIME_MS)
    return () => window.clearTimeout(timer)
  }, [dismiss, toast.id])

  const openCase = (): void => {
    if (!toast.caseId) return
    selectCase(toast.caseId)
    setView('dispatch')
  }

  return (
    <li
      className="panel pointer-events-auto relative flex w-[22rem] max-w-[calc(100vw-1.5rem)] gap-2.5 overflow-hidden py-2.5 pr-1.5 pl-4"
      style={{ animation: 'rise-in 240ms var(--ease-out-quart)' }}
    >
      <span className={clsx('absolute inset-y-0 left-0 w-1', tone.bar)} aria-hidden />
      <Icon className={clsx('mt-0.5 size-4.5 shrink-0', tone.iconColor)} aria-hidden />
      <div className="min-w-0 flex-1">
        {toast.caseId ? (
          <button type="button" onClick={openCase} className="text-left text-sm font-bold hover:underline">
            {toast.title}
          </button>
        ) : (
          <p className="text-sm font-bold">{toast.title}</p>
        )}
        {toast.detail && <p className="mt-0.5 line-clamp-2 text-xs text-ink-2">{toast.detail}</p>}
      </div>
      <button
        type="button"
        onClick={() => dismiss(toast.id)}
        aria-label="Dismiss"
        className="grid size-7 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink"
      >
        <X className="size-4" aria-hidden />
      </button>
    </li>
  )
}

/**
 * Short-lived notices about things that just happened, announced to screen readers.
 * They sit in the bottom-right corner, clear of the map and of the buttons that were
 * just pressed.
 */
export function Toasts() {
  const toasts = useLive((store) => store.toasts)
  return (
    <ol
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed right-5 bottom-5 z-[1200] flex flex-col gap-2 max-md:right-3 max-md:bottom-20 max-md:left-3"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </ol>
  )
}
