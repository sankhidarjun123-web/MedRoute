import clsx from 'clsx'
import { useState } from 'react'
import { ArrowDownRight, ArrowUpDown, ArrowUpRight, Minus, X } from 'lucide-react'

import { HospitalActions } from './HospitalActions'
import { LoadBar } from './LoadBar'
import { Sparkline } from './Sparkline'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { HospitalOut } from '@/api/types'
import { StartOver } from '@/components/StartOver'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Segmented'
import { percent, signed } from '@/lib/format'
import { loadStyle } from '@/lib/load'
import { useHospitals, useIncidents, useLive } from '@/store/live'

const DELAYS = [0, 5, 10, 15, 30] as const

function busiestFirst(hospitals: readonly HospitalOut[]): string[] {
  return [...hospitals].sort((a, b) => b.load - a.load).map((hospital) => hospital.id)
}
const STEADY_CHANGE = 0.03

function Forecast({ hospital }: { hospital: HospitalOut }) {
  const change = hospital.forecast_load - hospital.reported_load
  const Icon = change > STEADY_CHANGE ? ArrowUpRight : change < -STEADY_CHANGE ? ArrowDownRight : Minus
  const tone = change > STEADY_CHANGE ? 'text-danger' : change < -STEADY_CHANGE ? 'text-ok' : 'text-ink-3'
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-bold">{percent(hospital.forecast_load)}</span>
      <Icon className={clsx('size-4', tone)} aria-hidden />
      <span className={clsx('text-xs', tone)}>{signed(change * 100)}</span>
    </span>
  )
}

function Beds({ free, total }: { free: number; total: number }) {
  if (total === 0) return <span className="text-ink-3">No ICU</span>
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className={clsx('font-bold', free === 0 && 'text-danger')}>{free}</span>
      <span className="text-xs text-ink-3">of {total}</span>
    </span>
  )
}

function Row({ hospital }: { hospital: HospitalOut }) {
  const style = loadStyle(hospital.load)
  const openDesk = useLive((store) => store.openDesk)
  return (
    <tr className={clsx('border-t border-line-soft align-middle', !hospital.accepting && 'bg-danger-tint/50')}>
      <th scope="row" className="py-2.5 pr-4 pl-5 text-left font-normal">
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openDesk(hospital.id)}
            title="Open this hospital's desk"
            className="text-left font-bold hover:text-sign hover:underline"
          >
            {hospital.name}
          </button>
          {!hospital.accepting && (
            <span className="rounded-sm bg-danger px-1.5 text-2xs leading-[1.15rem] font-bold text-white">closed</span>
          )}
        </span>
        <span className="block max-w-[26rem] truncate text-xs text-ink-3">
          {hospital.capabilities.length > 0
            ? hospital.capabilities
                .map((item) => (item.available ? item.label : `${item.label} (out of action)`))
                .join(', ')
            : 'Emergency department only'}
        </span>
      </th>
      <td className="w-56 py-2.5 pr-5">
        <span className="mb-1 flex items-baseline justify-between">
          <span className="font-bold">{percent(hospital.load)}</span>
          <span className="text-xs text-ink-2">{style.label}</span>
        </span>
        <LoadBar load={hospital.load} marker={hospital.reported_load} />
      </td>
      <td className="py-2.5 pr-5">
        <Sparkline values={hospital.trend} label={`Load over the past hour at ${hospital.name}`} />
      </td>
      <td className="py-2.5 pr-5">
        <Forecast hospital={hospital} />
      </td>
      <td className="py-2.5 pr-5 text-right font-bold">{hospital.waiting}</td>
      <td className="py-2.5 pr-5 text-right">
        <Beds free={hospital.icu_free} total={hospital.icu_beds_available} />
      </td>
      <td className="py-2.5 pr-5 text-right font-bold">{hospital.inbound}</td>
      <td className="py-2.5 pr-5">
        <HospitalActions hospital={hospital} short />
      </td>
    </tr>
  )
}

/** Every hospital at a glance, with the controls that change the world. */
export default function HospitalsView() {
  const hospitals = useHospitals()
  const incidents = useIncidents()
  const delay = useLive((store) => store.state?.info_delay_min ?? 0)
  const action = useAction()
  // The order is fixed when the screen opens and only changes on request. Re-sorting
  // every second would slide rows about under the mouse, and one of the buttons on
  // each row closes a hospital.
  const [order, setOrder] = useState<string[]>(() => busiestFirst(hospitals))
  const byId = new Map(hospitals.map((hospital) => [hospital.id, hospital]))
  const listed = order.flatMap((id) => byId.get(id) ?? [])
  const rows = [...listed, ...hospitals.filter((hospital) => !order.includes(hospital.id))]

  return (
    <div className="scroll-quiet h-full overflow-y-auto px-4 pb-5 md:px-5">
      <div className="panel overflow-hidden">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-5 pt-5 pb-5">
        <div className="max-w-[40rem]">
          <p className="text-sm text-ink-2">
            Busiest first, as it stood when this screen opened. The bar shows the emergency department's
            true load right now; the thin mark on it is what the last status report said, which is all the
            system gets to see.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex items-center gap-2.5 text-sm">
            <span className="text-ink-2">Status reports are</span>
            <Segmented
              label="Age of hospital status reports, in minutes"
              value={delay}
              disabled={action.busy}
              onChange={(minutes) => void action.run(() => api.setDelay(minutes))}
              options={DELAYS.map((minutes) => ({ value: minutes, label: `${minutes}` }))}
            />
            <span className="text-ink-2">min old</span>
          </div>
          <Button
            icon={<ArrowUpDown className="size-4" aria-hidden />}
            onClick={() => setOrder(busiestFirst(hospitals))}
          >
            Sort by load now
          </Button>
          <StartOver />
        </div>
      </header>

      {incidents.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-5 pb-4" aria-label="Active incidents">
          {incidents.map((incident) => (
            <li
              key={incident.id}
              className="flex items-center gap-2 rounded-control bg-warn-tint py-1 pr-1 pl-3 text-sm shadow-[inset_3px_0_0_var(--color-warn)]"
            >
              <span className="font-semibold">{incident.label}</span>
              {incident.minutes_left !== null && (
                <span className="text-xs text-ink-2">clears in {incident.minutes_left} min</span>
              )}
              <button
                type="button"
                aria-label={`Clear: ${incident.label}`}
                onClick={() => void action.run(() => api.removeIncident(incident.id))}
                className="grid size-6 place-items-center rounded-control text-ink-2 hover:bg-warn/20 hover:text-ink"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[68rem] border-collapse text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-3">
              <th scope="col" className="py-2 pr-4 pl-5 font-semibold">Hospital</th>
              <th scope="col" className="py-2 pr-5 font-semibold">Load now</th>
              <th scope="col" className="py-2 pr-5 font-semibold">Past hour</th>
              <th scope="col" className="py-2 pr-5 font-semibold">Forecast, 30 min</th>
              <th scope="col" className="py-2 pr-5 text-right font-semibold">Waiting</th>
              <th scope="col" className="py-2 pr-5 text-right font-semibold">ICU free</th>
              <th scope="col" className="py-2 pr-5 text-right font-semibold">Inbound</th>
              <th scope="col" className="py-2 pr-5 font-semibold">What if</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((hospital) => (
              <Row key={hospital.id} hospital={hospital} />
            ))}
          </tbody>
        </table>
      </div>
      </div>
    </div>
  )
}
