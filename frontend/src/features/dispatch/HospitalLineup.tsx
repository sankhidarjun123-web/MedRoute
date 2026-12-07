import clsx from 'clsx'
import { Ban, BedDouble, Check, CircleCheck, Navigation, X } from 'lucide-react'

import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { CandidateOut, CaseOut, HospitalOut, NeedOut } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Card'
import { percent, wholeMinutes } from '@/lib/format'
import { useHospitals } from '@/store/live'

interface LineupRowProps {
  candidate: CandidateOut
  hospital: HospitalOut | undefined
  needs: NeedOut[]
  canSwitch: boolean
  busy: boolean
  /** The longest time among the hospitals that can treat the patient: the bar's full width. */
  scale: number
  onSwitch: () => void
}

/** The three parts of the score, drawn to scale: drive, wait, transfer risk. */
function ScoreBar({ candidate, scale }: { candidate: CandidateOut; scale: number }) {
  const share = (value: number): string => `${(Math.max(0, value) / scale) * 100}%`
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden>
      <span className="bg-sign" style={{ width: share(candidate.travel_min) }} />
      <span className="bg-warn-fill" style={{ width: share(candidate.wait_min) }} />
      <span className="bg-danger" style={{ width: share(candidate.risk_min) }} />
    </div>
  )
}

function Badge({ candidate }: { candidate: CandidateOut }) {
  const shape = 'grid h-6 min-w-6 shrink-0 place-items-center rounded-full px-1.5 text-2xs font-bold'
  if (!candidate.feasible) {
    return (
      <span className={clsx(shape, 'bg-surface-3 text-ink-3')}>
        <Ban className="size-3" aria-hidden />
        <span className="sr-only">Ruled out</span>
      </span>
    )
  }
  return (
    <span className={clsx(shape, candidate.is_destination ? 'bg-brand-strong text-white' : 'bg-surface-3 text-ink-2')}>
      <span className="sr-only">Number </span>
      {candidate.rank}
    </span>
  )
}

function LineupRow({ candidate, hospital, needs, canSwitch, busy, scale, onSwitch }: LineupRowProps) {
  const available = new Set(hospital?.capabilities.filter((item) => item.available).map((item) => item.key))
  const must = needs.filter((need) => need.chance >= 1 && need.key !== 'icu_bed')
  return (
    <li
      aria-label={candidate.name}
      className={clsx(
        'rounded-[0.9rem] border px-3 py-2.5',
        candidate.is_destination ? 'border-brand/50 bg-brand-tint/50' : 'border-line-soft',
        !candidate.feasible && 'opacity-80',
      )}
    >
      <div className="flex items-center gap-2.5">
        <Badge candidate={candidate} />
        <h3 className="min-w-0 flex-1 truncate font-sans text-sm font-bold tracking-normal" title={candidate.name}>
          {candidate.name}
        </h3>
        {candidate.feasible && (
          <p className="shrink-0 leading-none">
            <span className="display text-xl font-extrabold">{wholeMinutes(candidate.total_min)}</span>
            <span className="ml-1 text-2xs text-ink-2">min</span>
          </p>
        )}
      </div>

      {candidate.feasible ? (
        <>
          <div className="mt-2">
            <ScoreBar candidate={candidate} scale={scale} />
          </div>
          <p className="mt-1.5 text-2xs text-ink-2">
            {wholeMinutes(candidate.travel_min)} drive, {wholeMinutes(candidate.wait_min)} wait,{' '}
            {wholeMinutes(candidate.risk_min)} transfer risk
          </p>
        </>
      ) : (
        <ul className="mt-1.5 space-y-0.5" aria-label="Why it is ruled out">
          {candidate.excluded_because.map((reason) => (
            <li key={reason} className="text-xs font-semibold text-danger">
              {reason}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1">
        {candidate.is_nearest && <Chip tint="sign">Nearest</Chip>}
        {candidate.is_best && !candidate.is_destination && <Chip tint="ok">Best right now</Chip>}
        {must.map((need) => (
          <Chip key={need.key} tint={available.has(need.key) ? 'ok' : 'danger'} icon={available.has(need.key) ? Check : X}>
            {need.label}
          </Chip>
        ))}
        <Chip tint={candidate.icu_free > 0 ? 'plain' : 'warn'} icon={BedDouble} title="Free intensive-care beds">
          {candidate.icu_free} ICU
        </Chip>
        <Chip tint="plain" title="How full the emergency department will be on arrival">
          {percent(candidate.load_at_arrival)} full
        </Chip>
        <span className="ml-auto">
          {candidate.is_destination ? (
            <span className="flex items-center gap-1 text-xs font-bold text-brand-strong">
              <CircleCheck className="size-3.5" aria-hidden />
              Ambulance is heading here
            </span>
          ) : (
            canSwitch &&
            candidate.feasible && (
              <Button
                size="sm"
                disabled={busy}
                icon={<Navigation className="size-3.5" aria-hidden />}
                aria-label={`Send here instead: ${candidate.name}`}
                onClick={onSwitch}
              >
                Send here instead
              </Button>
            )
          )}
        </span>
      </div>
    </li>
  )
}

/**
 * Every hospital, scored for this one patient, best first. The crew can overrule the
 * choice from here; hospitals that lack something the patient must have come last.
 */
export function HospitalLineup({ item }: { item: CaseOut }) {
  const hospitals = useHospitals()
  const override = useAction()
  const byId = new Map(hospitals.map((hospital) => [hospital.id, hospital]))
  const moving = item.status === 'en_route'
  const scale = Math.max(1, ...item.candidates.filter((candidate) => candidate.feasible).map((candidate) => candidate.total_min))

  return (
    <section aria-labelledby="lineup-heading" className="min-w-0">
      <h3 id="lineup-heading" className="text-sm font-bold">
        {item.status === 'responding' ? 'Hospital choice pending' : `Hospitals for ${item.id}, best first`}
      </h3>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-2">
        {item.status === 'responding' ? 'Hospitals will be scored when the ambulance reaches the patient.' : 'Minutes until the right care begins:'}
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-sign" aria-hidden /> drive
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-warn-fill" aria-hidden /> wait on arrival
        </span>
        <span className="flex items-center gap-1">
          <span className="size-2 rounded-full bg-danger" aria-hidden /> transfer risk
        </span>
      </p>
      <ul className="mt-3 space-y-2">
        {item.candidates.map((candidate) => (
          <LineupRow
            key={candidate.hospital_id}
            candidate={candidate}
            hospital={byId.get(candidate.hospital_id)}
            needs={item.needs}
            canSwitch={moving}
            busy={override.busy}
            scale={scale}
            onSwitch={() => void override.run(() => api.override(item.id, candidate.hospital_id))}
          />
        ))}
      </ul>
    </section>
  )
}
