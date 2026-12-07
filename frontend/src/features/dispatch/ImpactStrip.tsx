import { Timer } from 'lucide-react'

import { plural } from '@/lib/format'
import { useCases } from '@/store/live'

/**
 * The running total for this session: how many minutes sooner patients are expected
 * to reach the right care than if each had simply been driven to the nearest hospital.
 * It answers "is this worth having?" at a glance.
 */
export function ImpactStrip() {
  const cases = useCases()
  if (cases.length === 0) return null

  const saved = Math.round(cases.reduce((total, item) => total + item.baseline.saved_min, 0))
  const reroutes = cases.reduce((total, item) => total + item.reroutes, 0)
  const detail =
    `than the nearest hospital, across ${plural(cases.length, 'patient')}` +
    (reroutes > 0 ? `, ${plural(reroutes, 'reroute')}` : '')

  return (
    <div
      role="group"
      aria-label="This session so far"
      title="Estimated when each ambulance set off: time to the right care at the chosen hospital, against the nearest one."
      className="flex h-10 items-center gap-2.5 rounded-full border border-line-soft bg-surface pr-4 pl-3"
    >
      <Timer className="size-5 shrink-0 text-ok" aria-hidden />
      <div className="min-w-0">
        <p className="display text-sm leading-none font-bold whitespace-nowrap text-ok">{saved} min sooner</p>
        <p className="text-2xs leading-tight whitespace-nowrap text-ink-2">{detail}</p>
      </div>
    </div>
  )
}
