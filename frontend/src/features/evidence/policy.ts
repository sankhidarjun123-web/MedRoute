/** How each policy is named and coloured in the report, and how its numbers are written. */
import type { Stat } from './types'
import { COLORS } from '@/lib/colors'

/** "12.3 ± 0.4", or just the mean when no interval is available. */
export function withInterval(stat: Stat | undefined, digits = 1): string {
  if (!stat || stat.mean === null || Number.isNaN(stat.mean)) return 'n/a'
  const mean = stat.mean.toFixed(digits)
  const spread = stat.ci95
  return typeof spread !== 'number' || Number.isNaN(spread) ? mean : `${mean} ± ${spread.toFixed(digits)}`
}

export interface PolicyStyle {
  short: string
  color: string
  /** The oracle cannot exist in reality, so it is drawn hatched rather than solid. */
  hatched: boolean
}

export const POLICY_STYLES: Record<string, PolicyStyle> = {
  nearest: { short: 'Nearest hospital', color: COLORS.ink3, hatched: false },
  nearest_capable: { short: 'Nearest capable', color: COLORS.ink2, hatched: false },
  medroute_current: { short: 'MedRoute, last-known load', color: 'color-mix(in srgb, var(--brand) 40%, var(--surface))', hatched: false },
  medroute_seasonal: { short: 'MedRoute, seasonal forecast', color: 'color-mix(in srgb, var(--brand) 68%, var(--surface))', hatched: false },
  medroute_xgb: { short: 'MedRoute, ML forecast', color: COLORS.brand, hatched: false },
  oracle: { short: 'Oracle, perfect foresight', color: COLORS.ink, hatched: true },
}

/** The mean as a usable number, or null if it is missing. */
export function meanOf(stat: Stat | undefined): number | null {
  return stat && typeof stat.mean === 'number' && !Number.isNaN(stat.mean) ? stat.mean : null
}

export function policyStyle(name: string): PolicyStyle {
  return POLICY_STYLES[name] ?? { short: name, color: COLORS.ink3, hatched: false }
}
