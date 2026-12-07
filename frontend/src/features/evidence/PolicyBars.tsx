import clsx from 'clsx'

import { meanOf, policyStyle, withInterval } from './policy'
import type { MetricSet } from './types'

interface PolicyBarsProps {
  /** policy name -> its metrics, for one scenario */
  results: Record<string, MetricSet>
  policies: readonly string[]
  metric: string
  unit: string
  /** The policy to emphasise. */
  highlight?: string
}

/**
 * One bar per policy on a shared scale, with a whisker for the 95% confidence interval.
 * Shorter is better.
 */
export function PolicyBars({ results, policies, metric, unit, highlight }: PolicyBarsProps) {
  // A policy with no usable number is left out rather than drawn as a bar of zero length.
  const shown = policies.filter((name) => meanOf(results[name]?.[metric]) !== null)
  const top = Math.max(
    ...shown.map((name) => (meanOf(results[name][metric]) ?? 0) + (results[name][metric].ci95 || 0)),
    1,
  )
  const scale = top * 1.04

  return (
    <ol className="max-w-[52rem] space-y-2">
      {shown.map((name) => {
        const stat = results[name][metric]
        const style = policyStyle(name)
        const mean = meanOf(stat) ?? 0
        const width = (mean / scale) * 100
        const interval = stat.ci95 === null || Number.isNaN(stat.ci95) ? 0 : stat.ci95
        return (
          <li key={name} className="grid grid-cols-[13.5rem_minmax(0,1fr)_8.5rem] items-center gap-3 max-md:grid-cols-1 max-md:gap-1">
            <span className={clsx('truncate text-sm', name === highlight ? 'font-bold' : 'text-ink-2')}>
              {style.short}
            </span>
            <span className="relative block h-6" aria-hidden>
              <span
                className={clsx('absolute inset-y-0 left-0 rounded-[3px]', style.hatched && 'hatch')}
                style={
                  style.hatched
                    ? { width: `${width}%`, color: style.color, boxShadow: `inset 0 0 0 1.5px ${style.color}` }
                    : { width: `${width}%`, background: style.color }
                }
              />
              {interval > 0 && (
                <span
                  className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-ink before:absolute before:top-1/2 before:left-0 before:h-2.5 before:w-0.5 before:-translate-y-1/2 before:bg-ink after:absolute after:top-1/2 after:right-0 after:h-2.5 after:w-0.5 after:-translate-y-1/2 after:bg-ink"
                  style={{
                    left: `${((mean - interval) / scale) * 100}%`,
                    width: `${((2 * interval) / scale) * 100}%`,
                  }}
                />
              )}
            </span>
            <span className={clsx('text-sm whitespace-nowrap', name === highlight && 'font-bold')}>
              {withInterval(stat)} <span className="text-ink-3">{unit}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
