import clsx from 'clsx'
import { useId } from 'react'

interface BrandProps {
  size?: 'md' | 'lg'
  /** Show only the mark, for the narrow side rail. */
  markOnly?: boolean
}

/** The MedRoute mark: a road that bends towards a medical cross. */
export function BrandMark({ large = false }: { large?: boolean }) {
  const gradient = useId()
  return (
    <svg
      aria-hidden
      viewBox="0 0 40 40"
      className={clsx('shrink-0 drop-shadow-[0_4px_10px_rgb(242_84_45/0.35)]', large ? 'size-12' : 'size-9')}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff7a4d" />
          <stop offset="1" stopColor="#d43d1a" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill={`url(#${gradient})`} />
      <path
        d="M9 30c0-9 5-12 12-12"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.75"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeDasharray="0.1 5.2"
      />
      <circle cx="9" cy="30" r="2.6" fill="#fff" />
      <path d="M26 9.5v15M18.5 17h15" stroke="#fff" strokeWidth="4.6" strokeLinecap="round" />
    </svg>
  )
}

export function Brand({ size = 'md', markOnly = false }: BrandProps) {
  const large = size === 'lg'
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark large={large} />
      <span className={clsx('leading-none', markOnly && 'sr-only')}>
        <span className={clsx('display block font-extrabold', large ? 'text-3xl' : 'text-xl')}>
          MedRoute <span className="text-brand">AI</span>
        </span>
        <span className={clsx('mt-1 block font-medium text-ink-3', large ? 'text-sm' : 'text-2xs')}>
          Right hospital. Right now.
        </span>
      </span>
    </span>
  )
}
