import clsx from 'clsx'
import { Check, Plus } from 'lucide-react'

import type { CaseOut } from '@/api/types'
import { acuityStyle } from '@/lib/acuity'
import { minutes } from '@/lib/format'
import { useCases, useLive } from '@/store/live'

function progress(item: CaseOut): string {
  if (item.status === 'responding') return `ambulance to scene · ${minutes(item.eta_min)}`
  if (item.status === 'en_route') return minutes(item.eta_min)
  return item.status === 'arrived' ? 'arrived' : 'in care'
}

const PILL = 'flex h-9 shrink-0 items-center gap-2 rounded-full border px-3 text-sm font-semibold transition-colors'
const ON = 'border-transparent bg-inverse text-on-inverse'
const OFF = 'border-line-soft bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink'

/**
 * What the side panel is showing: the form for a new emergency, or one of the
 * ambulances already out. One row of pills, so only one thing is ever open.
 */
export function CaseTabs() {
  const cases = useCases()
  const selectedId = useLive((store) => store.selectedCaseId)
  const composing = useLive((store) => store.composing || store.state?.cases.length === 0)
  const selectCase = useLive((store) => store.selectCase)
  const setComposing = useLive((store) => store.setComposing)

  return (
    <div
      role="group"
      aria-label="New emergency, or an ambulance already out"
      className="hide-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-line-soft px-3 py-2.5"
    >
      <button type="button" aria-pressed={composing} onClick={() => setComposing(true)} className={clsx(PILL, composing ? ON : OFF)}>
        <Plus className="size-4" aria-hidden />
        New emergency
      </button>
      {cases.map((item) => {
        const active = !composing && item.id === selectedId
        const urgency = acuityStyle(item.assessment.acuity)
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            title={`${item.category_label}, heading to ${item.destination_name}`}
            onClick={() => selectCase(item.id)}
            className={clsx(PILL, active ? ON : OFF)}
          >
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: urgency.color }} />
            <span>
              <span className="sr-only">Urgency {item.assessment.acuity}, </span>
              {item.id}
            </span>
            <span className={clsx('flex items-center gap-1 text-xs font-medium', active ? 'opacity-75' : 'text-ink-3')}>
              {item.status === 'in_care' && <Check className="size-3" aria-hidden />}
              {progress(item)}
            </span>
          </button>
        )
      })}
    </div>
  )
}
