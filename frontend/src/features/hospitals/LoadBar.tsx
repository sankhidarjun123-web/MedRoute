import clsx from 'clsx'

import { clamp, percent } from '@/lib/format'
import { loadStyle } from '@/lib/load'

interface LoadBarProps {
  load: number
  /** A second, thinner marker: for example the load in the last status report. */
  marker?: number
  /** The largest load the bar can show. Anything beyond is drawn as full. */
  scaleMax?: number
  size?: 'sm' | 'md'
}

const DEFAULT_SCALE = 2

/**
 * How busy an emergency department is. The tick marks 100%: every bay in use.
 * Anything past the tick is a queue, and is hatched.
 */
export function LoadBar({ load, marker, scaleMax = DEFAULT_SCALE, size = 'md' }: LoadBarProps) {
  const style = loadStyle(load)
  const filled = clamp(load / scaleMax, 0, 1) * 100
  const capacity = (1 / scaleMax) * 100
  const queue = Math.max(0, filled - capacity)
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={Math.round(scaleMax * 100)}
      aria-valuenow={Math.round(load * 100)}
      aria-valuetext={`${percent(load)}, ${style.label.toLowerCase()}`}
      className={clsx('relative w-full overflow-hidden rounded-sm bg-bg', size === 'sm' ? 'h-2' : 'h-3')}
    >
      <div
        className="absolute inset-y-0 left-0 transition-[width] duration-500"
        style={{ width: `${Math.min(filled, capacity)}%`, background: style.color }}
      />
      {queue > 0 && (
        <div
          className="hatch absolute inset-y-0 transition-[width] duration-500"
          style={{ left: `${capacity}%`, width: `${queue}%`, color: style.color, backgroundColor: 'var(--color-danger-tint)' }}
        />
      )}
      <div className="absolute inset-y-0 w-px bg-ink/70" style={{ left: `${capacity}%` }} aria-hidden />
      {marker !== undefined && (
        <div
          className="absolute -inset-y-0.5 w-0.5 bg-ink"
          style={{ left: `calc(${clamp(marker / scaleMax, 0, 1) * 100}% - 1px)` }}
          aria-hidden
        />
      )}
    </div>
  )
}
