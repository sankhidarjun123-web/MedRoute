import clsx from 'clsx'

import { acuityStyle } from '@/lib/acuity'

interface AcuityTagProps {
  acuity: number
  size?: 'sm' | 'md' | 'lg'
  /** Show only the number, for tight spaces. The label is still read by screen readers. */
  compact?: boolean
}

const SIZES = {
  sm: { box: 'h-5 text-2xs', number: 'w-5', label: 'px-1.5' },
  md: { box: 'h-7 text-xs', number: 'w-7', label: 'px-2' },
  lg: { box: 'h-9 text-sm', number: 'w-9 text-base', label: 'px-3' },
} as const

/**
 * Urgency shown the way a paper triage tag shows it: a coloured strip with the level
 * number punched out at one end.
 */
export function AcuityTag({ acuity, size = 'md', compact = false }: AcuityTagProps) {
  const style = acuityStyle(acuity)
  const sizing = SIZES[size]
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-stretch overflow-hidden rounded-[0.3rem] font-bold',
        sizing.box,
      )}
      style={{ background: style.color, color: style.ink }}
    >
      <span
        className={clsx('grid place-items-center bg-black/18', sizing.number)}
        aria-hidden={!compact}
      >
        {compact ? <span aria-label={`Urgency ${acuity}, ${style.label}`}>{acuity}</span> : acuity}
      </span>
      {!compact && <span className={clsx('grid place-items-center', sizing.label)}>{style.label}</span>}
    </span>
  )
}
