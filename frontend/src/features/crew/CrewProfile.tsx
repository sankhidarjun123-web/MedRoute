import { useEffect, useState, type FormEvent } from 'react'

import { api, errorMessage, type AmbulanceProfile } from '@/api/client'
import { Card } from '@/components/ui/Card'

export function CrewProfile() {
  const [profile, setProfile] = useState<AmbulanceProfile | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.ambulanceProfile().then(setProfile).catch((error: unknown) => setMessage(errorMessage(error)))
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!profile) return
    setBusy(true)
    setMessage('')
    try {
      setProfile(await api.updateAmbulanceProfile({
        status: profile.status,
        notes: profile.notes,
        spo2_monitor_available: profile.spo2_monitor_available,
        spo2_monitor_count: profile.spo2_monitor_count,
        onboard_oxygen_cylinders: profile.onboard_oxygen_cylinders,
        crew: profile.crew.map(({ position, shift_status }) => ({ position, shift_status })),
        inventory: profile.inventory.map(({ item_name, quantity, available, expires_on }) => ({ item_name, quantity, available, expires_on })),
      }))
      setMessage('Ambulance resources saved and sent to dispatch.')
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (!profile) return <Card title="Your ambulance" hint={message || 'Loading the vehicle linked to your crew account…'}><div /></Card>

  const patchCrew = (position: number, shift_status: string) => setProfile((current) => current && ({
    ...current,
    crew: current.crew.map((member) => member.position === position ? { ...member, shift_status } : member),
  }))
  const patchInventory = (item_name: string, changes: Partial<AmbulanceProfile['inventory'][number]>) => setProfile((current) => current && ({
    ...current,
    inventory: current.inventory.map((item) => item.item_name === item_name ? { ...item, ...changes } : item),
  }))

  return <Card title="Your ambulance resources" hint="These updates are saved to your linked vehicle and used by live dispatch matching.">
    <div className="mb-4 grid gap-3 sm:grid-cols-2">
      <section className="rounded-control border border-line-soft bg-surface-2 p-3">
        <h3 className="text-sm font-bold">Registered crew account</h3>
        <p className="mt-1 text-sm">{profile.username} <span className="text-ink-3">· {profile.email}</span></p>
        <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-3">Assigned vehicle</p>
        <p className="mt-1 font-bold">{profile.registration_no} <span className="font-medium text-ink-2">· {profile.ambulance_type}</span></p>
        <p className="text-sm text-ink-2">{profile.hospital_name} ({profile.hospital_id})</p>
      </section>
      <section className="rounded-control border border-line-soft bg-surface-2 p-3">
        <h3 className="text-sm font-bold">Medical equipment</h3>
        <label className="mt-2 flex items-center justify-between gap-3 text-sm">SpO₂ monitor available
          <input type="checkbox" checked={profile.spo2_monitor_available} onChange={(event) => setProfile({ ...profile, spo2_monitor_available: event.target.checked, spo2_monitor_count: event.target.checked ? Math.max(profile.spo2_monitor_count, 1) : 0 })} />
        </label>
        <label className="mt-2 block text-sm">SpO₂ monitors
          <input type="number" min="0" max="20" value={profile.spo2_monitor_count} onChange={(event) => setProfile({ ...profile, spo2_monitor_count: Number(event.target.value), spo2_monitor_available: Number(event.target.value) > 0 })} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2" />
        </label>
        <label className="mt-2 block text-sm">Oxygen cylinders
          <input type="number" min="0" max="100" value={profile.onboard_oxygen_cylinders} onChange={(event) => setProfile({ ...profile, onboard_oxygen_cylinders: Number(event.target.value) })} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2" />
        </label>
      </section>
    </div>

    <form onSubmit={(event) => void save(event)} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">Vehicle availability
          <select value={profile.status} onChange={(event) => setProfile({ ...profile, status: event.target.value as AmbulanceProfile['status'] })} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2">
            <option value="available">Available</option><option value="on_duty">On duty</option><option value="maintenance">Maintenance</option>
          </select>
        </label>
        <label className="block text-sm font-semibold">Crew notes
          <input value={profile.notes} maxLength={500} onChange={(event) => setProfile({ ...profile, notes: event.target.value })} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2" />
        </label>
      </div>

      <section className="rounded-control border border-line-soft p-3">
        <h3 className="text-sm font-bold">Crew shift availability</h3>
        {profile.crew.length ? <div className="mt-2 divide-y divide-line-soft">{profile.crew.map((member) => <div key={member.position} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span><strong>{member.full_name}</strong><span className="text-ink-2"> · {member.role.replaceAll('_', ' ')}</span></span>
          <select aria-label={`${member.full_name} shift status`} value={member.shift_status} onChange={(event) => patchCrew(member.position, event.target.value)} className="rounded-control border border-line bg-surface px-2 py-1.5">
            <option value="on_shift">On shift</option><option value="off_shift">Off shift</option><option value="unassigned">Unavailable</option>
          </select>
        </div>)}</div> : <p className="mt-2 text-sm text-ink-3">No crew entries are recorded for this vehicle.</p>}
      </section>

      <section className="rounded-control border border-line-soft p-3">
        <h3 className="text-sm font-bold">Onboard supplies</h3>
        {profile.inventory.length ? <div className="mt-2 space-y-3">{profile.inventory.map((item) => <div key={item.item_name} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_9rem_auto]">
          <label className="text-sm font-semibold">{item.item_name} <span className="font-normal text-ink-3">({item.unit})</span></label>
          <label className="text-xs text-ink-2">Quantity<input type="number" min="0" value={item.quantity} onChange={(event) => patchInventory(item.item_name, { quantity: Number(event.target.value) })} className="mt-1 w-full rounded-control border border-line bg-surface px-2 py-1.5 text-sm" /></label>
          <label className="text-xs text-ink-2">Expiry date<input type="date" value={item.expires_on ?? ''} onChange={(event) => patchInventory(item.item_name, { expires_on: event.target.value || null })} className="mt-1 w-full rounded-control border border-line bg-surface px-2 py-1.5 text-sm" /></label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={item.available} onChange={(event) => patchInventory(item.item_name, { available: event.target.checked })} />Usable</label>
        </div>)}</div> : <p className="mt-2 text-sm text-ink-3">No supply inventory recorded.</p>}
      </section>

      <button disabled={busy} className="rounded-control bg-brand px-4 py-2 font-semibold text-white disabled:opacity-60">{busy ? 'Saving…' : 'Save resource status'}</button>
      {message && <p role="status" className="text-sm text-ink-2">{message}</p>}
    </form>
  </Card>
}
