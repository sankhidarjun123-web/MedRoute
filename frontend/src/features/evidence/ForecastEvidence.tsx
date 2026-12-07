import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { Figure } from './parts'
import type { ForecastEvidence as ForecastData, ForecastScores } from './types'
import { COLORS } from '@/lib/colors'

interface ForecastEvidenceProps {
  data: ForecastData
}

const SERIES = [
  { key: 'persistence', label: 'Assume no change', color: COLORS.ink3 },
  { key: 'seasonal', label: 'Usual daily pattern', color: 'color-mix(in srgb, var(--brand) 55%, var(--surface))' },
  { key: 'xgb', label: 'Trained model', color: COLORS.brand },
] as const

const AXIS_TEXT = { fontSize: 12, fill: COLORS.ink3 }

/** Error in percentage points of load: 0.092 becomes "9.2". */
function points(value: number | null): string {
  return value === null ? 'n/a' : `${(value * 100).toFixed(1)} pts`
}

function improvement(scores: ForecastScores): string | undefined {
  const model = scores.xgb.mae
  const baseline = scores.persistence.mae
  if (model === null || baseline === null || baseline <= 0) return undefined
  const gain = 1 - model / baseline
  return `${Math.abs(Math.round(gain * 100))}% ${gain >= 0 ? 'lower' : 'higher'} than assuming no change`
}

interface HorizonRow {
  horizon: string
  persistence: number
  seasonal: number
  xgb: number
}

/** One chart row per horizon band that has a number for all three forecasters. */
function horizonRows(bands: ForecastScores[]): HorizonRow[] {
  const rows: HorizonRow[] = []
  for (const band of bands) {
    const { persistence, seasonal, xgb } = band
    if (persistence.mae === null || seasonal.mae === null || xgb.mae === null) continue
    rows.push({
      horizon: (band.label ?? '').replace('-', ' to '),
      persistence: Number((persistence.mae * 100).toFixed(1)),
      seasonal: Number((seasonal.mae * 100).toFixed(1)),
      xgb: Number((xgb.mae * 100).toFixed(1)),
    })
  }
  return rows
}

/** Whether the load forecast is any better than the two simple guesses it competes with. */
export function ForecastEvidence({ data }: ForecastEvidenceProps) {
  const { overall, by_horizon: byHorizon, ambulances_inbound: inbound } = data.metrics
  const rows = horizonRows(byHorizon)
  const modelLosesEarly = rows.length > 0 && rows[0].xgb > rows[0].persistence
  const topFeatures = data.feature_importance.slice(0, 5)
  const largestShare = Math.max(...topFeatures.map((item) => item.share), 0.01)

  return (
    <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-x-10 gap-y-8 max-lg:grid-cols-1">
      <figure className="min-w-0">
        <figcaption className="mb-2">
          <span className="block text-sm font-bold">Forecast error, by how far ahead it looks</span>
          <span className="block text-xs text-ink-3">
            Average miss in percentage points of load, on {overall.n.toLocaleString()} moments the model never saw.
            Lower is better.
          </span>
        </figcaption>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: -8 }}>
              <CartesianGrid stroke={COLORS.lineSoft} vertical={false} />
              <XAxis dataKey="horizon" tick={AXIS_TEXT} tickLine={false} axisLine={{ stroke: COLORS.line }} />
              <YAxis tick={AXIS_TEXT} tickLine={false} axisLine={false} width={44} domain={[0, 'auto']} />
              <Tooltip
                contentStyle={{ borderRadius: 8, border: `1px solid ${COLORS.line}`, background: COLORS.surface, color: COLORS.ink, fontSize: 12.5 }}
                formatter={(value, name) => [
                  `${Number(value).toFixed(1)} points`,
                  SERIES.find((series) => series.key === name)?.label ?? String(name),
                ]}
              />
              <Legend
                iconType="plainline"
                wrapperStyle={{ fontSize: 12, paddingTop: 4 }}
                formatter={(name) => SERIES.find((series) => series.key === name)?.label ?? String(name)}
              />
              {SERIES.map((series) => (
                <Line
                  key={series.key}
                  type="linear"
                  dataKey={series.key}
                  stroke={series.color}
                  strokeWidth={series.key === 'xgb' ? 3 : 2}
                  dot={{ r: 3, strokeWidth: 0, fill: series.color }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </figure>

      <div className="min-w-0 space-y-6">
        <div className="grid grid-cols-2 gap-5">
          <Figure label="Model's average miss" value={points(overall.xgb.mae)} note={improvement(overall)} />
          <Figure
            label="With ambulances inbound"
            value={points(inbound.xgb.mae)}
            note={improvement(inbound)}
          />
        </div>

        <div>
          <p className="text-sm font-bold">What the model leans on</p>
          <ul className="mt-2 space-y-1.5">
            {topFeatures.map((item) => (
              <li key={item.feature} className="grid grid-cols-[minmax(0,1fr)_6rem_2.5rem] items-center gap-2 text-xs">
                <span className="truncate text-ink-2">{item.feature}</span>
                <span className="h-2 rounded-sm bg-bg">
                  <span
                    className="block h-full rounded-sm bg-brand"
                    style={{ width: `${(item.share / largestShare) * 100}%` }}
                  />
                </span>
                <span className="text-right text-ink-3">{Math.round(item.share * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-sm leading-relaxed text-ink-2">
          {modelLosesEarly
            ? 'Under ten minutes ahead, assuming nothing changes is as good as the model or better: load simply does not move much that fast. '
            : 'The model is ahead at every horizon. '}
          The gain grows the further ahead the forecast looks, and is largest when ambulances are already on
          their way, which is information only the dispatch system has. Trained on {data.trained_on.source}{' '}
          ({data.trained_on.runs.train} runs of {data.trained_on.days_per_run} days).
        </p>
      </div>
    </div>
  )
}
