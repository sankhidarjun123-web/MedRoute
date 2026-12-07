import { Layers, LocateFixed, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Segmented } from '@/components/ui/Segmented'
import { useLive } from '@/store/live'

const LOAD_STEPS = ['var(--color-ok)', 'var(--color-t3)', 'var(--color-danger)']

function MapKey({ onClose }: { onClose: () => void }) {
  const others = useLive((store) => store.ambulances.filter((item) => item.kind === 'background').length)
  return (
    <div
      id="map-key"
      className="panel absolute bottom-full left-0 mb-2 w-[17rem] px-3.5 py-3 text-xs shadow-lift"
      style={{ animation: 'rise-in 200ms var(--ease-out-quart)' }}
    >
      <div className="flex items-center justify-between">
        <p className="font-bold text-ink">What the map shows</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the map key"
          className="-mr-1.5 grid size-6 place-items-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <ul className="mt-2 space-y-2 text-ink-2">
        <li className="flex items-center gap-2.5">
          <span
            className="grid size-5 shrink-0 place-items-center rounded-full p-[3px]"
            style={{ background: 'conic-gradient(var(--color-t3) 65%, var(--line) 0)' }}
          >
            <span className="grid size-full place-items-center rounded-full bg-surface text-[8px] leading-none font-black text-sign">
              H
            </span>
          </span>
          Hospital. The ring fills as it gets busier
          <span className="ml-auto flex h-1.5 w-8 shrink-0 overflow-hidden rounded-sm" title="Quiet to over capacity">
            {LOAD_STEPS.map((color) => (
              <span key={color} className="flex-1" style={{ background: color }} />
            ))}
          </span>
        </li>
        <li className="flex items-center gap-2.5">
          <span className="size-4 shrink-0 rounded-full border-[3px] border-white bg-route shadow" />
          The ambulance you are following, and its route
        </li>
        <li className="flex items-center gap-2.5">
          <span className="size-4 shrink-0 rounded-full border-[3px] border-white bg-sign shadow" />
          Where the patient was picked up
        </li>
        <li className="flex items-center gap-2.5">
          <span className="w-4 shrink-0 border-t-2 border-dashed border-ink-2" />
          The way to the nearest hospital, not taken
        </li>
        <li className="flex items-center gap-2.5">
          <span className="grid w-4 shrink-0 place-items-center">
            <span className="size-2 rounded-full bg-ink-2 ring-1 ring-surface" />
          </span>
          {others === 0 ? 'Other ambulances in the city' : `Other ambulances in the city (${others} out now)`}
        </li>
      </ul>
      <p className="mt-2.5 border-t border-line-soft pt-2 text-ink-3">
        Hover over a hospital for its numbers. Click one to pin them.
      </p>
    </div>
  )
}

interface MapDockProps {
  /** Shown at the right-hand end of the dock. */
  children?: ReactNode
}

const DOCK_BUTTON =
  'flex h-7 items-center gap-1.5 rounded-[0.45rem] px-2 text-xs font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink'

/**
 * The strip along the bottom of the map: the map's own controls on the left, and room
 * on the right for whatever the screen wants to put there.
 */
export function MapDock({ children }: MapDockProps) {
  const [keyOpen, setKeyOpen] = useState(false)
  const style = useLive((store) => store.mapStyle)
  const setStyle = useLive((store) => store.setMapStyle)
  const refocus = useLive((store) => store.refocusMap)

  return (
    <div className="pointer-events-none absolute right-3 bottom-3 left-3 z-[500] flex flex-wrap items-end justify-between gap-2 max-md:hidden">
      <div className="pointer-events-auto relative shrink-0">
        {keyOpen && <MapKey onClose={() => setKeyOpen(false)} />}
        <div className="panel flex items-center gap-1 rounded-[0.9rem] p-1 shadow-lift">
          <Segmented
            label="Map style"
            size="sm"
            value={style}
            onChange={setStyle}
            options={[
              { value: 'streets', label: 'Detailed', title: 'Street names, parks and water. Needs internet.' },
              { value: 'clean', label: 'Simple', title: 'Drawn from the project’s own road data. Works offline.' },
            ]}
          />
          <button
            type="button"
            aria-expanded={keyOpen}
            aria-controls={keyOpen ? 'map-key' : undefined}
            onClick={() => setKeyOpen(!keyOpen)}
            className={DOCK_BUTTON}
          >
            <Layers className="size-3.5" aria-hidden />
            Map key
          </button>
          <button type="button" onClick={refocus} title="Show the whole journey again" className={DOCK_BUTTON}>
            <LocateFixed className="size-3.5" aria-hidden />
            Recentre
          </button>
        </div>
      </div>
      <div className="pointer-events-auto min-w-0">{children}</div>
    </div>
  )
}
