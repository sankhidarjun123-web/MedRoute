import clsx from 'clsx'

import type { DecisionOut } from '@/api/types'

interface JourneyProps {
  decisions: DecisionOut[]
}

const DOT: Record<string, string> = {
  pickup: 'bg-brand',
  dispatch: 'bg-brand',
  reroute: 'bg-warn',
  replan: 'bg-ink-3',
  override: 'bg-ink',
  ready: 'bg-ok-fill',
  declined: 'bg-danger',
  arrival: 'bg-ok',
  care: 'bg-ok',
}

const KIND_LABELS: Record<string, string> = {
  pickup: 'Patient picked up',
  dispatch: 'Sent',
  reroute: 'Rerouted',
  replan: 'New route',
  override: 'Crew decision',
  ready: 'Hospital ready',
  declined: 'Turned away',
  arrival: 'Arrived',
  care: 'Treatment',
}

/** What happened on this journey, in order. This really is a sequence, so it is shown as one. */
export function Journey({ decisions }: JourneyProps) {
  return (
    <ol className="relative space-y-2.5 before:absolute before:top-1.5 before:bottom-1.5 before:left-[0.3rem] before:w-px before:bg-line">
      {decisions.map((decision, index) => (
        <li key={`${decision.minute}-${decision.kind}-${index}`} className="relative flex gap-3 pl-0">
          <span
            className={clsx('relative z-10 mt-1.5 size-[0.65rem] shrink-0 rounded-full ring-2 ring-surface', DOT[decision.kind] ?? 'bg-ink-3')}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="flex items-baseline gap-2 text-xs">
              <span className="font-bold">{decision.clock.split(' ')[1]}</span>
              <span className="text-ink-3">{KIND_LABELS[decision.kind] ?? decision.kind}</span>
            </p>
            <p className="text-sm leading-snug text-ink-2">{decision.text}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}
