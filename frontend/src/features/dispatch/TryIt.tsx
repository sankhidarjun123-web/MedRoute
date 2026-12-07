import { BedDouble, DoorClosed, TrafficCone, Users, type LucideIcon } from 'lucide-react'

import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import { useSelectedCase } from '@/store/live'

interface WhatIf {
  kind: 'traffic_jam' | 'er_surge' | 'icu_full' | 'closure'
  label: string
  hint: string
  icon: LucideIcon
}

const WHAT_IFS: readonly WhatIf[] = [
  { kind: 'traffic_jam', label: 'Traffic jam', hint: 'Block the road in front of the ambulance', icon: TrafficCone },
  { kind: 'er_surge', label: 'Patient rush', hint: 'A crowd of patients arrives at the destination', icon: Users },
  { kind: 'icu_full', label: 'Fill ICU', hint: 'Every intensive-care bed at the destination is taken', icon: BedDouble },
  { kind: 'closure', label: 'Close hospital', hint: 'The destination stops accepting ambulances', icon: DoorClosed },
]

/**
 * Change the world under the ambulance that is being followed, and watch the system
 * react. It sits on the map because the map is where the change shows.
 */
export function TryIt() {
  const item = useSelectedCase()
  const action = useAction()
  if (!item || item.status !== 'en_route') return null

  const trigger = (kind: WhatIf['kind']): void => {
    const target = kind === 'traffic_jam' ? { case_id: item.id } : { hospital_id: item.destination_id }
    void action.run(() => api.addIncident({ kind, ...target }))
  }

  return (
    <div role="group" aria-label="Test it: change something on the way" className="panel flex items-center gap-1 rounded-[0.9rem] p-1 shadow-lift">
      <span className="px-2 text-xs font-bold text-ink">Test it</span>
      {WHAT_IFS.map((option) => (
        <button
          key={option.kind}
          type="button"
          disabled={action.busy}
          title={option.hint}
          onClick={() => trigger(option.kind)}
          className="flex h-7 items-center gap-1.5 rounded-[0.45rem] bg-surface-2 px-2 text-xs font-semibold text-ink-2 transition-colors hover:bg-brand-tint hover:text-brand-strong disabled:opacity-50"
        >
          <option.icon className="size-3.5" aria-hidden />
          {option.label}
        </button>
      ))}
    </div>
  )
}
