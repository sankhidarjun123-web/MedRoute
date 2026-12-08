import clsx from 'clsx'
import {
  Ambulance,
  CircleCheck,
  ClipboardCopy,
  HeartPulse,
  Hourglass,
  ListChecks,
  Navigation,
  Send,
  SlidersHorizontal,
  Sparkles,
  TrafficCone,
  TriangleAlert,
} from 'lucide-react'
import { useState } from 'react'

import { IdleAmbulanceMap, MiniMap } from './MiniMap'
import { CrewProfile } from './CrewProfile'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { CaseOut } from '@/api/types'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { Button } from '@/components/ui/Button'
import { Card, StatTile } from '@/components/ui/Card'
import { DestinationSign } from '@/features/decision/DestinationSign'
import { TripStatus } from '@/features/decision/TripStatus'
import { minutes, wholeMinutes } from '@/lib/format'
import { handoverMessage } from '@/lib/handover'
import { useCases, useLive, useSelectedCase } from '@/store/live'
import { readPortalUser } from '@/components/AuthScreen'

function NoTrips() {
  const isAmbulanceAccount = readPortalUser()?.role === 'ambulance'
  const setView = useLive((store) => store.setView)
  const demo = useAction()
  const start = async (): Promise<void> => {
    setView('dispatch')
    await demo.run(() => api.startDemo())
  }
  return (
    <div className="panel mx-auto mt-6 max-w-[34rem] px-6 py-8 text-center">
      <span aria-hidden className="icon-tile mx-auto size-14 bg-brand-tint text-brand-strong">
        <Ambulance className="size-7" />
      </span>
      <h2 className="mt-4 text-xl font-extrabold">No ambulance is out yet</h2>
      <p className="mt-2 text-sm text-ink-2">
        Once one is sent, this screen shows what its crew would see: where to go, the route, what the hospital
        has been told, and each step of the trip.
      </p>
      {!isAmbulanceAccount && <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="primary" busy={demo.busy} icon={<Sparkles className="size-4" aria-hidden />} onClick={() => void start()}>
          Run the guided demo
        </Button>
        <Button onClick={() => setView('dispatch')}>Go to Dispatch</Button>
      </div>}
    </div>
  )
}

/** The message that went ahead to the hospital, with a button to copy it. */
function SentAhead({ item }: { item: CaseOut }) {
  const notify = useLive((store) => store.notify)
  const message = handoverMessage(item)
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(message)
      notify({ tone: 'good', title: 'Copied', detail: 'The message to the hospital is on the clipboard.' })
    } catch {
      notify({ tone: 'error', title: "Couldn't copy", detail: 'Select the text and copy it by hand.' })
    }
  }
  return (
    <Card
      title={item.status === 'responding' ? 'Ambulance responding to the scene' : 'Sent ahead to the hospital'}
      hint={item.status === 'responding' ? 'The receiving hospital is selected after patient pickup.' : 'So the right team is waiting when the doors open.'}
      icon={Send}
      tint="sign"
      headingId="sent-ahead-heading"
    >
      <blockquote className="rounded-control bg-surface-2 px-3 py-2.5 text-sm leading-relaxed">{message}</blockquote>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {item.status === 'responding' ? (
          <p className="flex items-center gap-1.5 text-sm text-ink-2">
            <Hourglass className="size-4" aria-hidden />
            Ambulance responding to the patient
          </p>
        ) : item.status !== 'en_route' ? (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ok">
            <CircleCheck className="size-4" aria-hidden />
            Patient handed over
          </p>
        ) : item.hospital_ready ? (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ok">
            <CircleCheck className="size-4" aria-hidden />
            {item.destination_name} is ready
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-sm text-ink-2">
            <Hourglass className="size-4" aria-hidden />
            Waiting for the hospital to confirm
          </p>
        )}
        <Button size="sm" variant="ghost" icon={<ClipboardCopy className="size-3.5" aria-hidden />} onClick={() => void copy()}>
          Copy message
        </Button>
      </div>
    </Card>
  )
}

/** What the crew can do from the road: report a jam, or choose a different hospital. */
function CrewControls({ item }: { item: CaseOut }) {
  const action = useAction()
  const others = item.candidates.filter((candidate) => candidate.feasible && !candidate.is_destination)
  const [choice, setChoice] = useState('')
  const target = others.find((candidate) => candidate.hospital_id === choice) ?? others[0]

  return (
    <Card
      title="From the road"
      hint="The crew can always overrule the system."
      icon={SlidersHorizontal}
      tint="plain"
      headingId="crew-controls-heading"
    >
      <Button
        className="w-full"
        disabled={action.busy}
        icon={<TrafficCone className="size-4" aria-hidden />}
        onClick={() => void action.run(() => api.addIncident({ kind: 'traffic_jam', case_id: item.id }))}
      >
        Report a traffic jam ahead
      </Button>

      {target ? (
        <div className="mt-3 border-t border-line-soft pt-3">
          <label className="block text-xs font-semibold text-ink-2" htmlFor="crew-choice">
            Go to a different hospital
          </label>
          <div className="mt-1.5 flex gap-2">
            <select
              id="crew-choice"
              value={target.hospital_id}
              onChange={(event) => setChoice(event.target.value)}
              className="h-9 min-w-0 flex-1 rounded-control border border-line bg-surface px-2.5 text-sm font-semibold"
            >
              {others.map((candidate) => (
                <option key={candidate.hospital_id} value={candidate.hospital_id}>
                  {candidate.name} ({wholeMinutes(candidate.total_min)} min to care)
                </option>
              ))}
            </select>
            <Button
              variant="soft"
              disabled={action.busy}
              icon={<Navigation className="size-4" aria-hidden />}
              onClick={() => void action.run(() => api.override(item.id, target.hospital_id))}
            >
              Go there
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-xs text-ink-3">No other hospital can treat this patient right now.</p>
      )}
    </Card>
  )
}

function Trip({ item }: { item: CaseOut }) {
  const moving = item.status === 'en_route'
  const lastReroute = [...item.decisions].reverse().find((decision) => decision.kind === 'reroute')
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <DestinationSign item={item} />
        {lastReroute && moving && (
          <p role="status" className="flex gap-2 rounded-control bg-warn-tint px-3 py-2.5 text-sm leading-snug font-semibold shadow-[inset_3px_0_0_var(--warn-fill)]">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <span>{lastReroute.text}</span>
          </p>
        )}
        <div className="panel overflow-hidden p-1.5">
          <MiniMap item={item} />
        </div>
        <p className="px-1 text-xs text-ink-3">
          The bright line is the way to go. The dotted line is the way to the nearest hospital, which was not chosen.
        </p>
      </div>
      <div className="min-w-0 space-y-4">
        <SentAhead item={item} />
        <Card title="Trip status" icon={ListChecks} tint="ok" headingId="crew-trip-heading">
          <TripStatus item={item} />
        </Card>
        {moving && <CrewControls item={item} />}
      </div>
    </div>
  )
}

/** What an ambulance crew would see: one trip at a time, with nothing they do not need. */
export default function CrewView() {
  const isAmbulanceAccount = readPortalUser()?.role === 'ambulance'
  const cases = useCases()
  // If the selected case has gone (after Start over, say), show the newest instead.
  const selected = useSelectedCase() ?? cases[0]
  const selectCase = useLive((store) => store.selectCase)
  const fleet = useLive((store) => store.ambulances.length)
  if (cases.length === 0 || !selected) {
    if (isAmbulanceAccount) {
      return (
        <div className="scroll-quiet h-full space-y-4 overflow-y-auto px-4 pb-5 md:px-5">
          <Card title="Ambulance location" hint="Your vehicle is shown at its registered hospital until a patient is assigned.">
            <div className="panel overflow-hidden p-1.5"><IdleAmbulanceMap /></div>
          </Card>
          <CrewProfile />
        </div>
      )
    }
    return (
      <div className="scroll-quiet h-full overflow-y-auto px-4 pb-5 md:px-5">
        <NoTrips />
      </div>
    )
  }

  const waiting = cases.filter((item) => item.status === 'arrived').length
  const inCare = cases.filter((item) => item.status === 'in_care').length

  return (
    <div className="scroll-quiet h-full space-y-4 overflow-y-auto px-4 pb-5 md:px-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile icon={Ambulance} tint="brand" label="Ambulances on the road, whole city" value={fleet} />
        <StatTile icon={Hourglass} tint="warn" label="Our patients waiting at a hospital" value={waiting} />
        <StatTile icon={HeartPulse} tint="ok" label="Our patients in treatment" value={inCare} />
      </div>

      <div role="group" aria-label="Choose a trip" className="hide-scrollbar flex gap-2 overflow-x-auto pb-0.5">
        {cases.map((item) => {
          const active = item.id === selected.id
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectCase(item.id)}
              className={clsx(
                'flex h-11 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-semibold transition-colors',
                active ? 'border-brand/50 bg-brand-tint text-ink' : 'border-line-soft bg-surface text-ink-2 hover:bg-surface-3',
              )}
            >
              <AcuityTag acuity={item.assessment.acuity} size="sm" compact />
              {item.id}, {item.category_label.toLowerCase()}
              <span className="text-xs font-medium text-ink-3">
                {item.status === 'responding' ? `scene · ${minutes(item.eta_min)}` : item.status === 'en_route' ? minutes(item.eta_min) : item.status === 'arrived' ? 'arrived' : 'in treatment'}
              </span>
            </button>
          )
        })}
      </div>

      <Trip item={selected} />
      {isAmbulanceAccount && <CrewProfile />}
    </div>
  )
}
