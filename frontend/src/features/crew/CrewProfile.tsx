import { useEffect, useState, type FormEvent } from 'react'

import { api, errorMessage } from '@/api/client'
import { Card } from '@/components/ui/Card'

export function CrewProfile() {
  const [status, setStatus] = useState<'available' | 'on_duty' | 'maintenance'>('available')
  const [notes, setNotes] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.ambulanceProfile().then((profile) => {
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

  return <Card title="Your ambulance record" hint="Updates are saved to the ambulance linked to your account.">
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
