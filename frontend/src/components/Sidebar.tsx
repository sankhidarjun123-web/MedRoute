import clsx from 'clsx'
import { CircleHelp, Moon, Sun } from 'lucide-react'

import { Brand } from './Brand'
import { SCREENS, type Screen } from './screens'
import { StartOver } from './StartOver'
import { useCases, useLive } from '@/store/live'

const GROUPS: readonly Screen['group'][] = ['Live', 'Proof']

const TOOL =
  'flex h-10 w-full items-center gap-3 rounded-control px-3 text-sm font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink max-2xl:justify-center max-2xl:px-0'

function NavItem({ screen, badge }: { screen: Screen; badge: number }) {
  const active = useLive((store) => store.view === screen.id)
  const setView = useLive((store) => store.setView)
  const Icon = screen.icon
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      aria-label={screen.label}
      aria-describedby={badge > 0 ? `nav-count-${screen.id}` : undefined}
      title={screen.subtitle}
      onClick={() => setView(screen.id)}
      className={clsx(
        'group relative flex items-center rounded-control font-semibold transition-colors',
        // Wide: icon beside the name. Narrow rail and phone bar: icon above a short name.
        '2xl:h-11 2xl:w-full 2xl:gap-3 2xl:px-3 2xl:text-sm',
        'max-2xl:min-h-[3.4rem] max-2xl:w-full max-2xl:flex-col max-2xl:justify-center max-2xl:gap-1 max-2xl:px-1 max-2xl:text-[0.66rem]',
        active ? 'bg-brand-tint text-brand-strong' : 'text-ink-2 hover:bg-surface-3 hover:text-ink',
      )}
    >
      {active && (
        <span aria-hidden className="absolute top-2.5 bottom-2.5 left-0 w-1 rounded-r-full bg-brand max-md:hidden" />
      )}
      <span className="relative">
        <Icon className="size-5" aria-hidden />
        {badge > 0 && (
          <span
            aria-hidden
            className="absolute -top-1.5 -right-2 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[0.6rem] leading-none font-bold text-white"
          >
            {badge}
          </span>
        )}
      </span>
      {badge > 0 && (
        <span id={`nav-count-${screen.id}`} className="sr-only">
          {badge === 1 ? '1 ambulance on the road' : `${badge} ambulances on the road`}
        </span>
      )}
      <span aria-hidden className="2xl:hidden">
        {screen.short}
      </span>
      <span aria-hidden className="max-2xl:hidden">
        {screen.label}
      </span>
    </button>
  )
}

/**
 * The way around the app. A full menu on a wide screen, a narrow rail on a laptop and
 * a tab bar along the bottom of a phone: one screen list for every layout.
 */
export function Sidebar({ role = 'dispatcher', username = 'Operations' }: { role?: string; username?: string } = {}) {
  const theme = useLive((store) => store.theme)
  const toggleTheme = useLive((store) => store.toggleTheme)
  const setWelcomeOpen = useLive((store) => store.setWelcomeOpen)
  const onTheRoad = useCases().filter((item) => item.status === 'en_route' || item.status === 'responding').length
  const allowed = role === 'patient' ? ['dispatch', 'hospitals']
    : role === 'hospital' ? ['desk', 'resources', 'hospitals']
      : role === 'doctor' ? ['desk', 'resources']
      : role === 'ambulance' ? ['crew'] : SCREENS.map((screen) => screen.id)

  return (
    <aside
      className={clsx(
        'z-[650] flex shrink-0 border-line-soft bg-surface',
        'md:w-[5.25rem] md:flex-col md:border-r md:px-2.5 md:py-4 2xl:w-[15.5rem] 2xl:px-3.5',
        'max-md:order-last max-md:border-t max-md:px-1 max-md:py-1',
      )}
    >
      <div className="flex h-10 items-center max-2xl:justify-center max-md:hidden 2xl:px-1.5">
        <span className="2xl:hidden">
          <Brand markOnly />
        </span>
        <span className="max-2xl:hidden">
          <Brand />
        </span>
      </div>

      <nav aria-label="Screens" className="flex min-w-0 flex-1 md:mt-6 md:flex-col md:gap-5 max-md:justify-between">
        {GROUPS.map((group) => (
          <div key={group} className="flex md:flex-col md:gap-1 max-md:flex-1 max-md:justify-around">
            <p className="px-3 pb-1 text-2xs font-semibold text-ink-3 max-2xl:hidden">{group}</p>
            {SCREENS.filter((screen) => screen.group === group && allowed.includes(screen.id)).map((screen) => (
              <NavItem
                key={screen.id}
                screen={screen}
                badge={screen.id === 'dispatch' || screen.id === 'crew' ? onTheRoad : 0}
              />
            ))}
          </div>
        ))}
      </nav>

      <button
        type="button"
        onClick={() => { localStorage.removeItem('medroute.token'); localStorage.removeItem('medroute.user'); window.location.reload() }}
        aria-label="Sign out"
        title="Sign out"
        className="grid size-12 shrink-0 place-items-center rounded-control text-xs font-semibold text-ink-2 hover:bg-surface-3 md:hidden"
      >
        ↪
      </button>

      <div className="space-y-1 border-t border-line-soft pt-3 max-md:hidden">
        <p className="truncate px-3 py-1 text-xs text-ink-3 max-2xl:hidden">{username} · {role}</p>
        <button type="button" onClick={() => { localStorage.removeItem('medroute.token'); localStorage.removeItem('medroute.user'); window.location.reload() }} aria-label="Sign out" className={TOOL}>
          <span aria-hidden>↪</span><span className="max-2xl:hidden">Sign out</span>
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
          className={TOOL}
        >
          {theme === 'dark' ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
          <span className="max-2xl:hidden">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
        </button>
        <button
          type="button"
          onClick={() => setWelcomeOpen(true)}
          aria-label="How it works"
          title="How it works"
          className={TOOL}
        >
          <CircleHelp className="size-5" aria-hidden />
          <span className="max-2xl:hidden">How it works</span>
        </button>
        <StartOver rail />
      </div>
    </aside>
  )
}
