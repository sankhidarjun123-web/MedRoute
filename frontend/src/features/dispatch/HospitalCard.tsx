import { ArrowRight, X } from 'lucide-react'

import { Button } from '@/components/ui/Button'

import { HospitalActions } from '@/features/hospitals/HospitalActions'
import { LoadBar } from '@/features/hospitals/LoadBar'
import { percent, plural } from '@/lib/format'
import { loadStyle } from '@/lib/load'
import { useLive } from '@/store/live'

const KIND_LABELS: Record<string, string> = {
  tertiary: 'Teaching hospital',
  general: 'General hospital',
  community: 'Community hospital',
}

/** Details of the hospital picked on the map, with its "what if" controls. */
export function HospitalCard() {
  const hospital = useLive((store) => store.state?.hospitals.find((item) => item.id === store.selectedHospitalId))
  const close = useLive((store) => store.selectHospital)
  const openDesk = useLive((store) => store.openDesk)
  if (!hospital) return null
  const style = loadStyle(hospital.load)

  return (
    <aside
      aria-label={hospital.name}
      className="panel absolute top-3 left-3 z-[520] w-[21rem] max-w-[calc(100%-1.5rem)] p-4 shadow-lift"
      style={{ animation: 'rise-in 200ms var(--ease-out-quart)' }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="display text-lg leading-tight font-bold">{hospital.name}</h3>
          <p className="text-xs text-ink-3">{KIND_LABELS[hospital.kind] ?? hospital.kind}</p>
        </div>
        <button
          type="button"
          onClick={() => close(null)}
          aria-label="Close hospital details"
          className="-mt-1 -mr-1 grid size-7 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {!hospital.accepting && (
        <p className="mt-2 rounded-control bg-danger-tint px-2 py-1 text-xs font-bold text-danger">
          Not accepting ambulances
        </p>
      )}

      <div className="mt-3 flex items-baseline justify-between text-xs">
        <span className="text-ink-3">Emergency department</span>
        <span className="font-bold">
          {percent(hospital.load)} <span className="font-normal text-ink-2">{style.label.toLowerCase()}</span>
        </span>
      </div>
      <div className="mt-1">
        <LoadBar load={hospital.load} />
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div>
          <dt className="text-ink-3">Waiting</dt>
          <dd className="text-base font-bold">{hospital.waiting}</dd>
        </div>
        <div>
          <dt className="text-ink-3">ICU beds free</dt>
          <dd className="text-base font-bold">
            {hospital.icu_beds_available === 0 ? 'None' : `${hospital.icu_free} of ${hospital.icu_beds_available}`}
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">On their way</dt>
          <dd className="text-base font-bold">{plural(hospital.inbound, 'ambulance')}</dd>
        </div>
      </dl>

      <p className="mt-2.5 text-xs leading-snug text-ink-2">
        {hospital.capabilities.length > 0
          ? hospital.capabilities
              .map((item) => (item.available ? item.label : `${item.label} (out of action)`))
              .join(', ')
          : 'Emergency department only'}
      </p>

      <div className="mt-3 border-t border-line-soft pt-3">
        <p className="mb-2 text-xs text-ink-3">Test the system: change this hospital</p>
        <HospitalActions hospital={hospital} />
      </div>
      <Button
        className="mt-3 w-full"
        variant="soft"
        onClick={() => {
          close(null)
          openDesk(hospital.id)
        }}
      >
        Open this hospital&rsquo;s desk
        <ArrowRight className="size-4" aria-hidden />
      </Button>
    </aside>
  )
}
