/** The new-emergency form: its fields, their limits, and turning it into a patient. */
import { z } from 'zod'

import type { Category, Consciousness, PatientIn } from '@/api/types'

export type NumericField =
  | 'age'
  | 'heart_rate'
  | 'resp_rate'
  | 'systolic_bp'
  | 'diastolic_bp'
  | 'spo2'
  | 'temperature_c'
  | 'pain'

/** Numbers are kept as text while typing, so a half-typed value is never "corrected". */
export interface FormValues extends Record<NumericField, string> {
  sex: 'F' | 'M'
  category: Category
  consciousness: Consciousness
  on_oxygen: boolean
}

interface FieldRule {
  label: string
  unit: string
  min: number
  max: number
  whole: boolean
}

/** The same limits the backend enforces, so mistakes are caught while typing. */
export const FIELD_RULES: Record<NumericField, FieldRule> = {
  age: { label: 'Age', unit: 'years', min: 0, max: 120, whole: true },
  heart_rate: { label: 'Heart rate', unit: 'bpm', min: 20, max: 250, whole: true },
  resp_rate: { label: 'Breathing', unit: '/min', min: 4, max: 70, whole: true },
  systolic_bp: { label: 'Blood pressure', unit: 'mmHg', min: 40, max: 280, whole: true },
  diastolic_bp: { label: 'Lower blood pressure', unit: 'mmHg', min: 20, max: 180, whole: true },
  spo2: { label: 'Oxygen', unit: '%', min: 50, max: 100, whole: true },
  temperature_c: { label: 'Temperature', unit: '°C', min: 30, max: 43, whole: false },
  pain: { label: 'Pain', unit: 'of 10', min: 0, max: 10, whole: true },
}

export const CONSCIOUSNESS_LABELS: Record<Consciousness, string> = {
  alert: 'Alert',
  confused: 'Newly confused',
  voice: 'Responds to voice',
  pain: 'Responds to pain',
  unresponsive: 'Unresponsive',
}

function fieldSchema(rule: FieldRule): z.ZodNumber {
  const base = z
    .number({ error: `${rule.label}: enter a number` })
    .min(rule.min, { error: `${rule.label} must be at least ${rule.min}` })
    .max(rule.max, { error: `${rule.label} must be at most ${rule.max}` })
  return rule.whole ? base.int({ error: `${rule.label} must be a whole number` }) : base
}

const NUMERIC_FIELDS = Object.keys(FIELD_RULES) as NumericField[]

const numbersSchema = z.object(
  Object.fromEntries(NUMERIC_FIELDS.map((field) => [field, fieldSchema(FIELD_RULES[field])])) as Record<
    NumericField,
    z.ZodNumber
  >,
)

function toNumber(text: string): number {
  const trimmed = text.trim()
  return trimmed === '' ? Number.NaN : Number(trimmed)
}

export type FormErrors = Partial<Record<NumericField, string>>

export type ParsedForm = { ok: true; patient: PatientIn } | { ok: false; errors: FormErrors }

/** Check the form and, if every field is sensible, build the patient to send. */
export function parseForm(values: FormValues): ParsedForm {
  const numbers = Object.fromEntries(NUMERIC_FIELDS.map((field) => [field, toNumber(values[field])]))
  const result = numbersSchema.safeParse(numbers)
  if (!result.success) {
    const errors: FormErrors = {}
    for (const issue of result.error.issues) {
      const field = issue.path[0] as NumericField
      errors[field] ??= issue.message
    }
    return { ok: false, errors }
  }
  const { age, ...vitals } = result.data
  return {
    ok: true,
    patient: {
      age,
      sex: values.sex,
      category: values.category,
      vitals: { ...vitals, consciousness: values.consciousness, on_oxygen: values.on_oxygen },
    },
  }
}

/** An unremarkable adult, used only if the server sends no example patients. */
export const DEFAULT_PATIENT: PatientIn = {
  age: 40,
  sex: 'F',
  category: 'general',
  vitals: {
    heart_rate: 80,
    resp_rate: 16,
    systolic_bp: 120,
    diastolic_bp: 80,
    spo2: 98,
    temperature_c: 37,
    consciousness: 'alert',
    on_oxygen: false,
    pain: 0,
  },
}

/** Fill the form from a patient, for the quick-fill buttons. */
export function toForm(patient: PatientIn): FormValues {
  const { vitals } = patient
  return {
    age: String(patient.age),
    sex: patient.sex,
    category: patient.category,
    heart_rate: String(vitals.heart_rate),
    resp_rate: String(vitals.resp_rate),
    systolic_bp: String(vitals.systolic_bp),
    diastolic_bp: String(vitals.diastolic_bp),
    spo2: String(vitals.spo2),
    temperature_c: String(vitals.temperature_c),
    pain: String(vitals.pain),
    consciousness: vitals.consciousness,
    on_oxygen: vitals.on_oxygen,
  }
}

export function sameForm(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as (keyof FormValues)[]).every((key) => a[key] === b[key])
}
