import clsx from 'clsx'
import { Ambulance, CircleCheck, Flag, Ghost } from 'lucide-react'

import type { CaseOut } from '@/api/types'
import { clamp, minutes, wholeMinutes } from '@/lib/format'
import { ghostLine, ghostPlan, ghostStage, ourRun } from '@/lib/race'
import { useElapsed } from '@/store/live'

interface RaceCardProps {
  item: CaseOut
}

const NOTE =
  'The lower lane never happens. It is worked out from the comparison made when the ambulance set off, and played on the same clock.'

function ourLine(item: CaseOut, done: boolean, finish: number): string {
  if (done) return `In treatment ${wholeMinutes(item.minutes_to_care ?? finish)} min after the call`
  if (item.status === 'arrived') return 'At the hospital, waiting for a treatment bay'
  return `On the road, ${minutes(item.eta_min)} from the hospital`
}

interface LaneProps {
  label: string
  line: string
  /** How far along the lane the runner is, and where its finish flag stands, from 0 to 1. */
  at: number
  finish: number
  done: boolean
  ghost?: boolean
  /** Stretches of the lane to shade, such as the wait for a transfer. */
  stalls?: readonly [number, number][]
}

function Lane({ label, line, at, finish, done, ghost = false, stalls = [] }: LaneProps) {
  const Runner = ghost ? Ghost : Ambulance
  return (
    <div>
      <p className="flex items-baseline justify-between gap-2 text-xs">
        <span className={clsx('font-bold', ghost ? 'text-ink-2' : 'text-ink')}>{label}</span>
        {done && (
          <span className={clsx('flex items-center gap-1 font-semibold', ghost ? 'text-ink-2' : 'text-ok')}>
            <CircleCheck className="size-3.5" aria-hidden />
            {ghost ? 'Would be in care' : 'In care'}
          </span>
        )}
      </p>
      <div className="relative mt-1.5 h-7" aria-hidden>
        <span className="absolute inset-x-0 top-3 h-1.5 rounded-full bg-surface-3" />
        {stalls.map(([from, to]) => (
          <span
            key={from}
            className="hatch absolute top-3 h-1.5 text-warn"
            style={{ left: `${from * 100}%`, width: `${Math.max(0, to - from) * 100}%` }}
          />
        ))}
        <span
          className={clsx('absolute top-3 left-0 h-1.5 rounded-full', ghost ? 'bg-ink-3/55' : 'bg-brand')}
          style={{ width: `${at * 100}%`, transition: 'width 300ms linear' }}
        />
        <Flag
          className={clsx('absolute top-0 size-3.5 -translate-x-0.5', ghost ? 'text-ink-3' : 'text-ok')}
          style={{ left: `${finish * 100}%` }}
        />
        <span
          className={clsx(
            'absolute top-0.5 grid size-6 -translate-x-1/2 place-items-center rounded-full border-2 border-surface shadow',
            ghost ? 'bg-ink-3 text-white' : 'bg-brand text-white',
          )}
          style={{ left: `${at * 100}%`, transition: 'left 300ms linear' }}
        >
          <Runner className="size-3.5" />
        </span>
      </div>
      <p className="mt-0.5 text-xs leading-snug text-ink-2">{line}</p>
    </div>
  )
}

/**
 * The point of the product, live: this patient's journey racing the one they would have
 * had under "drive to the nearest hospital", on the same clock.
 */
export function RaceCard({ item }: RaceCardProps) {
  const pickup = [...item.decisions].reverse().find((decision) => decision.kind === 'dispatch')
  const elapsed = useElapsed(pickup?.minute ?? item.created_minute)
  const { baseline } = item

  if (baseline.nearest_is_choice) {
    return (
      <p className="flex items-start gap-2.5 rounded-control border border-line-soft bg-surface-2 px-3.5 py-3 text-sm">
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
        <span>
          <strong>Here the nearest hospital is also the best one.</strong>{' '}
          <span className="text-ink-2">It can treat this patient and nowhere else would be quicker.</span>
        </span>
      </p>
    )
  }

  const plan = ghostPlan(baseline)
  const stage = ghostStage(plan, elapsed)
  const ours = ourRun(item, elapsed)
  const scale = Math.max(plan.finish, ours.finish, 1)
  const saved = wholeMinutes(ours.done ? plan.finish - ours.finish : baseline.saved_min)
  const why = baseline.why_not.join(', ').toLowerCase()
  const share = (value: number): number => clamp(value / scale, 0, 1)

  return (
    <section
      aria-label="Compared with the nearest hospital"
      title={NOTE}
      className="rounded-[1rem] border border-line-soft bg-surface-2 px-3.5 py-3"
    >
      <p className="flex flex-wrap items-baseline gap-x-2">
        <strong className="display text-xl leading-tight text-ok">
          {saved > 0 ? `About ${saved} min sooner` : 'No slower'}
        </strong>
        <span className="text-xs text-ink-2">than the nearest hospital</span>
      </p>

      <div className="mt-3 space-y-3">
        <Lane
          label={`MedRoute: ${item.destination_name}`}
          line={ourLine(item, ours.done, ours.finish)}
          at={share(ours.at)}
          finish={share(ours.finish)}
          done={ours.done}
        />
        <Lane
          ghost
          label={`Nearest-hospital rule: ${baseline.nearest_name}`}
          line={ghostLine(stage, baseline.nearest_name)}
          at={share(Math.min(elapsed, plan.finish))}
          finish={share(plan.finish)}
          done={stage === 'done'}
          stalls={plan.transfer ? [[share(plan.driveEnd), share(plan.transferEnd)]] : []}
        />
      </div>

      {why && (
        <p className="mt-3 border-t border-line-soft pt-2.5 text-xs leading-snug text-ink-2">
          Why not the nearest: <span className="font-semibold text-ink">{why}</span>.
        </p>
      )}
    </section>
  )
}
