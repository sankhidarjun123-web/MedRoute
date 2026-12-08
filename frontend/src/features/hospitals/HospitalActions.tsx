import { BedDouble, DoorClosed, DoorOpen, Users } from 'lucide-react'

import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { HospitalOut } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { useIncidents, useLive } from '@/store/live'

interface HospitalActionsProps {
  hospital: HospitalOut
  size?: 'sm' | 'md'
  /** Short labels for tight spaces such as a table row. The full wording stays in the tooltip. */
  short?: boolean
}

/** The "what if" buttons for one hospital: a rush of patients, a full ICU, closing its doors. */
export function HospitalActions({ hospital, size = 'sm', short = false }: HospitalActionsProps) {
  const action = useAction()
  const incidents = useIncidents()
  const surge = incidents.find((item) => item.kind === 'er_surge' && item.hospital_id === hospital.id)
  const icuFull = incidents.find((item) => item.kind === 'icu_full' && item.hospital_id === hospital.id)
  const closure = useLive((store) =>
    store.state?.incidents.find((item) => item.kind === 'closure' && item.hospital_id === hospital.id),
  )

  const incident = (kind: 'er_surge' | 'icu_full' | 'closure'): void => {
    void action.run(() => api.addIncident({ kind, hospital_id: hospital.id }))
  }

  return (
    <div className={short ? 'flex gap-1.5' : 'flex flex-wrap gap-1.5'}>
      <Button
        size={size}
        disabled={action.busy}
        variant={surge ? 'soft' : 'quiet'}
        aria-pressed={Boolean(surge)}
        icon={<Users className="size-3.5" aria-hidden />}
        title={surge ? 'Clear the simulated rush' : 'A sudden rush of walk-in patients arrives'}
        onClick={() => surge ? void action.run(() => api.removeIncident(surge.id)) : incident('er_surge')}
      >
        {surge ? (short ? 'Clear rush' : 'Clear patient rush') : (short ? 'Rush' : 'Rush of patients')}
      </Button>
      <Button
        size={size}
        disabled={action.busy || !icuFull && hospital.icu_free === 0}
        variant={icuFull ? 'soft' : 'quiet'}
        aria-pressed={Boolean(icuFull)}
        icon={<BedDouble className="size-3.5" aria-hidden />}
        title={icuFull ? 'Restore the ICU beds occupied by this simulation' : hospital.icu_beds_available === 0 ? 'This hospital has no ICU beds in service' : 'Every remaining ICU bed is taken'}
        onClick={() => icuFull ? void action.run(() => api.removeIncident(icuFull.id)) : incident('icu_full')}
      >
        {icuFull ? 'Restore ICU' : short ? 'Fill ICU' : 'Fill ICU beds'}
      </Button>
      {closure ? (
        <Button
          size={size}
          disabled={action.busy}
          aria-pressed="true"
          icon={<DoorOpen className="size-3.5" aria-hidden />}
          onClick={() => void action.run(() => api.removeIncident(closure.id))}
        >
          Reopen
        </Button>
      ) : (
        <Button
          size={size}
          variant="danger"
          disabled={action.busy}
          aria-pressed="false"
          icon={<DoorClosed className="size-3.5" aria-hidden />}
          title="Stop accepting ambulances"
          onClick={() => incident('closure')}
        >
          {short ? 'Close' : 'Close to ambulances'}
        </Button>
      )}
    </div>
  )
}
