/** Small, pure helpers for turning numbers into the words shown on screen. */

/** "14 min", or "under 1 min" for anything that rounds to zero. */
export function minutes(value: number): string {
  const whole = Math.round(value)
  return whole < 1 ? 'under 1 min' : `${whole} min`
}

/** Just the number of whole minutes, for places where the unit is shown separately. */
export function wholeMinutes(value: number): number {
  return Math.max(0, Math.round(value))
}

/** Load as a percentage: 1.19 becomes "119%". */
export function percent(share: number): string {
  return `${Math.round(share * 100)}%`
}

/** A chance as people say it: 0.25 becomes "1 in 4". */
export function oneIn(chance: number): string {
  if (chance >= 0.995) return 'always'
  if (chance <= 0) return 'never'
  return `1 in ${Math.max(2, Math.round(1 / chance))}`
}

/** "58-year-old man", "4-year-old girl". */
export function describePerson(age: number, sex: 'F' | 'M'): string {
  const noun = age < 16 ? (sex === 'M' ? 'boy' : 'girl') : sex === 'M' ? 'man' : 'woman'
  return `${age}-year-old ${noun}`
}

/** Simulation speed as a multiple of real time: 0.25 simulated minutes a second is "15x". */
export function speedLabel(simMinutesPerSecond: number): string {
  return `${Math.round(simMinutesPerSecond * 60)}x`
}

/** A signed whole number with its sign always shown: "+3", "-2", "0". */
export function signed(value: number): string {
  const whole = Math.round(value)
  return whole > 0 ? `+${whole}` : `${whole}`
}

/** Lower-cases only the first letter, so "Free ICU bed" becomes "free ICU bed", not "free icu bed". */
export function lowerFirst(text: string): string {
  if (/^[A-Z]{2}/.test(text)) return text // an abbreviation such as "ICU" keeps its capitals
  return text.charAt(0).toLowerCase() + text.slice(1)
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}
