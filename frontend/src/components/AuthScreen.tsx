import { useState, type FormEvent } from 'react'

import { api, errorMessage } from '@/api/client'

type Role = 'patient' | 'hospital' | 'doctor' | 'ambulance'

export interface PortalUser {
  id: number
  username: string
  role: Role
  resource_id: string | null
}

export function readPortalUser(): PortalUser | null {
  try {
    const value = localStorage.getItem('medroute.user')
    return value ? (JSON.parse(value) as PortalUser) : null
  } catch {
    return null
  }
}

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [role, setRole] = useState<Role>('patient')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [resourceId, setResourceId] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = mode === 'login'
        ? await api.login(username, password)
        : await api.register({ username, password, role, ...(role === 'patient' ? {} : { resource_id: resourceId, invite_code: inviteCode }) })
      localStorage.setItem('medroute.token', result.token)
      localStorage.setItem('medroute.user', JSON.stringify(result.user))
      window.location.reload()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid h-full place-items-center bg-surface-2 px-5 py-10">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-2xl border border-line-soft bg-surface p-7 shadow-xl">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brand-strong">MedRoute AI</p>
          <h1 className="mt-2 text-2xl font-bold">{mode === 'login' ? 'Sign in to your dashboard' : 'Create your account'}</h1>
          <p className="mt-2 text-sm text-ink-2">Choose the secure workspace for your role.</p>
        </div>
        {mode === 'register' && <label className="block text-sm font-semibold">Dashboard role
          <select className="mt-1.5 w-full rounded-control border border-line-soft bg-surface px-3 py-2.5" value={role} onChange={(event) => setRole(event.target.value as Role)}>
            <option value="patient">Patient</option><option value="hospital">Hospital staff</option><option value="doctor">Doctor</option><option value="ambulance">Ambulance crew</option>
          </select>
        </label>}
        <label className="block text-sm font-semibold">Username<input required minLength={3} autoComplete="username" className="mt-1.5 w-full rounded-control border border-line-soft bg-surface px-3 py-2.5" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
        <label className="block text-sm font-semibold">Password<input required minLength={10} type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className="mt-1.5 w-full rounded-control border border-line-soft bg-surface px-3 py-2.5" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {mode === 'register' && role !== 'patient' && <>
          <label className="block text-sm font-semibold">Linked hospital or ambulance ID<input required className="mt-1.5 w-full rounded-control border border-line-soft bg-surface px-3 py-2.5" value={resourceId} onChange={(event) => setResourceId(event.target.value)} /></label>
          <label className="block text-sm font-semibold">Enrollment code<input required type="password" className="mt-1.5 w-full rounded-control border border-line-soft bg-surface px-3 py-2.5" value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} /></label>
        </>}
        {error && <p role="alert" className="rounded-control bg-warn-fill px-3 py-2 text-sm text-[#431407]">{error}</p>}
        <button disabled={busy} className="w-full rounded-control bg-brand px-4 py-3 font-bold text-white disabled:opacity-60">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="w-full py-2 text-sm font-semibold text-brand-strong" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>
          {mode === 'login' ? 'New to MedRoute? Create an account' : 'Already registered? Sign in'}
        </button>
      </form>
    </div>
  )
}
