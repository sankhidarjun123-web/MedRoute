import { Ambulance, CircleCheck, MapPinned, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { AmbulanceOut, CaseOut, HospitalOut } from '@/api/types'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { Button } from '@/components/ui/Button'
import { Card, Chip } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { acuityStyle } from '@/lib/acuity'
import { describePerson, lowerFirst, minutes, oneIn } from '@/lib/format'
import { vitalsLine } from '@/lib/handover'
import { useCases, useLive } from '@/store/live'

interface IncomingListProps {
  hospital: HospitalOut
}

/** The ambulances heading to this hospital right now, soonest first. */
function useInbound(hospitalId: string): AmbulanceOut[] {
  return useLive(
    useShallow((store) =>
      store.ambulances
        .filter((ambulance) => ambulance.destination_id === hospitalId)
        .sort((a, b) => a.eta_min - b.eta_min),
    ),
  )
}

function Eta({ value }: { value: number }) {
  return (
    <p className="shrink-0 text-right leading-none">
      <span className="display block text-2xl font-extrabold">{Math.max(1, Math.round(value))}</span>
      <span className="text-2xs text-ink-3">min away</span>
    </p>
  )
}

interface PatientCardProps {
  item: CaseOut
  hospital: HospitalOut
  eta: number
}

/** One of our patients on the way: everything the team needs to get ready, and two answers. */
function PatientCard({ item, hospital, eta }: PatientCardProps) {
  const answer = useAction()
  const openCase = useLive((store) => store.openCase)
  const [asking, setAsking] = useState(false)
  const must = item.needs.filter((need) => need.chance >= 1)
  const may = item.needs.filter((need) => need.chance < 1)

  const turnAway = async (): Promise<void> => {
    await answer.run(() => api.handover(item.id, hospital.id, 'cannot_take'))
    setAsking(false)
  }

  return (
    <li aria-label={`${item.id}, ${item.category_label.toLowerCase()}`} className="rounded-[1rem] border border-line-soft bg-surface-2 p-3.5">
      <div className="flex items-start gap-3">
        <AcuityTag acuity={item.assessment.acuity} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">
            {item.patient.name} · {item.id}, {item.category_label.toLowerCase()}
          </p>
          <p className="text-xs text-ink-2">{describePerson(item.patient.age, item.patient.sex)} · {item.ambulance_registration_no} ({item.ambulance_type}) from {item.ambulance_base_name}</p>
        </div>
        <Eta value={eta} />
      </div>

      <p className="mt-2.5 text-xs leading-snug text-ink-2">{vitalsLine(item)}.</p>
      {(must.length > 0 || may.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {must.map((need) => (
            <Chip key={need.key} tint="brand" title="This patient must have this">
              Needs {lowerFirst(need.label)}
            </Chip>
          ))}
          {may.map((need) => (
            <Chip key={need.key} tint="plain" title={`Chance it is needed: ${oneIn(need.chance)}`}>
              May need {lowerFirst(need.label)}
            </Chip>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.hospital_ready ? (
          <p className="flex h-9 items-center gap-1.5 rounded-control bg-ok-tint px-3 text-sm font-bold text-ok">
            <CircleCheck className="size-4" aria-hidden />
            Team is ready
          </p>
        ) : (
          <Button
            variant="primary"
            busy={answer.busy}
            icon={<CircleCheck className="size-4" aria-hidden />}
            onClick={() => void answer.run(() => api.handover(item.id, hospital.id, 'ready'))}
          >
            We are ready
          </Button>
        )}
        <Button
          variant="danger"
          disabled={answer.busy}
          icon={<XCircle className="size-4" aria-hidden />}
          onClick={() => setAsking(true)}
        >
          Cannot take this patient
        </Button>
        <Button variant="ghost" icon={<MapPinned className="size-4" aria-hidden />} onClick={() => openCase(item.id)}>
          See on the map
        </Button>
      </div>

      <ConfirmDialog
        open={asking}
        title={`Turn ${item.id} away?`}
        confirmLabel="Turn away"
        busy={answer.busy}
        onConfirm={() => void turnAway()}
        onCancel={() => setAsking(false)}
      >
        The ambulance will be sent to the next best hospital straight away, and {hospital.name} will not be
        offered this patient again. Other ambulances are not affected.
      </ConfirmDialog>
    </li>
  )
}

function OtherAmbulance({ ambulance }: { ambulance: AmbulanceOut }) {
  return (
    <li className="flex items-center gap-3 rounded-control px-2 py-1.5">
      <AcuityTag acuity={ambulance.acuity} size="sm" compact />
      <span className="min-w-0 flex-1 truncate text-sm">
        <span className="font-semibold">Ambulance {ambulance.id}</span>{' '}
        <span className="text-ink-3">{acuityStyle(ambulance.acuity).label.toLowerCase()}</span>
      </span>
      <span className="shrink-0 text-xs font-semibold text-ink-2">{minutes(ambulance.eta_min)}</span>
    </li>
  )
}

/** Who is coming: the patients this hospital can prepare for before they arrive. */
export function IncomingList({ hospital }: IncomingListProps) {
  const inbound = useInbound(hospital.id)
  const cases = useCases()
  const ours = cases.filter((item) => item.status === 'en_route' && item.destination_id === hospital.id)
  const others = inbound.filter((ambulance) => ambulance.kind === 'background')
  const etaOf = (item: CaseOut): number => inbound.find((ambulance) => ambulance.id === item.id)?.eta_min ?? item.eta_min

  return (
    <Card
      title="On their way here"
      hint="Told to you before they arrive, so the right team and room are waiting."
      icon={Ambulance}
      tint="brand"
      headingId="incoming-heading"
      action={
        <span className="rounded-full bg-brand-tint px-2.5 py-0.5 text-xs font-bold text-brand-strong">
          {ours.length + others.length}
        </span>
      }
    >
      {ours.length === 0 && others.length === 0 && (
        <p className="rounded-control border border-dashed border-line px-3 py-6 text-center text-sm text-ink-2">
          No ambulance is heading here right now.
          <span className="mt-1 block text-xs text-ink-3">
            Send one from Dispatch, or pick the hospital an ambulance is going to.
          </span>
        </p>
      )}
      {ours.length > 0 && (
        <ul className="space-y-2.5" aria-label="Patients sent by MedRoute">
          {ours.map((item) => (
            <PatientCard key={item.id} item={item} hospital={hospital} eta={etaOf(item)} />
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <>
          <p className="mt-4 mb-1 text-xs font-semibold text-ink-3">Other ambulances in the city</p>
          <ul aria-label="Other ambulances">
            {others.map((ambulance) => (
              <OtherAmbulance key={ambulance.id} ambulance={ambulance} />
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}
