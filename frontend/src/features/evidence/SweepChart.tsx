import { CartesianGrid, ErrorBar, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { meanOf, policyStyle } from './policy'
import type { Sweep } from './types'
import { COLORS } from '@/lib/colors'

interface SweepChartProps {
  sweep: Sweep
  scenario: string
  scenarioLabel: string
  /** Policies to leave off the chart, for example one that the setting cannot affect. */
  hide?: readonly string[]
  /** Fit the vertical axis to the data instead of starting it at zero. */
  zoom?: boolean
  note?: string
}

const METRIC = 'mean_time_to_care'
const AXIS_TEXT = { fontSize: 12, fill: COLORS.ink3 }

/** How mean time to care moves as one assumption is varied, one line per policy. */
export function SweepChart({ sweep, scenario, scenarioLabel, hide = [], zoom = false, note }: SweepChartProps) {
  const byVariant = sweep.results[scenario]
  if (!byVariant) return null
  const policies = sweep.policies.filter((policy) => !hide.includes(policy))

  const rows = sweep.variants.map((variant) => {
    const row: Record<string, string | number> = { variant }
    for (const policy of policies) {
      const stat = byVariant[variant]?.[policy]?.[METRIC]
      const mean = meanOf(stat)
      if (stat && mean !== null) {
        row[policy] = Number(mean.toFixed(2))
        row[`${policy}_ci`] = stat.ci95 === null || Number.isNaN(stat.ci95) ? 0 : Number(stat.ci95.toFixed(2))
      }
    }
    return row
  })

  return (
    <figure className="min-w-0">
      <figcaption className="mb-2">
        <span className="block text-sm font-bold">{sweep.title}</span>
        <span className="block text-xs text-ink-3">
          {scenarioLabel}. Mean time to care, minutes.{zoom && ' The axis does not start at zero.'}
        </span>
      </figcaption>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: -8 }}>
            <CartesianGrid stroke={COLORS.lineSoft} vertical={false} />
            <XAxis dataKey="variant" tick={AXIS_TEXT} tickLine={false} axisLine={{ stroke: COLORS.line }} />
            <YAxis
              tick={AXIS_TEXT}
              tickLine={false}
              axisLine={false}
              width={44}
              domain={zoom ? [(low: number) => Math.floor(low - 1), (high: number) => Math.ceil(high + 1)] : [0, 'auto']}
            />
            <Tooltip
              contentStyle={{ borderRadius: 8, border: `1px solid ${COLORS.line}`, background: COLORS.surface, color: COLORS.ink, fontSize: 12.5 }}
              formatter={(value, name) => [`${Number(value).toFixed(1)} min`, policyStyle(String(name)).short]}
            />
            <Legend
              iconType="plainline"
              wrapperStyle={{ fontSize: 12, paddingTop: 4 }}
              formatter={(name) => policyStyle(String(name)).short}
            />
            {policies.map((policy) => (
              <Line
                key={policy}
                type="linear"
                dataKey={policy}
                stroke={policyStyle(policy).color}
                strokeWidth={policy === 'medroute_xgb' ? 3 : 2}
                dot={{ r: 3, strokeWidth: 0, fill: policyStyle(policy).color }}
                isAnimationActive={false}
              >
                <ErrorBar dataKey={`${policy}_ci`} width={4} strokeWidth={1.2} stroke={policyStyle(policy).color} />
              </Line>
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {note && <p className="mt-2 text-xs leading-relaxed text-ink-2">{note}</p>}
    </figure>
  )
}
