/** The message that goes ahead of the ambulance, so the hospital is ready before it arrives. */
import type { CaseOut } from '@/api/types'
import { describePerson, lowerFirst, minutes, oneIn } from '@/lib/format'

export interface TripStep {
  key: 'call' | 'chosen' | 'alerted' | 'driving' | 'arrived' | 'care'
  label: string
  detail: string
  state: 'done' | 'now' | 'next'
}

function clockTime(label: string | null | undefined): string {
  return label?.split(' ')[1] ?? ''
}

/** The vital signs in the short form a crew would read out. */
export function vitalsLine(item: CaseOut): string {
  const vitals = item.patient.vitals
  const parts = [
    `Heart rate ${vitals.heart_rate}`,
    // Only what was measured is passed on: a missing reading is left out, never guessed.
    vitals.diastolic_bp === undefined
      ? `upper blood pressure ${vitals.systolic_bp}`
      : `blood pressure ${vitals.systolic_bp}/${vitals.diastolic_bp}`,
    `oxygen ${vitals.spo2}%`,
    `breathing ${vitals.resp_rate} a minute`,
  ]
  if (vitals.on_oxygen) parts.push('on oxygen')
  if (vitals.blood_glucose_mg_dl !== undefined && vitals.blood_glucose_mg_dl !== null) {
    parts.push(`glucose ${vitals.blood_glucose_mg_dl} mg/dL`)
  }
  return parts.join(', ')
}

/** What the hospital is told before the ambulance arrives. */
export function handoverMessage(item: CaseOut): string {
  const must = item.needs.filter((need) => need.chance >= 1).map((need) => lowerFirst(need.label))
  const may = item.needs
    .filter((need) => need.chance < 1)
    .map((need) => `${lowerFirst(need.label)} (${oneIn(need.chance)})`)
  const lines = [
    `${item.patient.name}, ${describePerson(item.patient.age, item.patient.sex)}, ${item.category_label.toLowerCase()}.`,
    `Urgency ${item.assessment.acuity} of 5 (${item.assessment.acuity_label.toLowerCase()}).`,
    `${vitalsLine(item)}.`,
    `Ambulance ${item.ambulance_registration_no} (${item.ambulance_type}), dispatched from ${item.ambulance_base_name}.`,
  ]
  if (must.length > 0) lines.push(`Needs: ${must.join(', ')}.`)
  if (may.length > 0) lines.push(`May need: ${may.join(', ')}.`)
  if (item.status === 'responding') lines.push('The ambulance is responding to the patient; a receiving hospital will be selected at pickup.')
  else if (item.status === 'en_route') lines.push(`Arriving in about ${minutes(item.eta_min)}.`)
  return lines.join(' ')
}

/**
 * The journey as a short list of steps, from the call to the start of treatment. This
 * really is a sequence: each step can only happen after the one before it.
 */
export function tripSteps(item: CaseOut): TripStep[] {
  const responding = item.status === 'responding'
  const moving = item.status === 'en_route'
  const onRoad = moving || responding
  const arrived = item.status === 'arrived' || item.status === 'in_care'
  const inCare = item.status === 'in_care'
  const changes = item.decisions.filter((decision) => decision.kind === 'reroute' || decision.kind === 'override').length
  return [
    { key: 'call', label: 'Emergency call', detail: clockTime(item.created_clock), state: 'done' },
    {
      key: 'chosen',
      label: 'Hospital chosen',
      detail: responding ? 'After the ambulance reaches the patient' : changes > 0 ? `${item.destination_name}, after ${changes === 1 ? 'a change' : `${changes} changes`} of plan` : item.destination_name,
      state: responding ? 'next' : 'done',
    },
    {
      key: 'alerted',
      label: 'Hospital told who is coming',
      // The message has gone, so this step is done; whether the hospital answered is the detail.
      detail: responding
        ? 'Waiting for the patient to be reached'
        : arrived
        ? 'Patient handed over'
        : item.hospital_ready
          ? 'The hospital confirmed it is ready'
          : 'Sent. Waiting for the hospital to confirm',
      state: responding ? 'next' : 'done',
    },
    {
      key: 'driving',
      label: 'On the way',
      detail: responding ? `${minutes(item.eta_min)} to the patient` : moving ? `${minutes(item.eta_min)} to go` : `${item.minutes_to_arrival ?? 0} min on the road`,
      state: onRoad ? 'now' : 'done',
    },
    {
      key: 'arrived',
      label: 'Arrived at the hospital',
      detail: arrived ? clockTime(item.arrived_clock) : '',
      state: inCare ? 'done' : arrived ? 'now' : 'next',
    },
    {
      key: 'care',
      label: 'Treatment started',
      detail: inCare ? `${item.minutes_to_care ?? 0} min after the call` : '',
      state: inCare ? 'done' : 'next',
    },
  ]
}
