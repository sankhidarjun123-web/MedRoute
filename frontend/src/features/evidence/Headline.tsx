import { meanOf } from './policy'
import type { Experiments, MetricSet } from './types'

interface HeadlineProps {
  data: Experiments
}

interface KeyFigure {
  value: string
  claim: string
  detail: string
}

const OURS = 'medroute_xgb'

function whole(value: number): string {
  return `${Math.round(value)}`
}

/** The three results worth remembering, each written as a before and after. */
function keyFigures(normal: Record<string, MetricSet>): KeyFigure[] {
  const figures: KeyFigure[] = []
  const pair = (metric: string): [number, number] | null => {
    const ours = meanOf(normal[OURS]?.[metric])
    const nearest = meanOf(normal.nearest?.[metric])
    return ours === null || nearest === null ? null : [ours, nearest]
  }

  const time = pair('mean_time_to_care')
  if (time && time[1] > 0) {
    figures.push({
      value: `${whole((1 - time[0] / time[1]) * 100)}%`,
      claim: 'less time until the right care begins',
      detail: `${time[0].toFixed(1)} min on average, against ${time[1].toFixed(1)} min when every ambulance drives to the nearest hospital.`,
    })
  }
  const critical = pair('critical_within_target')
  if (critical) {
    figures.push({
      value: `${whole(critical[0])}%`,
      claim: 'of critical patients in care within 30 minutes',
      detail: `Up from ${whole(critical[1])}% with nearest-hospital routing.`,
    })
  }
  const transfers = pair('transferred')
  if (transfers) {
    figures.push({
      value: `${transfers[0].toFixed(1)}%`,
      claim: 'of patients need moving to a second hospital',
      detail: `Down from ${transfers[1].toFixed(1)}%. A transfer is the costliest mistake a dispatcher can make.`,
    })
  }
  return figures
}

/** The answer first: what the simulation study found, before any of the working. */
export function Headline({ data }: HeadlineProps) {
  const figures = keyFigures(data.main.normal ?? {})
  if (figures.length === 0) return null
  return (
    <ul className="grid gap-px overflow-hidden rounded-panel border border-line bg-line md:grid-cols-3">
      {figures.map((figure) => (
        <li key={figure.claim} className="bg-surface-2 px-5 py-5">
          <p className="display text-[3.2rem] leading-none font-extrabold text-ok">{figure.value}</p>
          <p className="mt-2 text-base leading-snug font-bold">{figure.claim}</p>
          <p className="mt-1 text-sm leading-snug text-ink-2">{figure.detail}</p>
        </li>
      ))}
    </ul>
  )
}
