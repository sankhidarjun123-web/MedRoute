import { useId, useRef, type ReactNode } from 'react'

import { Button } from './Button'
import { useDialog } from '@/lib/useDialog'

interface ConfirmDialogProps {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Asks before doing something that throws work away. Escape or a click outside
 * cancels; focus starts on Cancel, so a stray Enter does no harm.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, busy, onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useDialog(open, onCancel, cancel)

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[2100] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
      style={{ animation: 'fade-in 140ms ease-out' }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="panel w-full max-w-[25rem] p-5"
        style={{ animation: 'rise-in 200ms var(--ease-out-quart)' }}
      >
        <h2 id={titleId} className="text-lg font-extrabold">
          {title}
        </h2>
        <div className="mt-1.5 text-sm leading-relaxed text-ink-2">{children}</div>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancel} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
