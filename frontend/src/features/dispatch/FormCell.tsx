import clsx from 'clsx'
import type { ReactNode } from 'react'

import { FIELD_RULES, type NumericField } from '@/lib/patient'

interface CellProps {
  label: string
  /** How many of the grid's six columns this cell spans. */
  span: 2 | 3 | 4 | 6
  invalid?: boolean
  /**
   * Set when the cell holds several controls (such as a pair of buttons). The cell is
   * then a named group rather than a label, because a label would pass a click on its
   * caption to the first control inside it.
   */
  group?: boolean
  children: ReactNode
}

const SPANS = { 2: 'col-span-2', 3: 'col-span-3', 4: 'col-span-4', 6: 'col-span-6' } as const

/**
 * One box of the form. Together the cells make a ruled grid, like the boxes on a
 * paper patient report.
 */
export function Cell({ label, span, invalid = false, group = false, children }: CellProps) {
  const className = clsx(
    'flex min-w-0 flex-col bg-surface px-2.5 pt-1.5 pb-1 transition-shadow',
    'focus-within:shadow-[inset_0_0_0_2px_var(--color-brand)]',
    invalid && 'shadow-[inset_0_0_0_2px_var(--color-danger)]',
    SPANS[span],
  )
  const caption = <span className="truncate text-2xs text-ink-3">{label}</span>
  if (group) {
    return (
      <div role="group" aria-label={label} className={className}>
        {caption}
        {children}
      </div>
    )
  }
  return (
    <label className={className}>
      {caption}
      {children}
    </label>
  )
}

interface NumberCellProps {
  field: NumericField
  span: 2 | 3
  value: string
  error?: string
  onChange: (field: NumericField, value: string) => void
}

/** A boxed number with its unit, checked against the field's limits. */
export function NumberCell({ field, span, value, error, onChange }: NumberCellProps) {
  const rule = FIELD_RULES[field]
  return (
    <Cell label={rule.label} span={span} invalid={Boolean(error)}>
      <span className="flex items-baseline gap-1">
        <input
          type="number"
          inputMode={rule.whole ? 'numeric' : 'decimal'}
          name={field}
          value={value}
          min={rule.min}
          max={rule.max}
          step={rule.whole ? 1 : 0.1}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'form-error' : undefined}
          onChange={(event) => onChange(field, event.target.value)}
          className="w-full min-w-0 bg-transparent text-lg leading-7 font-bold outline-none"
        />
        <span className="shrink-0 text-2xs text-ink-3">{rule.unit}</span>
      </span>
    </Cell>
  )
}
