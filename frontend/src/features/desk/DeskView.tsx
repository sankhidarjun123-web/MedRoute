import { Activity, Ambulance, BedDouble, CircleCheck, Hourglass, UserCheck } from 'lucide-react'
import { useEffect } from 'react'

import { DeskStatus } from './DeskStatus'
import { IncomingList } from './IncomingList'
import type { CaseOut, HospitalOut } from '@/api/types'
import { HospitalArt } from '@/components/HospitalArt'
import { readPortalUser } from '@/components/AuthScreen'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { Card, Chip, StatTile } from '@/components/ui/Card'
import { percent } from '@/lib/format'
import { loadStyle } from '@/lib/load'
import { useCases, useHospitals, useLive } from '@/store/live'

const KIND_LABELS: Record<string, string> = {
  tertiary: 'Teaching hospital',
  general: 'General hospital',
  community: 'Community hospital',
}

/** The hospital an ambulance of ours is heading to, so the desk opens on something happening. */
function busiestDesk(hospitals: readonly HospitalOut[], cases: readonly CaseOut[]): HospitalOut | undefined {
  const heading = cases.find((item) => item.status === 'en_route')?.destination_id
  return hospitals.find((hospital) => hospital.id === heading) ?? hospitals[0]
}

function Arrived({ cases }: { cases: CaseOut[] }) {
  return (
    <Card title="Arrived from MedRoute" hint="Patients this system sent here." icon={UserCheck} tint="ok" headingId="arrived-heading">
      {cases.length === 0 ? (
        <p className="text-sm text-ink-2">Nobody yet in this session.</p>
      ) : (
        <ul className="space-y-1.5">
          {cases.map((item) => (
            <li key={item.id} className="flex items-center gap-3 rounded-control bg-surface-2 px-3 py-2">
              <AcuityTag acuity={item.assessment.acuity} size="sm" compact />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                {item.id}, {item.category_label.toLowerCase()}
              </span>
              <span className="shrink-0 text-xs text-ink-2">
                {item.status === 'in_care'
                  ? `In treatment ${item.minutes_to_care ?? 0} min after the call`
                  : 'Waiting for a treatment bay'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/**
 * One hospital's side of the story: who is coming, how full it is, and the switches
 * that tell the system what it can and cannot do right now.
 */
export default function DeskView() {
  const hospitals = useHospitals()
  const cases = useCases()
  const deskId = useLive((store) => store.deskHospitalId)
  const openDesk = useLive((store) => store.openDesk)
  const role = readPortalUser()?.role
  const hospital = hospitals.find((item) => item.id === deskId) ?? busiestDesk(hospitals, cases)
  // Once a desk is showing it stays put. Without this, turning a patient away would
  // carry the screen off to whichever hospital the ambulance went to next.
  const shownId = hospital?.id
  useEffect(() => {
    if (!deskId && shownId) openDesk(shownId)
  }, [deskId, shownId, openDesk])
  if (!hospital) return <p className="p-5 text-sm text-ink-2">No hospitals are loaded yet.</p>

  const style = loadStyle(hospital.load)
  const arrived = cases.filter((item) => item.status !== 'en_route' && item.destination_id === hospital.id)
  const down = hospital.capabilities.filter((service) => !service.available)

  return (
    <div className="scroll-quiet h-full space-y-4 overflow-y-auto px-4 pb-5 md:px-5">
      <section aria-label="Which hospital" className="panel flex flex-wrap items-center gap-4 overflow-hidden p-3">
        <HospitalArt id={hospital.id} kind={hospital.kind} className="h-16 w-36 shrink-0 rounded-[0.9rem] max-sm:hidden" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-ink-3">You are at the desk of</p>
          <h2 className="truncate text-xl leading-tight font-extrabold">{hospital.name}</h2>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Chip tint="plain">{KIND_LABELS[hospital.kind] ?? hospital.kind}</Chip>
            {hospital.accepting ? (
              <Chip tint="ok" icon={CircleCheck}>
                Accepting ambulances
              </Chip>
            ) : (
              <Chip tint="danger">Not accepting ambulances</Chip>
            )}
            {down.map((service) => (
              <Chip key={service.key} tint="warn">
                {service.label} out of action
              </Chip>
            ))}
          </div>
        </div>
        {role !== 'hospital' && role !== 'doctor' && <label className="flex shrink-0 flex-col gap-1 text-xs font-medium text-ink-3">
          Switch hospital
          <select
            value={hospital.id}
            onChange={(event) => openDesk(event.target.value)}
            className="h-10 max-w-[18rem] rounded-control border border-line bg-surface px-3 text-sm font-semibold text-ink"
          >
            {hospitals.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
                {option.inbound > 0 ? ` (${option.inbound} on the way)` : ''}
              </option>
            ))}
          </select>
        </label>}
      </section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          icon={Activity}
          tint={hospital.load >= 1 ? 'danger' : hospital.load >= 0.8 ? 'warn' : 'ok'}
          label="Emergency department"
          value={percent(hospital.load)}
          unit={style.label.toLowerCase()}
          note={`${hospital.occupied} of ${hospital.er_bays} treatment bays in use`}
        />
        <StatTile
          icon={Hourglass}
          tint={hospital.waiting > 0 ? 'warn' : 'ok'}
          label="Waiting for a bay"
          value={hospital.waiting}
          unit={hospital.waiting === 1 ? 'patient' : 'patients'}
        />
        <StatTile
          icon={BedDouble}
          tint={hospital.icu_beds_available > 0 && hospital.icu_free === 0 ? 'danger' : 'sign'}
          label="ICU beds free"
          value={hospital.icu_beds_available === 0 ? 'None' : hospital.icu_free}
          unit={hospital.icu_beds_available === 0 ? 'no ICU beds in service' : `of ${hospital.icu_beds_available} in service`}
        />
        <StatTile icon={Ambulance} tint="brand" label="Ambulances on the way" value={hospital.inbound} />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <IncomingList hospital={hospital} />
          <Arrived cases={arrived} />
        </div>
        <DeskStatus hospital={hospital} />
      </div>
    </div>
  )
}
