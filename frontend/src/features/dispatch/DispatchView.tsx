import { CaseTabs } from './CaseTabs'
import { DemoCaption } from './DemoCaption'
import { EmergencyForm } from './EmergencyForm'
import { HospitalCard } from './HospitalCard'
import { TryIt } from './TryIt'
import type { MetaOut } from '@/api/types'
import { DecisionPanel } from '@/features/decision/DecisionPanel'
import { CityMap } from '@/features/map/CityMap'
import { MapDock } from '@/features/map/MapDock'
import { useLive, useSelectedCase } from '@/store/live'

interface DispatchViewProps {
  meta: MetaOut
  active: boolean
}

/**
 * The main screen: the map, and one panel beside it. The panel shows one thing at a
 * time, either the form for a new emergency or the ambulance that was picked, so the
 * map always has most of the room. On a narrow screen the panel goes under the map.
 */
export function DispatchView({ meta, active }: DispatchViewProps) {
  const item = useSelectedCase()
  const composing = useLive((store) => store.composing)
  const showForm = composing || !item

  return (
    <div className="dispatch scroll-quiet flex h-full gap-4 px-4 pb-4 md:px-5 max-xl:flex-col max-xl:overflow-y-auto">
      <section
        aria-label="Map"
        className="panel relative min-h-0 min-w-0 flex-1 overflow-hidden max-xl:h-[58vh] max-xl:flex-none"
      >
        <CityMap meta={meta} active={active} />
        <DemoCaption />
        <MapDock>
          <TryIt />
        </MapDock>
        <HospitalCard />
      </section>

      <aside
        aria-label={showForm ? 'New emergency' : 'The selected ambulance'}
        className="panel flex min-h-0 flex-col overflow-hidden xl:w-[25.5rem] xl:shrink-0 max-xl:shrink-0"
      >
        <CaseTabs />
        <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
          {/* The form stays mounted while a case is open, so what was typed is not lost. */}
          <div className={showForm ? undefined : 'hidden'}>
            <EmergencyForm meta={meta} />
          </div>
          {!showForm && <DecisionPanel />}
        </div>
      </aside>
    </div>
  )
}
