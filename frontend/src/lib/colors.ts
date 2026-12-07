/**
 * The palette for places that take a colour as a value rather than a class: chart
 * lines and map lines. Each entry points at a design token in index.css, so charts and
 * the map follow the theme like everything else.
 */
export const COLORS = {
  ink: 'var(--ink)',
  ink2: 'var(--ink-2)',
  ink3: 'var(--ink-3)',
  line: 'var(--line)',
  lineSoft: 'var(--line-soft)',
  surface: 'var(--surface)',
  brand: 'var(--brand)',
  route: 'var(--route)',
  ok: 'var(--ok)',
  danger: 'var(--danger)',
  warn: 'var(--warn)',
} as const

/**
 * The actual colour behind a token, for drawing on a canvas, which cannot read CSS
 * variables by itself.
 */
export function tokenColor(token: string, fallback = '#888888'): string {
  if (typeof document === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  return value || fallback
}
