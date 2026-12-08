import clsx from 'clsx'
import { ChevronDown, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'

import { DestinationSign } from './DestinationSign'
import { Journey } from './Journey'
import { RaceCard } from './RaceCard'
import { TripStatus } from './TripStatus'
import type { CaseOut, ReviewOut } from '@/api/types'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { HospitalLineup } from '@/features/dispatch/HospitalLineup'
import { describePerson, minutes } from '@/lib/format'
import { useSelectedCase } from '@/store/live'

type Tab = 'summary' | 'hospitals' | 'trip'

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'summary', label: 'Summary' },
  { id: 'hospitals', label: 'Hospitals' },
  { id: 'trip', label: 'Trip' },
]

function statusLine(item: CaseOut): string {
  if (item.status === 'responding') return `Ambulance on the way to the patient, arriving in ${minutes(item.eta_min)}`
  if (item.status === 'en_route') return `On the way, arriving in ${minutes(item.eta_min)}`
  if (item.status === 'arrived') return `Arrived ${item.arrived_clock?.split(' ')[1] ?? ''}, waiting for a treatment bay`
  return `In treatment since ${item.minutes_to_care ?? 0} min after the call`
}

function HoldNote({ review }: { review: ReviewOut }) {
  const why =
    review.reason === 'too_close_to_arrival'
      ? 'the ambulance is almost there'
      : `the gain is under the ${minutes(review.threshold_min)} needed to change course`
  return (
    <p className="flex gap-2 rounded-control bg-sign-tint px-3 py-2 text-xs leading-snug text-ink-2">
      <Info className="mt-px size-3.5 shrink-0 text-sign" aria-hidden />
      <span>
        {review.better_name} now looks about {minutes(review.gain_min)} faster. Staying on course: {why}.
      </span>
    </p>
  )
}

/** The reasons for the choice, with how the urgency was worked out folded away beneath. */
function Why({ item }: { item: CaseOut }) {
  const { explanation, assessment } = item
  const [open, setOpen] = useState(false)
  if (item.status === 'responding') {
    return (
      <section aria-labelledby="why-heading">
        <h3 id="why-heading" className="text-sm font-bold">Ambulance selected · hospital choice pending</h3>
        <p className="mt-2 text-sm leading-relaxed">
          {item.ambulance_registration_no} ({item.ambulance_type}) is responding from {item.ambulance_base_name} for {item.patient.name}. The receiving hospital will be scored when the patient is picked up.
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-ink-2">
          {item.ambulance_match.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </section>
    )
  }
  return (
    <section aria-labelledby="why-heading">
      <h3 id="why-heading" className="text-sm font-bold">
        Why this hospital
      </h3>
      {explanation.narrative && <p className="mt-2 text-sm leading-relaxed">{explanation.narrative}</p>}
      <ul className="mt-2 space-y-2">
        {explanation.reasons.map((reason, index) => (
          <li key={`reason-${index}`} className="flex gap-2.5 text-sm leading-snug">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
            <span>{reason}</span>
          </li>
        ))}
        {explanation.cautions.map((caution, index) => (
          <li key={`caution-${index}`} className="flex gap-2.5 text-sm leading-snug">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>{caution}</span>
          </li>
        ))}
      </ul>

      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? 'urgency-details' : undefined}
        onClick={() => setOpen(!open)}
        className="mt-3 flex items-center gap-1 text-xs font-semibold text-sign hover:underline"
      >
        <ChevronDown className={clsx('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
        How urgent, and how we know
      </button>
      {open && (
        <div id="urgency-details" className="mt-2 rounded-control bg-surface-2 p-3 text-sm leading-snug text-ink-2">
          <p>
            Level {assessment.acuity} of 5 ({assessment.acuity_label.toLowerCase()}),{' '}
            {assessment.source === 'model' ? 'estimated by the trained model' : 'estimated by the early-warning rules'}.
            {item.patient.age >= 16 && <> Early-warning score (NEWS2): {assessment.news2}.</>}
            {assessment.source === 'model' && assessment.rule_acuity !== assessment.acuity && (
              <> The rules alone would have said level {assessment.rule_acuity}.</>
            )}
          </p>
          {assessment.red_flags.length > 0 && (
            <p className="mt-1 font-semibold text-warn">Raised because: {assessment.red_flags.join('; ')}.</p>
          )}
          {assessment.factors.length > 0 && (
            <p className="mt-1 text-xs text-ink-3">
              What weighed most in the model: {assessment.factors.map((factor) => factor.label.toLowerCase()).join(', ')}.
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/** The answer first: where, how much sooner, and why. */
function Summary({ item }: { item: CaseOut }) {
  const moving = item.status === 'en_route'
  const lastReroute = [...item.decisions].reverse().find((decision) => decision.kind === 'reroute')
  return (
    <div className="space-y-3">
      <DestinationSign item={item} />
      {lastReroute && (
        <p
          role="status"
          className="flex gap-2 rounded-control bg-warn-tint px-3 py-2.5 text-sm leading-snug font-semibold shadow-[inset_3px_0_0_var(--warn-fill)]"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>{lastReroute.text}</span>
        </p>
      )}
      {item.declined_by.length > 0 && (
        <p className="rounded-control bg-surface-2 px-3 py-2 text-xs text-ink-2">
          Said it could not take this patient: {item.declined_by.join(', ')}.
        </p>
      )}
      {item.overridden && (
        <p className="rounded-control bg-surface-2 px-3 py-2 text-xs text-ink-2">
          The crew chose this hospital. The system will only step in if it stops accepting ambulances.
        </p>
      )}
      {item.status !== 'responding' && <RaceCard item={item} />}
      {moving && item.review && <HoldNote review={item.review} />}
      <div className="pt-1">
        <Why item={item} />
      </div>
    </div>
  )
}

/** The journey so far as steps, then every decision behind it. */
function Trip({ item }: { item: CaseOut }) {
  return (
    <div className="space-y-5">
      <TripStatus item={item} />
      <section aria-labelledby="log-heading" className="border-t border-line-soft pt-4">
        <h3 id="log-heading" className="text-sm font-bold">
          Every decision
        </h3>
        <p className="mt-0.5 mb-3 text-xs text-ink-3">Kept so the choice can be checked afterwards.</p>
        <Journey decisions={item.decisions} />
      </section>
    </div>
  )
}

/**
 * One ambulance. Three tabs, so the first view is only the answer: where it is going,
 * how much sooner that is, and why. The other hospitals and the trip are one click away.
 */
function CasePanel({ item }: { item: CaseOut }) {
  const [tab, setTab] = useState<Tab>('summary')

  // Arrow keys move between tabs, as they do in any tab strip.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = TABS.findIndex((option) => option.id === tab)
    const moves: Record<string, number> = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: TABS.length - 1 }
    const target = moves[event.key]
    if (target === undefined) return
    event.preventDefault()
    const next = TABS[(target + TABS.length) % TABS.length]
    setTab(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <article aria-label={`Case ${item.id}`}>
      <header className="px-4 pt-3.5">
        <div className="flex items-center gap-2.5">
          <AcuityTag acuity={item.assessment.acuity} size="md" />
          <h2 className="min-w-0 flex-1 truncate font-sans text-base font-bold tracking-normal">
            {item.id}, {item.category_label.toLowerCase()}
          </h2>
        </div>
        <p className="mt-1.5 text-sm text-ink-2">
            {item.patient.name}, {describePerson(item.patient.age, item.patient.sex)}. {statusLine(item)}.
        </p>

        <div
          role="tablist"
          aria-label="About this ambulance"
          onKeyDown={onKeyDown}
          className="mt-3 flex gap-1 rounded-control bg-surface-2 p-1"
        >
          {TABS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              id={`tab-${option.id}`}
              aria-selected={tab === option.id}
              aria-controls="case-details"
              tabIndex={tab === option.id ? 0 : -1}
              onClick={() => setTab(option.id)}
              className={clsx(
                'h-8 flex-1 rounded-[0.5rem] text-sm font-semibold transition-colors',
                tab === option.id ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      <div id="case-details" role="tabpanel" aria-labelledby={`tab-${tab}`} className="px-4 pt-3.5 pb-4">
        {tab === 'summary' && <Summary item={item} />}
        {tab === 'hospitals' && <HospitalLineup item={item} />}
        {tab === 'trip' && <Trip item={item} />}
      </div>
    </article>
  )
}

/** Everything about the selected ambulance. Shows nothing when none is selected. */
export function DecisionPanel() {
  const item = useSelectedCase()
  if (!item) return null
  // Keyed by case, so each ambulance opens on its summary.
  return <CasePanel key={item.id} item={item} />
}
