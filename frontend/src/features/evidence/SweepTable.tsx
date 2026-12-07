import { withInterval } from './policy'
import type { Sweep } from './types'

interface SweepTableProps {
  sweep: Sweep
  scenario: string
  scenarioLabel: string
  policy: string
}

const COLUMNS: readonly { metric: string; label: string; hint: string }[] = [
  { metric: 'mean_time_to_care', label: 'Time to care', hint: 'mean, min' },
  { metric: 'p95_time_to_care', label: 'Worst 1 in 20', hint: 'min' },
  { metric: 'reroutes_per_100', label: 'Changes of destination', hint: 'per 100 patients' },
]

/**
 * A sweep whose settings are separate choices rather than points on a scale, shown as a
 * table so that more than one outcome can be compared at once.
 */
export function SweepTable({ sweep, scenario, scenarioLabel, policy }: SweepTableProps) {
  const byVariant = sweep.results[scenario]
  if (!byVariant) return null
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2">
        <span className="block text-sm font-bold">{sweep.title}</span>
        <span className="block text-xs text-ink-3">{scenarioLabel}.</span>
      </figcaption>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-left align-bottom">
            <th scope="col" className="py-2 pr-4 text-xs font-semibold text-ink-3">
              Rule
            </th>
            {COLUMNS.map((column) => (
              <th key={column.metric} scope="col" className="py-2 pl-3 text-right">
                <span className="block text-xs font-semibold text-ink">{column.label}</span>
                <span className="block text-2xs font-normal text-ink-3">{column.hint}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sweep.variants.map((variant) => (
            <tr key={variant} className="border-t border-line-soft">
              <th scope="row" className="py-2 pr-4 text-left font-normal">
                {variant}
              </th>
              {COLUMNS.map((column) => (
                <td key={column.metric} className="py-2 pl-3 text-right whitespace-nowrap">
                  {withInterval(byVariant[variant]?.[policy]?.[column.metric])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
