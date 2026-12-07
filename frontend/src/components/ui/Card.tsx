import clsx from 'clsx'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export type Tint = 'brand' | 'sign' | 'ok' | 'warn' | 'danger' | 'plain'

const TINTS: Record<Tint, string> = {
  brand: 'bg-brand-tint text-brand-strong',
  sign: 'bg-sign-tint text-sign',
  ok: 'bg-ok-tint text-ok',
  warn: 'bg-warn-tint text-warn',
  danger: 'bg-danger-tint text-danger',
  plain: 'bg-surface-3 text-ink-2',
}

interface IconTileProps {
  icon: LucideIcon
  tint?: Tint
  size?: 'sm' | 'md' | 'lg'
}

const TILE_SIZES = { sm: 'size-8', md: 'size-10', lg: 'size-12' } as const
const ICON_SIZES = { sm: 'size-4', md: 'size-5', lg: 'size-6' } as const

/** An icon in a tinted square: the same shape wherever an icon introduces something. */
export function IconTile({ icon: Icon, tint = 'brand', size = 'md' }: IconTileProps) {
  return (
    <span aria-hidden className={clsx('icon-tile', TILE_SIZES[size], TINTS[tint])}>
      <Icon className={ICON_SIZES[size]} />
    </span>
  )
}

interface CardProps {
  title: string
  /** One line saying what the card is for. */
  hint?: string
  icon?: LucideIcon
  tint?: Tint
  /** Something for the top-right corner, such as a button or a count. */
  action?: ReactNode
  /** An id for the heading, so a region can be labelled by it. */
  headingId?: string
  className?: string
  bodyClassName?: string
  children: ReactNode
}

/** A titled card: the standard container for one topic on a screen. */
export function Card({ title, hint, icon, tint, action, headingId, className, bodyClassName, children }: CardProps) {
  return (
    <section aria-labelledby={headingId} className={clsx('panel flex min-w-0 flex-col', className)}>
      <header className="flex items-start gap-3 px-4 pt-4">
        {icon && <IconTile icon={icon} tint={tint} size="sm" />}
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="font-sans text-base leading-tight font-bold tracking-normal">
            {title}
          </h2>
          {hint && <p className="mt-0.5 text-xs leading-snug text-ink-3">{hint}</p>}
        </div>
        {action}
      </header>
      <div className={clsx('min-h-0 flex-1 px-4 pt-3 pb-4', bodyClassName)}>{children}</div>
    </section>
  )
}

interface StatTileProps {
  icon: LucideIcon
  tint?: Tint
  label: string
  value: ReactNode
  /** Smaller text after the value, such as "of 20". */
  unit?: string
  note?: string
}

/** One headline number with the icon and words that say what it counts. */
export function StatTile({ icon, tint = 'sign', label, value, unit, note }: StatTileProps) {
  return (
    <div className="panel flex items-center gap-3.5 px-4 py-3.5">
      <IconTile icon={icon} tint={tint} size="lg" />
      <div className="min-w-0">
        <p className="truncate text-xs font-medium text-ink-2">{label}</p>
        <p className="mt-0.5 flex items-baseline gap-1.5 leading-none">
          <span className="display text-2xl font-extrabold">{value}</span>
          {unit && <span className="text-sm font-semibold text-ink-3">{unit}</span>}
        </p>
        {note && <p className="mt-1 truncate text-2xs text-ink-3">{note}</p>}
      </div>
    </div>
  )
}

interface ChipProps {
  tint?: Tint
  icon?: LucideIcon
  children: ReactNode
  title?: string
  /** Crossed out, for something that is normally there but is not right now. */
  struck?: boolean
}

/** A small label for a fact about something: a capability, a status, a reason. */
export function Chip({ tint = 'plain', icon: Icon, children, title, struck = false }: ChipProps) {
  return (
    <span
      title={title}
      className={clsx(
        'inline-flex h-6 max-w-full items-center gap-1 rounded-full px-2 text-2xs font-semibold whitespace-nowrap',
        TINTS[tint],
        struck && 'line-through',
      )}
    >
      {Icon && <Icon className="size-3 shrink-0" aria-hidden />}
      <span className="truncate">{children}</span>
    </span>
  )
}
