import clsx from 'clsx'
import { LoaderCircle } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

type Variant = 'primary' | 'quiet' | 'ghost' | 'danger' | 'soft' | 'ok'
type Size = 'sm' | 'md' | 'lg'

interface ButtonProps extends ComponentProps<'button'> {
  variant?: Variant
  size?: Size
  /** Shows a spinner and blocks further clicks while something is in progress. */
  busy?: boolean
  icon?: ReactNode
}

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-brand-strong text-white border-transparent shadow-[0_6px_16px_-6px_var(--brand)] hover:brightness-110 active:brightness-95 disabled:bg-surface-3 disabled:text-ink-3 disabled:shadow-none disabled:hover:brightness-100',
  quiet:
    'bg-surface text-ink border-line hover:bg-surface-2 hover:border-ink-3 disabled:text-ink-3 disabled:hover:bg-surface disabled:hover:border-line',
  ghost:
    'bg-transparent text-ink-2 border-transparent hover:bg-surface-3 hover:text-ink disabled:text-ink-3 disabled:hover:bg-transparent',
  danger:
    'bg-surface text-danger border-line hover:border-danger hover:bg-danger-tint disabled:text-ink-3 disabled:hover:border-line disabled:hover:bg-surface',
  soft: 'bg-brand-tint text-brand-strong border-transparent hover:brightness-95 disabled:bg-surface-3 disabled:text-ink-3',
  ok: 'bg-ok-tint text-ok border-transparent hover:brightness-95 disabled:bg-surface-3 disabled:text-ink-3',
}

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-2.5 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-sm gap-2',
  lg: 'h-12 px-5 text-base gap-2.5',
}

export function Button({
  variant = 'quiet',
  size = 'md',
  busy = false,
  icon,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-control border font-semibold whitespace-nowrap',
        'transition-[background-color,border-color,filter,transform] duration-150 select-none active:scale-[0.98]',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
}
