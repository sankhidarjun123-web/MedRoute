/** The race against the nearest-hospital rule, and the message sent ahead: pure sums and words. */
import { describe, expect, it } from 'vitest'

import { handoverMessage, tripSteps, vitalsLine } from './handover'
import { alongRoute, ghostLine, ghostPlan, ghostPosition, ghostStage, ourRun, type GhostStage } from './race'
import type { BaselineOut, DecisionOut, LatLon, VitalsIn } from '@/api/types'
import { candidate, makeCase, patient } from '@/test/fixtures'

function baseline(overrides: Partial<BaselineOut> = {}): BaselineOut {
  return { ...makeCase().baseline, ...overrides }
}

function decision(kind: string): DecisionOut {
  return { minute: 2496, clock: 'Tue 17:36', kind, hospital_id: 'H01', hospital_name: 'Aarogya Institute', text: kind }
}

describe('the plan of the journey that never happens', () => {
  it('ends the drive, then the wait for a transfer, then the whole journey', () => {
    expect(ghostPlan(baseline())).toEqual({ transfer: true, driveEnd: 4, transferEnd: 34, finish: 41 })
  })

  it('has no transfer wait when the nearest hospital could have treated the patient', () => {
    const plan = ghostPlan(baseline({ nearest_transfer: false, nearest_care_min: 12 }))
    expect(plan).toEqual({ transfer: false, driveEnd: 4, transferEnd: 4, finish: 12 })
  })

  it('never lets a part of the journey run past its end', () => {
    expect(ghostPlan(baseline({ nearest_care_min: 20 }))).toMatchObject({ driveEnd: 4, transferEnd: 20, finish: 20 })
    expect(ghostPlan(baseline({ nearest_drive_min: 50 }))).toMatchObject({ driveEnd: 41, transferEnd: 41 })
  })

  it('treats impossible negative times as zero', () => {
    expect(ghostPlan(baseline({ nearest_care_min: -5 }))).toEqual({ transfer: true, driveEnd: 0, transferEnd: 0, finish: 0 })
    expect(ghostPlan(baseline({ nearest_drive_min: -3 })).driveEnd).toBe(0)
    expect(ghostPlan(baseline({ transfer_delay_min: -10 }))).toMatchObject({ driveEnd: 4, transferEnd: 4 })
  })
})

describe('where the imaginary ambulance has got to', () => {
  const withTransfer = ghostPlan(baseline())
  const noTransfer = ghostPlan(baseline({ nearest_transfer: false, nearest_care_min: 12 }))

  it('drives, waits for a transfer, drives on, then starts treatment', () => {
    expect(ghostStage(withTransfer, 0)).toBe('driving')
    expect(ghostStage(withTransfer, 3.9)).toBe('driving')
    expect(ghostStage(withTransfer, 4)).toBe('transfer')
    expect(ghostStage(withTransfer, 33.9)).toBe('transfer')
    expect(ghostStage(withTransfer, 34)).toBe('onward')
    expect(ghostStage(withTransfer, 40.9)).toBe('onward')
    expect(ghostStage(withTransfer, 41)).toBe('done')
    expect(ghostStage(withTransfer, 500)).toBe('done')
  })

  it('waits for a treatment bay when no transfer is needed', () => {
    expect(ghostStage(noTransfer, 2)).toBe('driving')
    expect(ghostStage(noTransfer, 4)).toBe('waiting')
    expect(ghostStage(noTransfer, 12)).toBe('done')
  })

  it('is done at once when the journey has no length', () => {
    expect(ghostStage(ghostPlan(baseline({ nearest_care_min: 0 })), 0)).toBe('done')
  })

  it('says each stage in plain words, naming the hospital where it matters', () => {
    const lines: Record<GhostStage, string> = {
      driving: 'Would still be driving to Shubham Family Hospital',
      transfer: 'Would be stuck at Shubham Family Hospital, which cannot treat this, waiting for a transfer',
      onward: 'Would be on the road again, to a hospital that can treat this',
      waiting: 'Would be at Shubham Family Hospital, waiting for a treatment bay',
      done: 'Would only now be starting treatment',
    }
    for (const [stage, line] of Object.entries(lines)) {
      expect(ghostLine(stage as GhostStage, 'Shubham Family Hospital')).toBe(line)
    }
  })
})

describe('where the real patient has got to', () => {
  it('adds the time still expected at the destination to the time already gone', () => {
    expect(ourRun(makeCase(), 3)).toEqual({ at: 3, finish: 17, done: false })
  })

  it('falls back on the drive time when the destination is not among the scored hospitals', () => {
    const item = makeCase({ candidates: [candidate({ hospital_id: 'H06', is_destination: false })] })
    const run = ourRun(item, 2)
    expect(run.at).toBe(2)
    expect(run.finish).toBeCloseTo(11.4)
    expect(run.done).toBe(false)
  })

  it('never puts the finish before where the patient already is', () => {
    const item = makeCase({ candidates: [candidate({ is_destination: true, total_min: -4 })] })
    expect(ourRun(item, 6)).toEqual({ at: 6, finish: 6, done: false })
  })

  it('allows a minute for a treatment bay once the ambulance has arrived', () => {
    expect(ourRun(makeCase({ status: 'arrived' }), 17)).toEqual({ at: 17, finish: 18, done: false })
  })

  it('stops the clock at the moment treatment began', () => {
    expect(ourRun(makeCase({ status: 'in_care', minutes_to_care: 19 }), 60)).toEqual({ at: 19, finish: 19, done: true })
  })

  it('is not finished while the time treatment began is still unknown', () => {
    expect(ourRun(makeCase({ status: 'in_care', minutes_to_care: null }), 20)).toEqual({ at: 20, finish: 21, done: false })
  })
})

describe('a point part of the way along a route', () => {
  const route: LatLon[] = [
    [0, 0],
    [0, 1],
    [0, 3],
  ]

  it('has nothing to give for an empty route, and the only point of a one-point route', () => {
    expect(alongRoute([], 0.5)).toBeNull()
    expect(alongRoute([[4, 5]], 0.5)).toEqual([4, 5])
  })

  it('starts at the first point and ends at the last, whatever share is asked for', () => {
    expect(alongRoute(route, 0)).toEqual([0, 0])
    expect(alongRoute(route, -2)).toEqual([0, 0])
    expect(alongRoute(route, 1)).toEqual([0, 3])
    expect(alongRoute(route, 7)).toEqual([0, 3])
  })

  it('measures by distance, not by the number of points', () => {
    expect(alongRoute(route, 0.5)).toEqual([0, 1.5])
    expect(alongRoute(route, 1 / 3)).toEqual([0, 1])
    const diagonal = alongRoute(
      [
        [0, 0],
        [3, 4],
      ],
      0.2,
    )
    expect(diagonal?.[0]).toBeCloseTo(0.6)
    expect(diagonal?.[1]).toBeCloseTo(0.8)
  })

  it('copes with repeated points and a route that goes nowhere', () => {
    expect(
      alongRoute(
        [
          [0, 0],
          [0, 0],
          [0, 2],
        ],
        0.5,
      ),
    ).toEqual([0, 1])
    expect(
      alongRoute(
        [
          [2, 2],
          [2, 2],
        ],
        0.5,
      ),
    ).toEqual([2, 2])
  })
})

describe('the imaginary ambulance on the map', () => {
  const road: LatLon[] = [
    [28.6, 77.2],
    [28.6, 77.24],
  ]

  it('is not drawn when the nearest hospital was the one chosen, or there is no road to follow', () => {
    expect(ghostPosition(baseline({ nearest_is_choice: true, route: road }), 2)).toBeNull()
    expect(ghostPosition(baseline({ route: [] }), 2)).toBeNull()
    expect(ghostPosition(baseline({ route: [[28.6, 77.2]] }), 2)).toBeNull()
  })

  it('moves along the road not taken in step with the clock, and stops at the hospital', () => {
    expect(ghostPosition(baseline({ route: road }), 0)).toEqual([28.6, 77.2])
    const halfway = ghostPosition(baseline({ route: road }), 2)
    expect(halfway?.[0]).toBeCloseTo(28.6)
    expect(halfway?.[1]).toBeCloseTo(77.22)
    expect(ghostPosition(baseline({ route: road }), 4)).toEqual([28.6, 77.24])
    expect(ghostPosition(baseline({ route: road }), 90)).toEqual([28.6, 77.24])
  })

  it('is already at the hospital when the drive takes no time', () => {
    expect(ghostPosition(baseline({ route: road, nearest_drive_min: 0 }), 0)).toEqual([28.6, 77.24])
  })
})

describe('the vital signs as a crew would read them out', () => {
  it('gives heart rate, blood pressure, oxygen and breathing in one line', () => {
    expect(vitalsLine(makeCase())).toBe('Heart rate 118, blood pressure 92/58, oxygen 91%, breathing 24 a minute')
  })

  it('adds that the patient is on oxygen', () => {
    const vitals = { ...patient.vitals, on_oxygen: true }
    expect(vitalsLine(makeCase({ patient: { ...patient, vitals } }))).toBe(
      'Heart rate 118, blood pressure 92/58, oxygen 91%, breathing 24 a minute, on oxygen',
    )
  })

  it('passes on only the upper pressure when the lower one was never taken, rather than guessing', () => {
    const { diastolic_bp: _notTaken, ...measured } = patient.vitals
    const vitals = measured as unknown as VitalsIn
    expect(vitalsLine(makeCase({ patient: { ...patient, vitals } }))).toBe(
      'Heart rate 118, upper blood pressure 92, oxygen 91%, breathing 24 a minute',
    )
  })
})

describe('the message sent ahead to the hospital', () => {
  it('says who is coming, how urgent, their vital signs, what they need and when', () => {
    expect(handoverMessage(makeCase())).toBe(
      '58-year-old man, suspected heart attack. Urgency 1 of 5 (immediate). ' +
        'Heart rate 118, blood pressure 92/58, oxygen 91%, breathing 24 a minute. ' +
        'Needs: cardiac cath lab. May need: free ICU bed (1 in 7). Arriving in about 9 min.',
    )
  })

  it('leaves out the needs when there are none, and the arrival time once the ambulance is there', () => {
    const message = handoverMessage(makeCase({ needs: [], status: 'arrived' }))
    expect(message).not.toContain('Needs:')
    expect(message).not.toContain('May need:')
    expect(message).not.toContain('Arriving')
    expect(message.endsWith('breathing 24 a minute.')).toBe(true)
  })

  it('lists several needs of each kind', () => {
    const needs = [
      { key: 'cath_lab', label: 'Cardiac cath lab', chance: 1 },
      { key: 'icu_bed', label: 'Free ICU bed', chance: 1 },
      { key: 'neurosurgery', label: 'Neurosurgery', chance: 0.5 },
      { key: 'picu', label: 'Children’s intensive care', chance: 0.25 },
    ]
    const message = handoverMessage(makeCase({ needs }))
    expect(message).toContain('Needs: cardiac cath lab, free ICU bed.')
    expect(message).toContain('May need: neurosurgery (1 in 2), children’s intensive care (1 in 4).')
  })

  it('says "under 1 min" for an ambulance at the door', () => {
    expect(handoverMessage(makeCase({ eta_min: 0.2 }))).toContain('Arriving in about under 1 min.')
  })
})

describe('the steps of a trip', () => {
  const states = (item: ReturnType<typeof makeCase>): string[] => tripSteps(item).map((step) => `${step.key}:${step.state}`)

  it('is always the same six steps in the same order', () => {
    expect(tripSteps(makeCase()).map((step) => step.label)).toEqual([
      'Emergency call',
      'Hospital chosen',
      'Hospital told who is coming',
      'On the way',
      'Arrived at the hospital',
      'Treatment started',
    ])
  })

  it('is on the road, with the hospital already told, while the ambulance is driving', () => {
    const item = makeCase()
    expect(states(item)).toEqual(['call:done', 'chosen:done', 'alerted:done', 'driving:now', 'arrived:next', 'care:next'])
    expect(tripSteps(item).map((step) => step.detail)).toEqual([
      '17:30',
      'Aarogya Institute',
      'Sent. Waiting for the hospital to confirm',
      '9 min to go',
      '',
      '',
    ])
  })

  it('says so once the hospital has confirmed it is ready', () => {
    const alerted = tripSteps(makeCase({ hospital_ready: true }))[2]
    expect(alerted).toMatchObject({ state: 'done', detail: 'The hospital confirmed it is ready' })
  })

  it('has exactly one step happening now until treatment starts, and none after', () => {
    const happening = (item: ReturnType<typeof makeCase>): number => tripSteps(item).filter((step) => step.state === 'now').length
    expect(happening(makeCase())).toBe(1)
    expect(happening(makeCase({ hospital_ready: true }))).toBe(1)
    expect(happening(makeCase({ status: 'arrived' }))).toBe(1)
    expect(happening(makeCase({ status: 'in_care', minutes_to_care: 19 }))).toBe(0)
  })

  it('is at the hospital once the ambulance has arrived', () => {
    const item = makeCase({ status: 'arrived', arrived_clock: 'Tue 17:47', minutes_to_arrival: 17 })
    expect(states(item)).toEqual(['call:done', 'chosen:done', 'alerted:done', 'driving:done', 'arrived:now', 'care:next'])
    expect(tripSteps(item)[2].detail).toBe('Patient handed over')
    expect(tripSteps(item)[3].detail).toBe('17 min on the road')
    expect(tripSteps(item)[4].detail).toBe('17:47')
  })

  it('is finished once treatment has started', () => {
    const item = makeCase({ status: 'in_care', arrived_clock: 'Tue 17:47', minutes_to_arrival: 17, minutes_to_care: 19 })
    expect(new Set(tripSteps(item).map((step) => step.state))).toEqual(new Set(['done']))
    expect(tripSteps(item)[5].detail).toBe('19 min after the call')
  })

  it('writes zero rather than nothing for times that were never recorded', () => {
    const steps = tripSteps(makeCase({ status: 'in_care', arrived_clock: null, minutes_to_arrival: null, minutes_to_care: null }))
    expect(steps[3].detail).toBe('0 min on the road')
    expect(steps[4].detail).toBe('')
    expect(steps[5].detail).toBe('0 min after the call')
  })

  it('counts changes of plan, whether the system or the crew made them', () => {
    const first = makeCase().decisions
    const once = tripSteps(makeCase({ decisions: [...first, decision('reroute')] }))[1]
    expect(once.detail).toBe('Aarogya Institute, after a change of plan')
    const twice = tripSteps(makeCase({ decisions: [...first, decision('reroute'), decision('replan'), decision('override')] }))[1]
    expect(twice.detail).toBe('Aarogya Institute, after 2 changes of plan')
  })
})
