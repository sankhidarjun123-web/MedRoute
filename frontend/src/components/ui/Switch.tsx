import clsx from 'clsx'

interface SwitchProps {
  /** What is being switched, for screen readers. */
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** The words shown beside the switch for each position. */
  onText?: string
  offText?: string
}

/** An on/off switch for something that takes effect at once. */
export function Switch({ label, checked, onChange, disabled = false, onText = 'Yes', offText = 'No' }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex shrink-0 items-center gap-2 rounded-full text-xs font-semibold disabled:opacity-60"
    >
      <span className={clsx('min-w-[5.2rem] text-right', checked ? 'text-ok' : 'text-danger')}>
        {checked ? onText : offText}
      </span>
      <span
        aria-hidden
        className={clsx(
          'relative h-6 w-10.5 rounded-full transition-colors duration-200',
          checked ? 'bg-ok-fill' : 'bg-ink-3/45',
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200 ease-out',
            checked && 'translate-x-4.5',
          )}
        />
      </span>
    </button>
  )
}
