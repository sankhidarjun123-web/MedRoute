/** How busy an emergency department is, in words and colour. */

export type LoadLevel = 'quiet' | 'steady' | 'busy' | 'full' | 'over'

export interface LoadStyle {
  level: LoadLevel
  label: string
  /** CSS colour for the filled part of a gauge. */
  color: string
}

const STYLES: Record<LoadLevel, Omit<LoadStyle, 'level'>> = {
  quiet: { label: 'Quiet', color: 'var(--color-ok)' },
  steady: { label: 'Steady', color: 'var(--ok)' },
  busy: { label: 'Busy', color: 'var(--color-t3)' },
  full: { label: 'Full', color: 'var(--color-t2)' },
  over: { label: 'Over capacity', color: 'var(--color-danger)' },
}

/** Load 1.0 means every treatment bay is in use and nobody is waiting. */
export function loadLevel(load: number): LoadLevel {
  if (load < 0.5) return 'quiet'
  if (load < 0.8) return 'steady'
  if (load < 1.0) return 'busy'
  if (load < 1.3) return 'full'
  return 'over'
}

export function loadStyle(load: number): LoadStyle {
  const level = loadLevel(load)
  return { level, ...STYLES[level] }
}
