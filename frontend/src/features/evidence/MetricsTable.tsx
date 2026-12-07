import clsx from 'clsx'

import { policyStyle, withInterval } from './policy'
import type { MetricSet } from './types'

interface MetricsTableProps {
  results: Record<string, MetricSet>
  policies: readonly string[]
  highlight?: string
}

const COLUMNS: readonly { metric: string; label: string; hint: string }[] = [
  { metric: 'mean_time_to_care', label: 'Time to care', hint: 'mean, min' },
  { metric: 'p95_time_to_care', label: 'Worst 1 in 20', hint: '95th percentile, min' },
  { metric: 'critical_within_target', label: 'Critical in care', hint: 'within 30 min, %' },
  { metric: 'transferred', label: 'Needed a transfer', hint: '%' },
  { metric: 'arrived_full', label: 'Arrived at a full ED', hint: '%' },
  { metric: 'mean_transport', label: 'Ambulance tied up', hint: 'mean drive, min' },
]

/** Every measured outcome for one scenario. Each cell is the mean ± its 95% interval. */
export function MetricsTable({ results, policies, highlight }: MetricsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[58rem] border-collapse text-sm">
        <thead>
          <tr className="text-left align-bottom">
            <th scope="col" className="py-2 pr-4 text-xs font-semibold text-ink-3">
              Policy
            </th>
            {COLUMNS.map((column) => (
              <th key={column.metric} scope="col" className="py-2 pr-4 text-right">
                <span className="block text-xs font-semibold text-ink">{column.label}</span>
                <span className="block text-2xs font-normal text-ink-3">{column.hint}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {policies
            .filter((name) => results[name])
            .map((name) => (
              <tr key={name} className={clsx('border-t border-line-soft', name === highlight && 'bg-brand-tint/60')}>
                <th scope="row" className={clsx('py-2 pr-4 text-left', name === highlight ? 'font-bold' : 'font-normal')}>
                  <span className="flex items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: policyStyle(name).color }} aria-hidden />
                    {policyStyle(name).short}
                  </span>
                </th>
                {COLUMNS.map((column) => (
                  <td key={column.metric} className="py-2 pr-4 text-right whitespace-nowrap">
                    {withInterval(results[name][column.metric])}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  )
}
