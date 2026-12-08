import { ArrowDownRight, ArrowUpRight, BedDouble, ClipboardList, Minus, Users } from 'lucide-react'

import { api } from '@/api/client'
import { readPortalUser } from '@/components/AuthScreen'
import { useAction } from '@/api/hooks'
import type { HospitalOut } from '@/api/types'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { Sparkline } from '@/features/hospitals/Sparkline'
import { percent } from '@/lib/format'
import { useIncidents, useLive } from '@/store/live'

const STEADY_CHANGE = 0.03

function Row({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        {note && <span className="block text-xs text-ink-3">{note}</span>}
      </span>
      {children}
    </li>
  )
}

/**
 * What the hospital tells the system about itself. Every change here is acted on at
 * once: ambulances that can no longer be treated here are sent somewhere else.
 */
export function DeskStatus({ hospital }: { hospital: HospitalOut }) {
  const incidents = useIncidents()
  const action = useAction()
  const portalUser = readPortalUser()
  const role = portalUser?.role
  const canManageHospital = role === 'hospital' || role === 'doctor'
  const here = incidents.filter((incident) => incident.hospital_id === hospital.id)
  const closure = here.find((incident) => incident.kind === 'closure')
  const surge = here.find((incident) => incident.kind === 'er_surge')
  const icuFull = here.find((incident) => incident.kind === 'icu_full')
  const change = hospital.forecast_load - hospital.reported_load
  const Trend = change > STEADY_CHANGE ? ArrowUpRight : change < -STEADY_CHANGE ? ArrowDownRight : Minus

  const updateStatus = (body: { accepting?: boolean; capability?: string; capability_available?: boolean }) =>
    action.run(async () => {
      const updated = await api.updateHospitalStatus(body)
      useLive.getState().applyHospital(updated)
    })

  const setAccepting = (accepting: boolean): void => {
    if (canManageHospital) {
      void updateStatus({ accepting })
      return
    }
    if (accepting && closure) void action.run(() => api.removeIncident(closure.id))
    if (!accepting && !closure) void action.run(() => api.addIncident({ kind: 'closure', hospital_id: hospital.id }))
  }

  const setService = (capability: string, working: boolean): void => {
    if (canManageHospital) {
      void updateStatus({ capability, capability_available: working })
      return
    }
    const outage = here.find((incident) => incident.kind === 'outage' && incident.capability === capability)
    if (working && outage) void action.run(() => api.removeIncident(outage.id))
    if (!working && !outage) {
      void action.run(() => api.addIncident({ kind: 'outage', hospital_id: hospital.id, capability }))
    }
  }

  return (
    <Card
      title="What this hospital reports"
      hint="Change anything and every ambulance is re-checked at once."
      icon={ClipboardList}
      tint="sign"
      headingId="desk-status-heading"
    >
      <ul className="divide-y divide-line-soft">
        <Row label="Accepting ambulances" note="Switch off to send every ambulance elsewhere">
          <Switch
            label="Accepting ambulances"
            checked={hospital.accepting}
            disabled={action.busy}
            onChange={setAccepting}
            onText="Accepting"
            offText="Not accepting"
          />
        </Row>
        {hospital.capabilities.map((service) => (
          <Row key={service.key} label={service.label} note="Only patients who need it are affected">
            <Switch
              label={service.label}
              checked={service.available}
              disabled={action.busy}
              onChange={(working) => setService(service.key, working)}
              onText="Working"
              offText="Out of action"
            />
          </Row>
        ))}
        {hospital.capabilities.length === 0 && (
          <li className="py-2.5 text-sm text-ink-2">This is an emergency department only, with no specialist services.</li>
        )}
      </ul>

      {!canManageHospital && <div className="mt-3 flex flex-wrap gap-2">
        <Button
          disabled={action.busy}
          variant={surge ? 'soft' : 'quiet'}
          aria-pressed={Boolean(surge)}
          icon={<Users className="size-4" aria-hidden />}
          title={surge ? 'Clear the simulated rush' : 'A sudden rush of walk-in patients arrives'}
          onClick={() => void action.run(() => surge ? api.removeIncident(surge.id) : api.addIncident({ kind: 'er_surge', hospital_id: hospital.id }))}
        >
          {surge ? 'Clear patient rush' : 'Report a rush of patients'}
        </Button>
        <Button
          disabled={action.busy || !icuFull && hospital.icu_free === 0}
          variant={icuFull ? 'soft' : 'quiet'}
          aria-pressed={Boolean(icuFull)}
          icon={<BedDouble className="size-4" aria-hidden />}
          title={icuFull ? 'Restore the ICU beds occupied by this simulation' : hospital.icu_beds_available === 0 ? 'This hospital has no ICU beds in service' : 'Every remaining ICU bed is taken'}
          onClick={() => void action.run(() => icuFull ? api.removeIncident(icuFull.id) : api.addIncident({ kind: 'icu_full', hospital_id: hospital.id }))}
        >
          {icuFull ? 'Restore ICU beds' : 'Report the ICU as full'}
        </Button>
      </div>}

      <div className="mt-4 flex items-center gap-4 rounded-control bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-ink-3">Forecast for 30 minutes from now</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-bold">
            {percent(hospital.forecast_load)} full
            <Trend className="size-4 text-ink-3" aria-hidden />
            <span className="text-xs font-medium text-ink-2">
              {change > STEADY_CHANGE ? 'getting busier' : change < -STEADY_CHANGE ? 'easing off' : 'holding steady'}
            </span>
          </p>
        </div>
        <Sparkline values={hospital.trend} label={`Load over the past hour at ${hospital.name}`} />
      </div>
    </Card>
  )
}
