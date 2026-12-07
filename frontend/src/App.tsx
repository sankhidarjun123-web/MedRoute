import { lazy, Suspense } from 'react'
import { useEffect } from 'react'

import { useMeta } from '@/api/hooks'
import { useLiveStream } from '@/api/stream'
import { CommandPalette } from '@/components/CommandPalette'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Header } from '@/components/Header'
import { Sidebar } from '@/components/Sidebar'
import { StartupScreen } from '@/components/StartupScreen'
import { Toasts } from '@/components/ui/Toasts'
import { WelcomeDialog } from '@/components/WelcomeDialog'
import { AuthScreen, readPortalUser, type PortalUser } from '@/components/AuthScreen'
import { AssistantDrawer } from '@/features/assistant/AssistantDrawer'
import { DispatchView } from '@/features/dispatch/DispatchView'
import { useLive } from '@/store/live'
import { api } from '@/api/client'

// The other screens are loaded only when first opened, keeping the first paint fast.
const CrewView = lazy(() => import('@/features/crew/CrewView'))
const DeskView = lazy(() => import('@/features/desk/DeskView'))
const HospitalsView = lazy(() => import('@/features/hospitals/HospitalsView'))
const EvidenceView = lazy(() => import('@/features/evidence/EvidenceView'))
const LogView = lazy(() => import('@/features/log/LogView'))

function ViewFallback() {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="Loading">
      <div className="skeleton h-24 w-full" />
      <div className="skeleton h-4 w-[32rem] max-w-full" />
      <div className="skeleton h-56 w-full" />
    </div>
  )
}

export function App() {
  const user = readPortalUser()
  return user ? <Workspace user={user} /> : <AuthScreen />
}

function Workspace({ user }: { user: PortalUser }) {
  useLiveStream()
  const meta = useMeta()
  const ready = useLive((store) => store.state !== null)
  const view = useLive((store) => store.view)
  const connection = useLive((store) => store.connection)
  const setView = useLive((store) => store.setView)
  const openDesk = useLive((store) => store.openDesk)

  useEffect(() => {
    void api.me().catch(() => {})
  }, [])
  const allowed = user?.role === 'patient' ? ['dispatch', 'hospitals']
    : user?.role === 'hospital' ? ['desk', 'hospitals']
      : user?.role === 'doctor' ? ['desk']
      : user?.role === 'ambulance' ? ['crew'] : ['dispatch', 'crew', 'desk', 'hospitals', 'evidence', 'log']
  const activeView = allowed.includes(view) ? view : allowed[0] as typeof view

  useEffect(() => {
    if (user && !allowed.includes(view)) setView(allowed[0] as typeof view)
  }, [user?.role, view, setView])

  useEffect(() => {
    if ((user?.role === 'hospital' || user?.role === 'doctor') && user.resource_id) openDesk(user.resource_id)
  }, [user?.role, user?.resource_id, openDesk])

  if (!ready || !meta.data) {
    return <StartupScreen failed={meta.failureCount > 1 || connection === 'lost'} />
  }

  return (
    <div className="flex h-full max-md:flex-col">
          <Sidebar role={user.role} username={user.username} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Header meta={meta.data} />
        {connection === 'lost' && (
          <p role="status" className="mx-5 rounded-control bg-warn-fill px-4 py-1.5 text-center text-xs font-semibold text-[#1c0f00]">
            Connection to the server lost. Reconnecting…
          </p>
        )}
        <main className="min-h-0 flex-1">
          {/* The map keeps its place and zoom while other screens are open. */}
          <div className={activeView === 'dispatch' ? 'h-full' : 'hidden'}>
            <ErrorBoundary what="the dispatch screen">
              <DispatchView meta={meta.data} active={activeView === 'dispatch'} />
            </ErrorBoundary>
          </div>
          {/* Keyed by screen, so leaving a screen that failed and coming back tries it afresh. */}
          <ErrorBoundary key={activeView} what="this screen">
            <Suspense fallback={<ViewFallback />}>
              {activeView === 'crew' && <CrewView />}
              {activeView === 'desk' && <DeskView />}
              {activeView === 'hospitals' && <HospitalsView />}
              {activeView === 'evidence' && <EvidenceView />}
              {activeView === 'log' && <LogView />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <AssistantDrawer mode={meta.data.assistant} />
      <CommandPalette />
      <WelcomeDialog />
      <Toasts />
    </div>
  )
}
