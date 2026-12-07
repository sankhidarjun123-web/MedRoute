/** Friendly names for the API's data shapes, which are generated from the backend. */
import type { components } from './schema'

type Schemas = components['schemas']

export type LatLon = [number, number]

export type StateOut = Schemas['StateOut']
export type ClockOut = Schemas['ClockOut']
export type CaseOut = Schemas['CaseOut']
export type CandidateOut = Schemas['CandidateOut']
export type RiskOut = Schemas['RiskOut']
export type DecisionOut = Schemas['DecisionOut']
export type ReviewOut = Schemas['ReviewOut']
export type BaselineOut = Schemas['BaselineOut']
export type CapabilityOut = Schemas['CapabilityOut']
export type AssessmentOut = Schemas['AssessmentOut']
export type NeedOut = Schemas['NeedOut']
export type HospitalOut = Schemas['HospitalOut']
export type AmbulanceOut = Schemas['AmbulanceOut']
export type IncidentOut = Schemas['IncidentOut']
export type EventOut = Schemas['EventOut']
export type MetaOut = Schemas['MetaOut']
export type PresetOut = Schemas['PresetOut']
export type PatientIn = Schemas['PatientIn']
export type VitalsIn = Schemas['VitalsIn']
export type PreviewOut = Schemas['PreviewOut']
export type RoadsOut = Schemas['RoadsOut']
export type LogOut = Schemas['LogOut']
export type LogEntryOut = Schemas['LogEntryOut']
export type AssistantOut = Schemas['AssistantOut']
export type ChatTurn = Schemas['ChatTurn']
export type IncidentIn = Schemas['IncidentIn']
export type Category = Schemas['Category']
export type Consciousness = Schemas['Consciousness']

/**
 * The small, frequent update sent over the live stream. It never appears as the reply
 * to a request, so it is not in the generated schema and is written out here.
 */
export interface FrameOut {
  clock: ClockOut
  ambulances: AmbulanceOut[]
}

export type CaseStatus = CaseOut['status']
export type IncidentKind = IncidentIn['kind']
export type Tone = EventOut['tone']

export interface Envelope<T> {
  success: boolean
  data: T | null
  error: string | null
}
