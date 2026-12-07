/** The five-level urgency scale, with the colours triage tags use for it. */

export type Acuity = 1 | 2 | 3 | 4 | 5

export interface AcuityStyle {
  label: string
  /** Background colour of the tag. */
  color: string
  /** Text colour that stays readable on that background. */
  ink: string
}

const STYLES: Record<Acuity, AcuityStyle> = {
  1: { label: 'Immediate', color: 'var(--color-t1)', ink: '#ffffff' },
  2: { label: 'Emergency', color: 'var(--color-t2)', ink: '#ffffff' },
  3: { label: 'Urgent', color: 'var(--color-t3)', ink: '#201900' },
  4: { label: 'Less urgent', color: 'var(--color-t4)', ink: '#ffffff' },
  5: { label: 'Non-urgent', color: 'var(--color-t5)', ink: '#ffffff' },
}

export function toAcuity(value: number): Acuity {
  const whole = Math.round(value)
  return (whole < 1 ? 1 : whole > 5 ? 5 : whole) as Acuity
}

export function acuityStyle(value: number): AcuityStyle {
  return STYLES[toAcuity(value)]
}
