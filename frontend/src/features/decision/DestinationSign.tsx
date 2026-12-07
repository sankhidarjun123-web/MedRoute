import clsx from 'clsx'
import { Ambulance, CircleCheck, Hospital, TriangleAlert } from 'lucide-react'

import type { CaseOut } from '@/api/types'
import { wholeMinutes } from '@/lib/format'

interface DestinationSignProps {
  item: CaseOut
}

interface Headline {
  value: number
  caption: string
}

function headline(item: CaseOut, total: number): Headline {
  if (item.status === 'responding') return { value: wholeMinutes(item.eta_min), caption: 'min to patient' }
  if (item.status === 'in_care' && item.minutes_to_care !== null) {
    return { value: item.minutes_to_care, caption: 'min from call to treatment' }
  }
  if (item.status === 'arrived' && item.minutes_to_arrival !== null) {
    return { value: item.minutes_to_arrival, caption: 'min to arrive, now waiting' }
  }
  return { value: wholeMinutes(total), caption: 'min to the right care' }
}

/** A heartbeat trace across the card: decoration only, and still for anyone who prefers no motion. */
function Pulse() {
  return (
    <svg aria-hidden viewBox="0 0 400 60" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-1 h-12 w-full opacity-[0.16]">
      <path
        className="pulse-line"
        d="M0 40h120l10-8 10 8h20l8-30 12 48 10-28 8 10h40l10-6 10 6h142"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * The recommendation: the one loud card on the screen. It flips over when the
 * destination changes, so a reroute cannot be missed.
 */
export function DestinationSign({ item }: DestinationSignProps) {
  const destination = item.candidates.find((candidate) => candidate.is_destination)
  const total = destination?.total_min ?? item.eta_min
  const { value, caption } = headline(item, total)
  const moving = item.status === 'en_route'

  return (
    <div
      key={item.destination_id}
      className={clsx(
        'relative overflow-hidden rounded-sign px-4.5 pt-4 pb-4 shadow-lift',
        // The warning version is amber, so its text is dark; the main card's is white.
        item.fallback ? 'bg-warn-fill text-[#1c0f00]' : 'hero',
      )}
      style={{ animation: 'sign-flip 480ms var(--ease-out-quart)', transformOrigin: 'center top' }}
    >
      {!item.fallback && <Pulse />}
      <div className="relative flex items-start gap-3">
        <span aria-hidden className="icon-tile size-10 bg-white/18">
          {item.status === 'responding' ? <Ambulance className="size-5" /> : item.fallback ? <TriangleAlert className="size-5" /> : <Hospital className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold opacity-80">
            {item.status === 'responding' ? 'Ambulance responding to' : item.fallback ? 'Closest emergency department' : moving ? 'Take this patient to' : 'Taken to'}
          </p>
          <p className="display mt-0.5 text-lg leading-[1.15] font-extrabold text-balance">{item.destination_name}</p>
        </div>
        <p className="shrink-0 text-right">
          <span className="display block text-hero font-extrabold" aria-hidden>
            {value}
          </span>
          <span className="sr-only">{value} </span>
          <span className="mt-1 block max-w-[6.5rem] text-2xs leading-tight font-semibold opacity-85">{caption}</span>
        </p>
      </div>

      {moving && destination && (
        <dl className="relative mt-3.5 grid grid-cols-3 gap-2 text-2xs">
          {[
            ['Drive', destination.travel_min],
            ['Wait on arrival', destination.wait_min],
            ['Transfer risk', destination.risk_min],
          ].map(([label, minutes]) => (
            <div key={label} className="rounded-[0.7rem] bg-white/14 px-2.5 py-1.5">
              <dt className="opacity-80">{label}</dt>
              <dd className="text-base leading-tight font-bold">{wholeMinutes(minutes as number)} min</dd>
            </div>
          ))}
        </dl>
      )}

      {moving && item.hospital_ready && (
        <p className="relative mt-3 flex items-center gap-1.5 text-xs font-semibold">
          <CircleCheck className="size-4" aria-hidden />
          The hospital has confirmed it is ready
        </p>
      )}
    </div>
  )
}
