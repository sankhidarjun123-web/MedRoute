import clsx from 'clsx'
import { Check } from 'lucide-react'

import type { CaseOut } from '@/api/types'
import { tripSteps, type TripStep } from '@/lib/handover'

const STATE_WORDS: Record<TripStep['state'], string> = { done: 'Done', now: 'Happening now', next: 'Still to come' }

/**
 * Where the patient is in their journey, from the call to the start of treatment.
 * This is a real sequence, so it is drawn as one: a line of steps, ticked off in order.
 */
export function TripStatus({ item }: { item: CaseOut }) {
  const steps = tripSteps(item)
  return (
    <ol aria-label="Trip status" className="relative">
      {steps.map((step, index) => (
        <li key={step.key} className="relative flex gap-3 pb-3.5 last:pb-0">
          {index < steps.length - 1 && (
            <span
              aria-hidden
              className={clsx(
                'absolute top-5 bottom-0 left-[0.56rem] w-0.5 rounded-full',
                step.state === 'done' ? 'bg-ok-fill' : 'bg-line',
              )}
            />
          )}
          <span
            aria-hidden
            className={clsx(
              'relative z-10 mt-0.5 grid size-[1.2rem] shrink-0 place-items-center rounded-full',
              step.state === 'done' && 'bg-ok-fill text-white',
              step.state === 'now' && 'bg-brand text-white ring-4 ring-brand-tint',
              step.state === 'next' && 'border-2 border-line bg-surface',
            )}
          >
            {step.state === 'done' && <Check className="size-3" strokeWidth={3.5} />}
            {step.state === 'now' && <span className="size-1.5 rounded-full bg-white" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="sr-only">{STATE_WORDS[step.state]}: </span>
            <span
              className={clsx(
                'block text-sm leading-tight font-semibold',
                step.state === 'next' && 'font-medium text-ink-3',
                step.state === 'now' && 'text-brand-strong',
              )}
            >
              {step.label}
            </span>
            {step.detail && <span className="mt-0.5 block text-xs text-ink-2">{step.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}
