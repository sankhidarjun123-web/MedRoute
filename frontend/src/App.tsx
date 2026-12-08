import { lazy, Suspense, useEffect, useRef } from 'react'
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom'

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
import { LandingPage } from '@/components/LandingPage'
import { AssistantDrawer } from '@/features/assistant/AssistantDrawer'
import { DispatchView } from '@/features/dispatch/DispatchView'
import { useLive } from '@/store/live'
import type { View } from '@/store/live'
import { api } from '@/api/client'

// The other screens are loaded only when first opened, keeping the first paint fast.
const CrewView = lazy(() => import('@/features/crew/CrewView'))
const DeskView = lazy(() => import('@/features/desk/DeskView'))
const HospitalsView = lazy(() => import('@/features/hospitals/HospitalsView'))
const EvidenceView = lazy(() => import('@/features/evidence/EvidenceView'))
const LogView = lazy(() => import('@/features/log/LogView'))
const HospitalResourcesView = lazy(() => import('@/features/desk/HospitalResourcesView'))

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
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  )
}

function AppContent() {
  const user = readPortalUser()
  const location = useLocation()
  if (user) return <Workspace user={user} />
  if (location.pathname === '/login' || location.pathname === '/signup') {
    return <AuthScreen initialMode={location.pathname === '/signup' ? 'register' : 'login'} />
  }
  return <Routes>
    <Route path="/" element={<LandingPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
}

const VIEW_PATHS: Record<View, string> = {
  dispatch: '/dispatch',
  crew: '/crew',
  desk: '/desk',
  resources: '/hospital-management',
  hospitals: '/hospitals',
  evidence: '/evidence',
  log: '/log',
}

const PATH_VIEWS = Object.fromEntries(
  Object.entries(VIEW_PATHS).map(([view, path]) => [path, view]),
) as Record<string, View>

function homeForRole(role: PortalUser['role']): View {
  if (role === 'hospital' || role === 'doctor') return 'desk'
  if (role === 'ambulance') return 'crew'
  return 'dispatch'
}

function Workspace({ user }: { user: PortalUser }) {
  useLiveStream()
  const location = useLocation()
  const navigate = useNavigate()
  const syncingRoute = useRef(false)
  const meta = useMeta()
  const ready = useLive((store) => store.state !== null)
  const connection = useLive((store) => store.connection)
  const setView = useLive((store) => store.setView)
  const openDesk = useLive((store) => store.openDesk)

  useEffect(() => {
    void api.me().catch(() => {})
  }, [])
  const allowed: View[] = user.role === 'patient' ? ['dispatch', 'hospitals']
    : user.role === 'hospital' ? ['desk', 'resources', 'hospitals']
      : user.role === 'doctor' ? ['desk', 'resources']
        : user.role === 'ambulance' ? ['crew'] : ['dispatch', 'crew', 'desk', 'hospitals', 'evidence', 'log']
  const defaultView = homeForRole(user.role)
  const routeView = PATH_VIEWS[location.pathname]

  useEffect(() => {
    if (!routeView || !allowed.includes(routeView)) {
      navigate(VIEW_PATHS[defaultView], { replace: true })
      return
    }
    if (useLive.getState().view !== routeView) {
      syncingRoute.current = true
      setView(routeView)
    }
  }, [location.pathname, routeView, allowed, defaultView, navigate, setView])

  useEffect(() => useLive.subscribe((state, previous) => {
    if (state.view === previous.view) return
    if (syncingRoute.current) {
      syncingRoute.current = false
      return
    }
    const path = VIEW_PATHS[state.view]
    if (window.location.pathname !== path) navigate(path)
  }), [navigate])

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
        <Header meta={meta.data} showSimulationTools={user.role !== 'hospital'} />
        {connection === 'lost' && (
          <p role="status" className="mx-5 rounded-control bg-warn-fill px-4 py-1.5 text-center text-xs font-semibold text-[#1c0f00]">
            Connection to the server lost. Reconnecting…
          </p>
        )}
        <main className="min-h-0 flex-1">
          <Routes>
            <Route path={VIEW_PATHS.dispatch} element={
              <ErrorBoundary key="dispatch" what="the dispatch screen">
                <DispatchView meta={meta.data} active />
              </ErrorBoundary>
            } />
            <Route path={VIEW_PATHS.crew} element={<ErrorBoundary key="crew" what="the ambulance screen"><Suspense fallback={<ViewFallback />}><CrewView /></Suspense></ErrorBoundary>} />
            <Route path={VIEW_PATHS.desk} element={<ErrorBoundary key="desk" what="the hospital desk"><Suspense fallback={<ViewFallback />}><DeskView /></Suspense></ErrorBoundary>} />
            <Route path={VIEW_PATHS.resources} element={<ErrorBoundary key="resources" what="hospital resource management"><Suspense fallback={<ViewFallback />}><HospitalResourcesView /></Suspense></ErrorBoundary>} />
            <Route path={VIEW_PATHS.hospitals} element={<ErrorBoundary key="hospitals" what="the hospitals screen"><Suspense fallback={<ViewFallback />}><HospitalsView /></Suspense></ErrorBoundary>} />
            <Route path={VIEW_PATHS.evidence} element={<ErrorBoundary key="evidence" what="the results screen"><Suspense fallback={<ViewFallback />}><EvidenceView /></Suspense></ErrorBoundary>} />
            <Route path={VIEW_PATHS.log} element={<ErrorBoundary key="log" what="the history screen"><Suspense fallback={<ViewFallback />}><LogView /></Suspense></ErrorBoundary>} />
            <Route path="*" element={<Navigate to={VIEW_PATHS[defaultView]} replace />} />
          </Routes>
        </main>
      </div>
      <AssistantDrawer mode={meta.data.assistant} />
      {user.role !== 'hospital' && <CommandPalette />}
      <WelcomeDialog showDemo={user.role !== 'hospital'} />
      <Toasts />
    </div>
  )
}
