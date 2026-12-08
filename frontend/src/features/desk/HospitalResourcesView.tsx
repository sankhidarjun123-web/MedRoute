import { useEffect, useState } from 'react'
import { Activity, BedDouble, Building2, KeyRound, MapPin, Plus, Save, Trash2 } from 'lucide-react'

import { api, errorMessage, type HospitalResources } from '@/api/client'
import { readPortalUser } from '@/components/AuthScreen'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { useAction } from '@/api/hooks'

export default function HospitalResourcesView() {
  const user = readPortalUser()
  const [resources, setResources] = useState<HospitalResources | null>(null)
  const [beds, setBeds] = useState('')
  const [newCapability, setNewCapability] = useState('')
  const [rotatedCode, setRotatedCode] = useState('')
  const [loadingError, setLoadingError] = useState('')
  const action = useAction()

  useEffect(() => {
    let active = true
    void api.hospitalResources().then((value) => {
      if (!active) return
      setResources(value)
      setBeds(String(value.icu_beds_available))
    }).catch((error: unknown) => { if (active) setLoadingError(errorMessage(error)) })
    return () => { active = false }
  }, [user?.resource_id])

  async function saveBeds() {
    const amount = Number(beds)
    const ok = await action.run(async () => {
      const updated = await api.updateHospitalResources({ icu_beds_available: amount })
      setResources(updated)
      setBeds(String(updated.icu_beds_available))
      return updated
    })
    if (ok) setLoadingError('')
  }

  async function saveCapabilities() {
    if (!resources) return
    const ok = await action.run(async () => {
      const updated = await api.updateHospitalCapabilities({
        capabilities: resources.capabilities.map(({ key, available }) => ({ key, available })),
      })
      setResources(updated)
      return updated
    })
    if (ok) setNewCapability('')
  }

  async function setAccepting(accepting: boolean) {
    const ok = await action.run(async () => {
      const updated = await api.updateHospitalStatus({ accepting })
      if (resources) setResources({ ...resources, accepting: updated.accepting })
      return updated
    })
    if (ok) setLoadingError('')
  }

  function addCapability() {
    if (!resources || !newCapability) return
    const option = resources.capability_options.find((item) => item.key === newCapability)
    if (!option) return
    setResources({
      ...resources,
      capabilities: [...resources.capabilities, { ...option, available: true }].sort((a, b) => a.label.localeCompare(b.label)),
    })
    setNewCapability('')
  }

  if (!user || (user.role !== 'hospital' && user.role !== 'doctor')) {
    return <div className="p-6 text-sm text-ink-2">This page is for hospital staff.</div>
  }

  const invalidBeds = !beds.trim() || !Number.isInteger(Number(beds)) || Number(beds) < 0 ||
    Number(beds) > (resources?.icu_beds ?? 0)

  return (
    <div className="h-full overflow-y-auto bg-surface-2 px-4 py-5 md:px-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-strong">Hospital management</p>
            <h1 className="mt-1 text-2xl font-bold">Operational status</h1>
            <p className="mt-1 text-sm text-ink-2">Update live capacity, ambulance acceptance, and service availability.</p>
          </div>
        </header>
        {loadingError && <p role="alert" className="rounded-control bg-warn-fill px-3 py-2 text-sm text-[#431407]">{loadingError}</p>}
        {resources && <>
          <Card title="Hospital record" hint="Identity and location details are managed centrally." icon={Building2}>
            <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
              <div><dt className="text-xs text-ink-3">Hospital name</dt><dd className="text-sm font-semibold">{resources.name}</dd></div>
              <div><dt className="text-xs text-ink-3">Hospital type</dt><dd className="text-sm font-semibold capitalize">{resources.kind}</dd></div>
              <div><dt className="text-xs text-ink-3">Hospital ID</dt><dd className="text-sm font-semibold">{resources.id}</dd></div>
              <div><dt className="text-xs text-ink-3">Routing junction</dt><dd className="text-sm font-semibold">{resources.node}</dd></div>
              <div className="sm:col-span-2"><dt className="flex items-center gap-1 text-xs text-ink-3"><MapPin className="size-3.5" aria-hidden />Location</dt><dd className="text-sm font-semibold">{resources.latitude.toFixed(6)}, {resources.longitude.toFixed(6)}</dd></div>
            </dl>
          </Card>

          <Card title="Emergency department and ICU" hint="Operational changes are saved to the database and applied to routing immediately." icon={Activity} tint="sign">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-control border border-line-soft bg-surface px-3 py-3">
                <span><span className="block text-sm font-semibold">Accepting ambulances</span><span className="text-xs text-ink-3">Closed hospitals are excluded from routing.</span></span>
                <Switch label="Accepting ambulances" checked={resources.accepting} disabled={action.busy}
                  onChange={(value) => void setAccepting(value)} onText="Accepting" offText="Closed" />
              </div>
              <div className="rounded-control border border-line-soft bg-surface px-3 py-3">
                <p className="text-xs text-ink-3">Emergency treatment bays</p><p className="text-sm font-semibold">{resources.er_bays}</p>
              </div>
              <div className="rounded-control border border-line-soft bg-surface px-3 py-3">
                <p className="text-xs text-ink-3">Total ICU beds</p><p className="text-sm font-semibold">{resources.icu_beds}</p>
              </div>
              <label className="block text-sm font-semibold">ICU beds in service
                <div className="mt-1.5 flex max-w-md gap-2">
                  <input type="number" min={0} max={resources.icu_beds} step={1} value={beds}
                    onChange={(event) => setBeds(event.target.value)}
                    className="min-w-0 flex-1 rounded-control border border-line-soft bg-surface px-3 py-2" />
                  <Button variant="primary" busy={action.busy} disabled={invalidBeds || Number(beds) === resources.icu_beds_available}
                    icon={<BedDouble className="size-4" aria-hidden />} onClick={() => void saveBeds()}>Save beds</Button>
                </div>
                <span className="mt-1 block text-xs font-normal text-ink-3">Available to routing, out of {resources.icu_beds} total beds.</span>
              </label>
              <div className="rounded-control border border-line-soft bg-surface px-3 py-3">
                <p className="text-xs text-ink-3">Daily walk-in patients</p><p className="text-sm font-semibold">{resources.daily_walkins}</p>
                <p className="mt-1 text-xs text-ink-3">Fixed simulation input</p>
              </div>
            </div>
          </Card>

          <Card title="Hospital capabilities" hint="Loaded from this hospital's database records. Add, remove, or change service status, then save." icon={BedDouble} tint="brand">
            <div className="mb-3 flex flex-wrap gap-2">
              <select aria-label="Capability to add" value={newCapability} onChange={(event) => setNewCapability(event.target.value)}
                className="min-w-56 rounded-control border border-line-soft bg-surface px-3 py-2 text-sm">
                <option value="">Choose a capability</option>
                {resources.capability_options.filter((option) => !resources.capabilities.some((item) => item.key === option.key)).map((option) =>
                  <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
              <Button disabled={!newCapability || action.busy} icon={<Plus className="size-4" aria-hidden />} onClick={addCapability}>Add capability</Button>
            </div>
            {resources.capabilities.length ? <ul className="divide-y divide-line-soft">
              {resources.capabilities.map((service) => <li key={service.key} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0"><span className="block text-sm font-semibold">{service.label}</span><span className="text-xs text-ink-3">{service.key}</span></span>
                <div className="flex items-center gap-3">
                  <Switch label={`${service.label} available`} checked={service.available} disabled={action.busy}
                    onChange={(available) => setResources({
                      ...resources,
                      capabilities: resources.capabilities.map((item) => item.key === service.key ? { ...item, available } : item),
                    })} onText="Working" offText="Unavailable" />
                  <button type="button" aria-label={`Remove ${service.label}`} title="Remove capability" disabled={action.busy}
                    onClick={() => setResources({ ...resources, capabilities: resources.capabilities.filter((item) => item.key !== service.key) })}
                    className="grid size-9 place-items-center rounded-control text-ink-3 hover:bg-danger-tint hover:text-danger disabled:opacity-50">
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </div>
              </li>)}
            </ul> : <p className="py-3 text-sm text-ink-2">No specialist capabilities are listed for this hospital.</p>}
            <div className="mt-3 flex justify-end">
              <Button variant="primary" busy={action.busy} disabled={resources.capabilities.length > 50 || new Set(resources.capabilities.map((item) => item.key)).size !== resources.capabilities.length}
                icon={<Save className="size-4" aria-hidden />} onClick={() => void saveCapabilities()}>Save capabilities</Button>
            </div>
          </Card>

          <Card title="Staff enrollment code" hint="Generate a replacement if the current hospital code should no longer be used." icon={KeyRound} tint="warn">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="quiet" busy={action.busy} onClick={() => void action.run(async () => {
                const result = await api.rotateHospitalEnrollmentCode()
                setRotatedCode(result.enrollment_code)
                return result
              })}>Generate new enrollment code</Button>
              {rotatedCode && <code className="rounded-control bg-surface-2 px-3 py-2 font-mono text-sm">{rotatedCode}</code>}
              {rotatedCode && <Button size="sm" onClick={() => void navigator.clipboard.writeText(rotatedCode)}>Copy code</Button>}
            </div>
            <p className="mt-2 text-xs text-ink-3">The previous code stops working immediately. Save this replacement before leaving the page.</p>
          </Card>
        </>}
      </div>
    </div>
  )
}
