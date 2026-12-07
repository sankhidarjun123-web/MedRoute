/**
 * The race: the patient's real journey against the one they would have had under the
 * simple rule "drive to the nearest hospital".
 *
 * The second journey never happens. It is worked out from the comparison made when the
 * ambulance set off, and played forward on the same clock so the two can be watched
 * side by side.
 */
import type { BaselineOut, CaseOut, LatLon } from '@/api/types'
import { clamp } from '@/lib/format'

export type GhostStage = 'driving' | 'transfer' | 'onward' | 'waiting' | 'done'

/** When each part of the nearest-hospital journey would end, in minutes after the call. */
export interface GhostPlan {
  transfer: boolean
  driveEnd: number
  transferEnd: number
  finish: number
}

export function ghostPlan(baseline: BaselineOut): GhostPlan {
  const finish = Math.max(0, baseline.nearest_care_min)
  const driveEnd = clamp(baseline.nearest_drive_min, 0, finish)
  const transferEnd = baseline.nearest_transfer
    ? clamp(driveEnd + baseline.transfer_delay_min, driveEnd, finish)
    : driveEnd
  return { transfer: baseline.nearest_transfer, driveEnd, transferEnd, finish }
}

export function ghostStage(plan: GhostPlan, elapsed: number): GhostStage {
  if (elapsed >= plan.finish) return 'done'
  if (elapsed < plan.driveEnd) return 'driving'
  if (!plan.transfer) return 'waiting'
  return elapsed < plan.transferEnd ? 'transfer' : 'onward'
}

/** What would be happening right now, in plain words. */
export function ghostLine(stage: GhostStage, nearestName: string): string {
  switch (stage) {
    case 'driving':
      return `Would still be driving to ${nearestName}`
    case 'transfer':
      return `Would be stuck at ${nearestName}, which cannot treat this, waiting for a transfer`
    case 'onward':
      return 'Would be on the road again, to a hospital that can treat this'
    case 'waiting':
      return `Would be at ${nearestName}, waiting for a treatment bay`
    case 'done':
      return 'Would only now be starting treatment'
  }
}

export interface OurRun {
  /** Minutes after the call that this patient has got to. */
  at: number
  /** Minutes after the call that the right care starts, or is expected to. */
  finish: number
  done: boolean
}

/** Where the real patient is in their journey. */
export function ourRun(item: CaseOut, elapsed: number): OurRun {
  if (item.status === 'in_care' && item.minutes_to_care !== null) {
    const pickup = [...item.decisions].reverse().find((decision) => decision.kind === 'dispatch')
    const response = pickup ? pickup.minute - item.created_minute : 0
    const afterPickup = Math.max(0, item.minutes_to_care - response)
    return { at: afterPickup, finish: afterPickup, done: true }
  }
  const destination = item.candidates.find((candidate) => candidate.is_destination)
  const stillToGo = item.status === 'en_route' ? (destination?.total_min ?? item.eta_min) : 1
  return { at: elapsed, finish: elapsed + Math.max(0, stillToGo), done: false }
}

/** The point a given share of the way along a line, measured by length. */
export function alongRoute(route: readonly LatLon[], share: number): LatLon | null {
  if (route.length === 0) return null
  if (route.length === 1 || share <= 0) return route[0]
  const lengths = route.slice(1).map((point, index) => Math.hypot(point[0] - route[index][0], point[1] - route[index][1]))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  if (share >= 1 || total === 0) return route[route.length - 1]
  let remaining = total * share
  for (let index = 0; index < lengths.length; index += 1) {
    if (remaining <= lengths[index]) {
      const part = lengths[index] === 0 ? 0 : remaining / lengths[index]
      const [fromLat, fromLon] = route[index]
      const [toLat, toLon] = route[index + 1]
      return [fromLat + (toLat - fromLat) * part, fromLon + (toLon - fromLon) * part]
    }
    remaining -= lengths[index]
  }
  return route[route.length - 1]
}

/** Where the imaginary ambulance would be on the map right now. */
export function ghostPosition(baseline: BaselineOut, elapsed: number): LatLon | null {
  if (baseline.nearest_is_choice || baseline.route.length < 2) return null
  const plan = ghostPlan(baseline)
  const share = plan.driveEnd <= 0 ? 1 : elapsed / plan.driveEnd
  return alongRoute(baseline.route, clamp(share, 0, 1))
}
