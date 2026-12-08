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
  | 'blood_glucose_mg_dl'
  | 'temperature_c'
  | 'pain'

/** Numbers are kept as text while typing, so a half-typed value is never "corrected". */
export interface FormValues extends Record<NumericField, string> {
  name: string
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
  blood_glucose_mg_dl: { label: 'Glucose', unit: 'mg/dL', min: 20, max: 600, whole: true },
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

const numbersSchema = z.object({
  age: fieldSchema(FIELD_RULES.age),
  heart_rate: fieldSchema(FIELD_RULES.heart_rate),
  resp_rate: fieldSchema(FIELD_RULES.resp_rate),
  systolic_bp: fieldSchema(FIELD_RULES.systolic_bp),
  diastolic_bp: fieldSchema(FIELD_RULES.diastolic_bp),
  spo2: fieldSchema(FIELD_RULES.spo2),
  blood_glucose_mg_dl: fieldSchema(FIELD_RULES.blood_glucose_mg_dl).optional(),
  temperature_c: fieldSchema(FIELD_RULES.temperature_c),
  pain: fieldSchema(FIELD_RULES.pain),
})

const NUMERIC_FIELDS = Object.keys(FIELD_RULES) as NumericField[]

function toNumber(text: string): number {
  const trimmed = text.trim()
  return trimmed === '' ? Number.NaN : Number(trimmed)
}

export type FormErrors = Partial<Record<NumericField | 'name', string>>

export type ParsedForm = { ok: true; patient: PatientIn } | { ok: false; errors: FormErrors }

/** Check the form and, if every field is sensible, build the patient to send. */
export function parseForm(values: FormValues): ParsedForm {
  const numbers = Object.fromEntries(NUMERIC_FIELDS.map((field) => [
    field,
    field === 'blood_glucose_mg_dl' && values[field].trim() === '' ? undefined : toNumber(values[field]),
  ]))
  const result = numbersSchema.safeParse(numbers)
  const errors: FormErrors = {}
  if (values.name.trim() === '') errors.name = 'Enter the patient name'
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = issue.path[0] as NumericField
      errors[field] ??= issue.message
    }
  }
  if (Object.keys(errors).length > 0 || !result.success) {
    return { ok: false, errors }
  }
  const { age, ...vitals } = result.data
  return {
    ok: true,
    patient: {
      name: values.name.trim(),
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
    blood_glucose_mg_dl: undefined,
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
    name: patient.name && patient.name !== 'Patient' ? patient.name : '',
    age: String(patient.age),
    sex: patient.sex,
    category: patient.category,
    heart_rate: String(vitals.heart_rate),
    resp_rate: String(vitals.resp_rate),
    systolic_bp: String(vitals.systolic_bp),
    diastolic_bp: String(vitals.diastolic_bp),
    spo2: String(vitals.spo2),
    blood_glucose_mg_dl: vitals.blood_glucose_mg_dl === undefined || vitals.blood_glucose_mg_dl === null ? '' : String(vitals.blood_glucose_mg_dl),
    temperature_c: String(vitals.temperature_c),
    pain: String(vitals.pain),
    consciousness: vitals.consciousness,
    on_oxygen: vitals.on_oxygen,
  }
}

export function sameForm(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as (keyof FormValues)[]).every((key) => a[key] === b[key])
}

export function sameClinicalForm(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as (keyof FormValues)[])
    .filter((key) => key !== 'name')
    .every((key) => a[key] === b[key])
}
