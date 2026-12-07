import clsx from 'clsx'
import { Bell, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { EventOut, Tone } from '@/api/types'
import { useEvents, useLive } from '@/store/live'

const TONES: Record<Tone, { icon: LucideIcon; color: string; word: string }> = {
  info: { icon: Info, color: 'text-sign', word: 'Note' },
  good: { icon: CircleCheck, color: 'text-ok', word: 'Good news' },
  warn: { icon: TriangleAlert, color: 'text-warn', word: 'Warning' },
}

const SHOWN = 14

function AlertRow({ event, fresh, onOpen }: { event: EventOut; fresh: boolean; onOpen: () => void }) {
  const tone = TONES[event.tone]
  const body = (
    <>
      <tone.icon className={clsx('mt-0.5 size-4 shrink-0', tone.color)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-sm leading-snug font-semibold">
            <span className="sr-only">{tone.word}: </span>
            {event.title}
          </span>
          <span className="shrink-0 font-mono text-2xs text-ink-3">{event.clock.split(' ')[1]}</span>
        </span>
        {event.detail && <span className="mt-0.5 line-clamp-2 block text-xs text-ink-2">{event.detail}</span>}
      </span>
    </>
  )
  const shape = clsx('flex w-full gap-2.5 rounded-control px-2.5 py-2 text-left', fresh && 'bg-brand-tint/60')
  return (
    <li>
      {event.case_id ? (
        <button type="button" onClick={onOpen} className={clsx(shape, 'transition-colors hover:bg-surface-3')}>
          {body}
        </button>
      ) : (
        <div className={shape}>{body}</div>
      )}
    </li>
  )
}

/** The bell: everything that has happened lately, newest first, with a count of what is new. */
export function AlertsMenu() {
  const events = useEvents()
  const seen = useLive((store) => store.seenEventId)
  const markSeen = useLive((store) => store.markAlertsSeen)
  const openCase = useLive((store) => store.openCase)
  const [open, setOpen] = useState(false)
  /** What counted as new at the moment the list was opened, so it stays marked while open. */
  const [seenAtOpen, setSeenAtOpen] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const bell = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const unread = events.filter((event) => event.id > seen).length
  const newest = events[0]?.id ?? 0

  // Anything that arrives while the list is open has been seen as well.
  useEffect(() => {
    if (open) markSeen()
  }, [open, newest, markSeen])

  useEffect(() => {
    if (!open) return
    // Keyboard users land in the list when it opens, and back on the bell when it closes.
    list.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setOpen(false)
      bell.current?.focus()
    }
    const onPointer = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  const toggle = (): void => {
    if (!open) {
      setSeenAtOpen(seen)
      markSeen()
    }
    setOpen(!open)
  }

  return (
    <div ref={root} className="relative">
      <button
        ref={bell}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unread > 0 ? `Alerts, ${unread} new` : 'Alerts'}
        title="Alerts"
        className="relative grid size-10 place-items-center rounded-full border border-line-soft bg-surface text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
      >
        <Bell className="size-[1.15rem]" aria-hidden />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 grid h-[1.15rem] min-w-[1.15rem] place-items-center rounded-full bg-brand px-1 text-[0.62rem] leading-none font-bold text-white ring-2 ring-bg"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={list}
          tabIndex={-1}
          role="dialog"
          aria-label="Alerts"
          className="panel absolute top-12 right-0 z-[900] w-[23rem] max-w-[calc(100vw-2rem)] p-2 shadow-lift outline-none"
          style={{ animation: 'pop-in 140ms var(--ease-out-quart)', transformOrigin: 'top right' }}
        >
          <p className="px-2.5 pt-1.5 pb-2 text-sm font-bold">What just happened</p>
          {events.length === 0 ? (
            <p className="px-2.5 pb-3 text-sm text-ink-2">Nothing yet. Send an ambulance and its story appears here.</p>
          ) : (
            <ol className="scroll-quiet max-h-[60vh] space-y-0.5 overflow-y-auto">
              {events.slice(0, SHOWN).map((event) => (
                <AlertRow
                  key={event.id}
                  event={event}
                  fresh={event.id > seenAtOpen}
                  onOpen={() => {
                    if (event.case_id) openCase(event.case_id)
                    setOpen(false)
                  }}
                />
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
