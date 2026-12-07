import clsx from 'clsx'
import type { KeyboardEvent } from 'react'

export interface SegmentOption<T extends string | number> {
  value: T
  label: string
  /** A fuller description for screen readers and the hover tooltip. */
  title?: string
}

interface SegmentedProps<T extends string | number> {
  label: string
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  disabled?: boolean
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/**
 * A row of mutually exclusive choices, like the buttons on a car radio.
 *
 * It behaves as a radio group should: Tab reaches the group once, and the arrow keys
 * move between the choices.
 */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  size = 'md',
  disabled = false,
}: SegmentedProps<T>) {
  const selectedIndex = options.findIndex((option) => option.value === value)
  // If nothing matches, the first choice is the one Tab lands on.
  const tabStop = selectedIndex === -1 ? 0 : selectedIndex

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = STEPS[event.key]
    if (step === undefined || disabled || options.length === 0) return
    event.preventDefault()
    const next = (tabStop + step + options.length) % options.length
    onChange(options[next].value)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-flex rounded-control border border-line bg-bg p-0.5"
    >
      {options.map((option, index) => {
        const selected = index === selectedIndex
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={index === tabStop ? 0 : -1}
            title={option.title}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={clsx(
              'rounded-[0.3rem] font-semibold transition-colors duration-150',
              size === 'sm' ? 'h-6 min-w-8 px-1.5 text-2xs' : 'h-7 min-w-9 px-2.5 text-xs',
              selected ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--color-line)]' : 'text-ink-2 hover:text-ink',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
