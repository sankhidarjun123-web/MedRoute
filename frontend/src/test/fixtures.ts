/** Realistic sample data for tests, shaped exactly like the backend's replies. */
import type { CandidateOut, CaseOut, EventOut, HospitalOut, PatientIn, StateOut } from '@/api/types'

export const patient: PatientIn = {
  name: 'Aarav Sharma',
  age: 58,
  sex: 'M',
  category: 'cardiac',
  vitals: {
    heart_rate: 118,
    resp_rate: 24,
    systolic_bp: 92,
    diastolic_bp: 58,
    spo2: 91,
    blood_glucose_mg_dl: 96,
    temperature_c: 36.8,
    consciousness: 'alert',
    on_oxygen: false,
    pain: 9,
  },
}

export function candidate(overrides: Partial<CandidateOut> = {}): CandidateOut {
  return {
    hospital_id: 'H01',
    name: 'Aarogya Institute',
    rank: 1,
    feasible: true,
    excluded_because: [],
    travel_min: 11,
    wait_min: 3,
    risk_min: 0,
    total_min: 14,
    current_load: 1.2,
    load_at_arrival: 1.19,
    icu_free: 7,
    risks: [],
    is_destination: false,
    is_nearest: false,
    is_best: false,
    ...overrides,
  }
}

export const candidates: CandidateOut[] = [
  candidate({ is_destination: true, is_best: true }),
  candidate({ hospital_id: 'H06', name: 'Dhanvantari General', rank: 2, travel_min: 18, wait_min: 0, total_min: 18 }),
  candidate({ hospital_id: 'H08', name: 'Niramaya Multi-Speciality', rank: 3, travel_min: 15, wait_min: 5, risk_min: 1, total_min: 21 }),
  candidate({
    hospital_id: 'H10',
    name: 'Shubham Family Hospital',
    rank: 4,
    feasible: false,
    excluded_because: ['No cardiac cath lab'],
    travel_min: 4,
    wait_min: 0,
    total_min: 4,
    is_nearest: true,
  }),
]

export function makeCase(overrides: Partial<CaseOut> = {}): CaseOut {
  return {
    id: 'C-001',
    status: 'en_route',
    created_minute: 2490,
    created_clock: 'Tue 17:30',
    patient,
    ambulance_id: 'AMB001',
    ambulance_registration_no: 'MR-AMB-001',
    ambulance_type: 'MICU',
    ambulance_base_id: 'H01',
    ambulance_base_name: 'Aarogya Institute',
    ambulance_match: ['3.0 min response from Aarogya Institute', 'Equipment matched: pulse oximeter'],
    category_label: 'Suspected heart attack',
    assessment: {
      acuity: 1,
      acuity_label: 'Immediate',
      news2: 9,
      source: 'model',
      rule_acuity: 1,
      red_flags: ['Early-warning score of 9 (7 or more is an emergency)'],
      probabilities: [0.04, 0.65, 0.29, 0.01, 0.01],
      factors: [{ label: 'Type of emergency', impact: 0.8 }],
    },
    needs: [
      { key: 'cath_lab', label: 'Cardiac cath lab', chance: 1 },
      { key: 'icu_bed', label: 'Free ICU bed', chance: 0.15 },
    ],
    origin: [28.59, 77.18],
    position: [28.595, 77.19],
    destination_id: 'H01',
    destination_name: 'Aarogya Institute',
    eta_min: 9.4,
    route: [
      [28.595, 77.19],
      [28.6, 77.2],
      [28.6096, 77.2118],
    ],
    candidates,
    baseline: {
      nearest_id: 'H10',
      nearest_name: 'Shubham Family Hospital',
      nearest_is_choice: false,
      nearest_care_min: 41,
      planned_care_min: 14,
      saved_min: 27,
      nearest_drive_min: 4,
      nearest_transfer: true,
      transfer_delay_min: 30,
      why_not: ['No cardiac cath lab'],
      route: [
        [28.595, 77.19],
        [28.592, 77.186],
      ],
    },
    explanation: {
      headline: 'Aarogya Institute: about 14 min to the right care.',
      reasons: ['Has what this patient must have: cardiac cath lab.', 'No queue expected on arrival (forecast load 80%).'],
      cautions: ['7 ICU beds free at the last report; about 3% chance none is left on arrival.'],
      narrative: null,
    },
    review: null,
    decisions: [
      {
        minute: 2490,
        clock: 'Tue 17:30',
        kind: 'dispatch',
        hospital_id: 'H01',
        hospital_name: 'Aarogya Institute',
        text: 'Aarogya Institute: about 14 min to the right care.',
      },
    ],
    reroutes: 0,
    overridden: false,
    fallback: false,
    hospital_ready: false,
    declined_by: [],
    arrived_clock: null,
    minutes_to_arrival: null,
    minutes_to_care: null,
    ...overrides,
  }
}

export function hospital(overrides: Partial<HospitalOut> = {}): HospitalOut {
  return {
    id: 'H01',
    name: 'Aarogya Institute',
    kind: 'tertiary',
    lat: 28.6096,
    lon: 77.2118,
    er_bays: 46,
    icu_beds: 30,
    capabilities: [{ key: 'cath_lab', label: 'Cardiac cath lab', available: true }],
    load: 1.17,
    reported_load: 1.2,
    forecast_load: 1.23,
    occupied: 46,
    waiting: 8,
    icu_free: 7,
    accepting: true,
    inbound: 1,
    trend: [0.9, 0.95, 1.0, 1.02, 1.05, 1.08, 1.1, 1.12, 1.15, 1.16, 1.18, 1.2, 1.17],
    ...overrides,
    icu_beds_available: overrides.icu_beds_available ?? overrides.icu_beds ?? 30,
  }
}

export function event(overrides: Partial<EventOut> = {}): EventOut {
  return {
    id: 1,
    minute: 2490,
    clock: 'Tue 17:30',
    kind: 'system',
    tone: 'info',
    title: 'Simulation ready',
    detail: '',
    case_id: null,
    hospital_id: null,
    ...overrides,
  }
}

let lastRevision = 0

/** A state stamped with the next revision number, exactly as the server would send it. */
export function makeState(overrides: Partial<StateOut> = {}): StateOut {
  lastRevision += 1
  return {
    generation: 1,
    revision: lastRevision,
    clock: { minute: 2490, label: 'Tue 17:30', running: true, speed: 0.25 },
    info_delay_min: 10,
    hospitals: [hospital()],
    cases: [],
    ambulances: [],
    incidents: [],
    events: [event()],
    demo_active: false,
    ...overrides,
  }
}
