import { Pause, Play } from 'lucide-react'

import { Segmented } from './ui/Segmented'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { MetaOut } from '@/api/types'
import { speedLabel } from '@/lib/format'
import { useLive } from '@/store/live'

/** The simulated time, with pause and speed. The city runs faster than real life. */
export function SimClock({ meta }: { meta: MetaOut }) {
  const running = useLive((store) => store.clock?.running ?? false)
  const clockLabel = useLive((store) => store.clock?.label ?? '')
  const speed = useLive((store) => store.clock?.speed)
  const action = useAction()
  const [day, time] = clockLabel.split(' ')

  return (
    <div
      role="group"
      aria-label="Simulation clock"
      className="flex h-10 items-center gap-2 rounded-full border border-line-soft bg-surface py-1 pr-1.5 pl-1 max-sm:hidden"
    >
      <button
        type="button"
        onClick={() => void action.run(() => api.setClock({ running: !running }))}
        aria-label={running ? 'Pause the simulation' : 'Resume the simulation'}
        title={running ? 'Pause' : 'Resume'}
        className="grid size-8 place-items-center rounded-full bg-surface-3 text-ink transition-colors hover:bg-line"
      >
        {running ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
      </button>
      <p className="flex items-baseline gap-1.5 pr-1 leading-none" title={`Simulated time in ${meta.city}`}>
        <span className="text-2xs font-medium text-ink-3">{running ? day : 'Paused'}</span>
        <span className="font-mono text-base font-semibold">{time}</span>
      </p>
      <span className="max-xl:hidden">
        <Segmented
          label="Simulation speed"
          size="sm"
          value={speed ?? meta.speeds[0]}
          onChange={(next) => void action.run(() => api.setClock({ speed: next }))}
          options={meta.speeds.map((option) => ({
            value: option,
            label: speedLabel(option),
            title: `${speedLabel(option)} real time`,
          }))}
        />
      </span>
    </div>
  )
}
