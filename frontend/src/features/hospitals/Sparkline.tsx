import { COLORS } from '@/lib/colors'

interface SparklineProps {
  /** Load values, oldest first. 1.0 is full capacity. */
  values: readonly number[]
  width?: number
  height?: number
  label: string
}

const TOP_OF_SCALE = 2

/** The past hour of load as a small line, with a faint rule at 100%. */
export function Sparkline({ values, width = 96, height = 28, label }: SparklineProps) {
  if (values.length < 2) return null
  const ceiling = Math.max(TOP_OF_SCALE, ...values)
  const x = (index: number): number => (index / (values.length - 1)) * (width - 4) + 2
  const y = (value: number): number => height - 2 - (value / ceiling) * (height - 4)
  const points = values.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const last = values[values.length - 1]

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <line x1={0} x2={width} y1={y(1)} y2={y(1)} stroke={COLORS.line} strokeDasharray="2 3" />
      <polyline points={points} fill="none" stroke={COLORS.ink} strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(last)} r={2.4} fill={COLORS.ink} />
    </svg>
  )
}
