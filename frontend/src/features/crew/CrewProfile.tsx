import { useEffect, useState, type FormEvent } from 'react'

import { api, errorMessage, type AmbulanceProfile } from '@/api/client'
import { Card } from '@/components/ui/Card'

export function CrewProfile() {
  const [status, setStatus] = useState<'available' | 'on_duty' | 'maintenance'>('available')
  const [notes, setNotes] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [profile, setProfile] = useState<AmbulanceProfile | null>(null)

  useEffect(() => {
    void api.ambulanceProfile().then((profile) => {
      setProfile(profile)
      setStatus(profile.status as typeof status)
      setNotes(profile.notes)
    }).catch((error: unknown) => setMessage(errorMessage(error)))
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      await api.updateAmbulanceProfile({ status, notes })
      setMessage('Ambulance record saved.')
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return <Card title="Your ambulance" hint="Vehicle and crew details are loaded from the fleet database; your availability and notes are saved to your profile.">
    {profile && <div className="mb-4 grid gap-3 sm:grid-cols-2">
      <section className="rounded-control border border-line-soft bg-surface-2 p-3">
        <h3 className="text-sm font-bold">Registered crew account</h3>
        <p className="mt-1 text-sm">{profile.username} <span className="text-ink-3">· {profile.email}</span></p>
        <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-3">Assigned vehicle</p>
        <p className="mt-1 font-bold">{profile.registration_no} <span className="font-medium text-ink-2">· {profile.ambulance_type}</span></p>
        <p className="text-sm text-ink-2">{profile.hospital_name} ({profile.hospital_id})</p>
        <p className="mt-3 text-sm">SpO₂ monitor: {profile.spo2_monitor_available ? `available (${profile.spo2_monitor_count})` : 'unavailable'}</p>
        <p className="text-sm">Oxygen cylinders: {profile.onboard_oxygen_cylinders}</p>
      </section>
      <section className="rounded-control border border-line-soft bg-surface-2 p-3">
        <h3 className="text-sm font-bold">Crew on this vehicle</h3>
        {profile.crew.length ? <ul className="mt-2 space-y-2">{profile.crew.map((member) => <li key={member.position} className="text-sm">
          <span className="font-semibold">{member.full_name}</span><span className="text-ink-2"> · {member.role.replaceAll('_', ' ')} · {member.shift_status.replaceAll('_', ' ')}</span>
          {(member.phone || member.license_no) && <span className="block text-xs text-ink-3">{[member.phone, member.license_no].filter(Boolean).join(' · ')}</span>}
        </li>)}</ul> : <p className="mt-2 text-sm text-ink-3">No crew entries recorded.</p>}
      </section>
      <section className="rounded-control border border-line-soft bg-surface-2 p-3 sm:col-span-2">
        <h3 className="text-sm font-bold">Onboard supplies</h3>
        {profile.inventory.length ? <ul className="mt-2 flex flex-wrap gap-2">{profile.inventory.map((item) => <li key={item.item_name} className="rounded-full border border-line-soft bg-surface px-3 py-1.5 text-sm">
          {item.item_name}: <strong>{item.quantity} {item.unit}{item.quantity === 1 ? '' : 's'}</strong>{!item.available && <span className="text-warn"> · unavailable</span>}
        </li>)}</ul> : <p className="mt-2 text-sm text-ink-3">No supply inventory recorded.</p>}
      </section>
    </div>}
    <form onSubmit={(event) => void save(event)} className="space-y-3">
      <label className="block text-sm font-semibold">Availability
        <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2">
          <option value="available">Available</option><option value="on_duty">On duty</option><option value="maintenance">Maintenance</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">Crew notes
        <textarea value={notes} maxLength={500} onChange={(event) => setNotes(event.target.value)} className="mt-1 w-full rounded-control border border-line bg-surface px-3 py-2" rows={3} />
      </label>
      <button disabled={busy} className="rounded-control bg-brand px-4 py-2 font-semibold text-white disabled:opacity-60">Save record</button>
      {message && <p role="status" className="text-sm text-ink-2">{message}</p>}
    </form>
  </Card>
}
