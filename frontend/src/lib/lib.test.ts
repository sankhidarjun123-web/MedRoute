import { describe, expect, it } from 'vitest'

import { acuityStyle, toAcuity } from './acuity'
import { clamp, describePerson, lowerFirst, minutes, oneIn, percent, plural, signed, speedLabel, wholeMinutes } from './format'
import { randomPointIn, routeAhead } from './geo'
import { loadLevel, loadStyle } from './load'
import { FIELD_RULES, parseForm, sameForm, toForm } from './patient'
import type { LatLon } from '@/api/types'
import { patient } from '@/test/fixtures'

describe('format', () => {
  it('writes minutes the way people say them', () => {
    expect(minutes(13.6)).toBe('14 min')
    expect(minutes(0.3)).toBe('under 1 min')
    expect(wholeMinutes(-2)).toBe(0)
    expect(wholeMinutes(7.5)).toBe(8)
  })

  it('writes load as a percentage', () => {
    expect(percent(1.194)).toBe('119%')
    expect(percent(0)).toBe('0%')
  })

  it('turns a chance into "1 in N"', () => {
    expect(oneIn(0.25)).toBe('1 in 4')
    expect(oneIn(0.15)).toBe('1 in 7')
    expect(oneIn(1)).toBe('always')
    expect(oneIn(0)).toBe('never')
    expect(oneIn(0.9)).toBe('1 in 2') // never claims "1 in 1" for something uncertain
  })

  it('describes a person by age and sex', () => {
    expect(describePerson(58, 'M')).toBe('58-year-old man')
    expect(describePerson(31, 'F')).toBe('31-year-old woman')
    expect(describePerson(4, 'F')).toBe('4-year-old girl')
    expect(describePerson(15, 'M')).toBe('15-year-old boy')
  })

  it('labels simulation speed as a multiple of real time', () => {
    expect(speedLabel(0.25)).toBe('15x')
    expect(speedLabel(4)).toBe('240x')
  })

  it('lower-cases only the first letter, so abbreviations inside a label survive', () => {
    expect(lowerFirst('Free ICU bed')).toBe('free ICU bed')
    expect(lowerFirst('Cardiac cath lab')).toBe('cardiac cath lab')
    expect(lowerFirst('already lower')).toBe('already lower')
    expect(lowerFirst('X')).toBe('x')
    expect(lowerFirst('')).toBe('')
    expect(lowerFirst('9 beds')).toBe('9 beds')
  })

  it('has small numeric helpers', () => {
    expect(signed(3.4)).toBe('+3')
    expect(signed(-2.6)).toBe('-3')
    expect(signed(0.2)).toBe('0')
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(plural(1, 'ambulance')).toBe('1 ambulance')
    expect(plural(3, 'ambulance')).toBe('3 ambulances')
  })
})

describe('urgency and load', () => {
  it('keeps acuity within 1 to 5', () => {
    expect(toAcuity(0)).toBe(1)
    expect(toAcuity(9)).toBe(5)
    expect(toAcuity(2.6)).toBe(3)
    expect(acuityStyle(1).label).toBe('Immediate')
    expect(acuityStyle(5).label).toBe('Non-urgent')
  })

  it('names how busy a hospital is', () => {
    expect(loadLevel(0.3)).toBe('quiet')
    expect(loadLevel(0.79)).toBe('steady')
    expect(loadLevel(0.95)).toBe('busy')
    expect(loadLevel(1.0)).toBe('full')
    expect(loadLevel(1.3)).toBe('over')
    expect(loadStyle(1.6).label).toBe('Over capacity')
  })
})

describe('map geometry', () => {
  const route: LatLon[] = [
    [0, 0],
    [0, 1],
    [0, 2],
    [0, 3],
  ]

  it('draws the route from where the ambulance is now', () => {
    expect(routeAhead(route, [0, 1.1])).toEqual([
      [0, 1.1],
      [0, 2],
      [0, 3],
    ])
  })

  it('keeps the whole route when the ambulance has not moved', () => {
    expect(routeAhead(route, [0, 0])).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
    ])
  })

  it('leaves a route too short to trim alone', () => {
    expect(routeAhead([[1, 1]], [5, 5])).toEqual([[1, 1]])
    expect(routeAhead([], [5, 5])).toEqual([])
  })

  it('picks random points inside the bounds, away from the edge', () => {
    const bounds = [28.5, 77.1, 28.7, 77.3] as const
    for (const random of [() => 0, () => 0.5, () => 0.999]) {
      const [lat, lon] = randomPointIn(bounds, random)
      expect(lat).toBeGreaterThan(28.5)
      expect(lat).toBeLessThan(28.7)
      expect(lon).toBeGreaterThan(77.1)
      expect(lon).toBeLessThan(77.3)
    }
  })
})

describe('the emergency form', () => {
  it('round-trips a patient through the form', () => {
    const values = toForm(patient)
    const parsed = parseForm(values)
    expect(parsed).toEqual({ ok: true, patient })
    expect(sameForm(values, toForm(patient))).toBe(true)
    expect(sameForm(values, { ...values, age: '59' })).toBe(false)
  })

  it('rejects values outside each field’s limits with a clear message', () => {
    const tooHigh = parseForm({ ...toForm(patient), spo2: '140' })
    expect(tooHigh).toEqual({ ok: false, errors: { spo2: 'Oxygen must be at most 100' } })

    const tooLow = parseForm({ ...toForm(patient), heart_rate: '5' })
    expect(tooLow).toEqual({ ok: false, errors: { heart_rate: 'Heart rate must be at least 20' } })
  })

  it('rejects empty, non-numeric and fractional entries', () => {
    const empty = parseForm({ ...toForm(patient), age: '  ' })
    expect(empty).toEqual({ ok: false, errors: { age: 'Age: enter a number' } })

    const words = parseForm({ ...toForm(patient), resp_rate: 'fast' })
    expect(words.ok).toBe(false)

    const fraction = parseForm({ ...toForm(patient), heart_rate: '80.5' })
    expect(fraction).toEqual({ ok: false, errors: { heart_rate: 'Heart rate must be a whole number' } })
  })

  it('allows a decimal temperature and reports every bad field', () => {
    expect(parseForm({ ...toForm(patient), temperature_c: '38.4' }).ok).toBe(true)
    const several = parseForm({ ...toForm(patient), age: '200', pain: '11' })
    expect(several.ok).toBe(false)
    if (!several.ok) expect(Object.keys(several.errors).sort()).toEqual(['age', 'pain'])
  })

  it('uses the same limits as the backend', () => {
    expect(FIELD_RULES.spo2).toMatchObject({ min: 50, max: 100 })
    expect(FIELD_RULES.temperature_c).toMatchObject({ min: 30, max: 43, whole: false })
    expect(FIELD_RULES.pain).toMatchObject({ min: 0, max: 10 })
  })
})
