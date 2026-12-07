import { BedDouble, DoorClosed, DoorOpen, Users } from 'lucide-react'

import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { HospitalOut } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { useLive } from '@/store/live'

interface HospitalActionsProps {
  hospital: HospitalOut
  size?: 'sm' | 'md'
  /** Short labels for tight spaces such as a table row. The full wording stays in the tooltip. */
  short?: boolean
}

/** The "what if" buttons for one hospital: a rush of patients, a full ICU, closing its doors. */
export function HospitalActions({ hospital, size = 'sm', short = false }: HospitalActionsProps) {
  const action = useAction()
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
        icon={<Users className="size-3.5" aria-hidden />}
        title="A sudden rush of walk-in patients arrives"
        onClick={() => incident('er_surge')}
      >
        {short ? 'Rush' : 'Rush of patients'}
      </Button>
      <Button
        size={size}
        disabled={action.busy || hospital.icu_free === 0}
        icon={<BedDouble className="size-3.5" aria-hidden />}
        title={hospital.icu_beds === 0 ? 'This hospital has no ICU' : 'Every remaining ICU bed is taken'}
        onClick={() => incident('icu_full')}
      >
        Fill ICU
      </Button>
      {closure ? (
        <Button
          size={size}
          disabled={action.busy}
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
