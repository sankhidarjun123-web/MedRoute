import clsx from 'clsx'
import {
  Ambulance,
  CircleHelp,
  Hospital,
  MessageSquare,
  Moon,
  Pause,
  Play,
  Search,
  Sparkles,
  Sun,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { SCREENS } from './screens'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import { useDialog } from '@/lib/useDialog'
import { useCases, useHospitals, useLive } from '@/store/live'

interface Command {
  id: string
  label: string
  hint: string
  group: 'Go to' | 'Do' | 'Hospitals' | 'Ambulances'
  icon: LucideIcon
  run: () => void
}

const MAX_SHOWN = 9

/** Every place you can go and thing you can do, as one searchable list. */
function useCommands(run: (work: () => Promise<unknown>) => Promise<boolean>): Command[] {
  const hospitals = useHospitals()
  const cases = useCases()
  const running = useLive((store) => store.clock?.running ?? false)
  const theme = useLive((store) => store.theme)

  return useMemo(() => {
    const store = useLive.getState
    const screens: Command[] = SCREENS.map((screen) => ({
      id: `go-${screen.id}`,
      label: screen.label,
      hint: screen.subtitle,
      group: 'Go to',
      icon: screen.icon,
      run: () => store().setView(screen.id),
    }))
    const actions: Command[] = [
      {
        id: 'demo',
        label: 'Run the guided demo',
        hint: 'One emergency, start to finish, in about a minute',
        group: 'Do',
        icon: Sparkles,
        run: () => {
          store().setView('dispatch')
          void run(() => api.startDemo())
        },
      },
      {
        id: 'clock',
        label: running ? 'Pause the simulation' : 'Resume the simulation',
        hint: 'Stop or start the clock',
        group: 'Do',
        icon: running ? Pause : Play,
        run: () => void run(() => api.setClock({ running: !running })),
      },
      {
        id: 'theme',
        label: theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme',
        hint: 'Change how the app looks',
        group: 'Do',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => store().toggleTheme(),
      },
      {
        id: 'ask',
        label: 'Ask a question',
        hint: 'Ask the assistant about a decision',
        group: 'Do',
        icon: MessageSquare,
        run: () => store().setAssistantOpen(true),
      },
      {
        id: 'help',
        label: 'How it works',
        hint: 'The idea in three sentences',
        group: 'Do',
        icon: CircleHelp,
        run: () => store().setWelcomeOpen(true),
      },
    ]
    const ambulances: Command[] = cases.map((item) => ({
      id: `case-${item.id}`,
      label: `${item.id}, ${item.category_label.toLowerCase()}`,
      hint: `Heading to ${item.destination_name}`,
      group: 'Ambulances',
      icon: Ambulance,
      run: () => store().openCase(item.id),
    }))
    const desks: Command[] = hospitals.map((hospital) => ({
      id: `desk-${hospital.id}`,
      label: hospital.name,
      hint: hospital.accepting ? 'Open its desk' : 'Not accepting ambulances. Open its desk',
      group: 'Hospitals',
      icon: Hospital,
      run: () => store().openDesk(hospital.id),
    }))
    return [...screens, ...actions, ...ambulances, ...desks]
  }, [cases, hospitals, run, running, theme])
}

function matches(command: Command, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const text = `${command.label} ${command.hint} ${command.group}`.toLowerCase()
  return words.every((word) => text.includes(word))
}

/** Search: type a few letters to jump to a screen, a hospital, an ambulance or an action. */
export function CommandPalette() {
  const open = useLive((store) => store.paletteOpen)

  // Ctrl+K (or Cmd+K) opens search from anywhere.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        const store = useLive.getState()
        store.setPaletteOpen(!store.paletteOpen)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Mounted afresh each time, so the search box always starts empty.
  return open ? <PaletteDialog /> : null
}

function PaletteDialog() {
  const setOpen = useLive((store) => store.setPaletteOpen)
  const action = useAction()
  const commands = useCommands(action.run)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const container = useDialog(true, () => setOpen(false), input)

  const found = commands.filter((command) => matches(command, query)).slice(0, MAX_SHOWN)
  const current = Math.min(active, Math.max(0, found.length - 1))

  const choose = (command: Command | undefined): void => {
    if (!command) return
    setOpen(false)
    command.run()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + found.length) % Math.max(1, found.length))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(found[current])
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1500] grid place-items-start justify-center bg-ink/35 px-4 pt-[12vh] backdrop-blur-[2px]"
      style={{ animation: 'fade-in 120ms ease-out' }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false)
      }}
    >
      <div
        ref={container}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="panel w-full max-w-[36rem] overflow-hidden shadow-lift"
        style={{ animation: 'pop-in 160ms var(--ease-out-quart)' }}
      >
        <label className="flex items-center gap-3 border-b border-line-soft px-4">
          <Search className="size-5 shrink-0 text-ink-3" aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="palette-results"
            aria-activedescendant={found[current] ? `palette-${found[current].id}` : undefined}
            aria-label="Search screens, hospitals, ambulances and actions"
            placeholder="Search screens, hospitals, ambulances…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-3"
          />
          <kbd className="rounded-md border border-line px-1.5 py-0.5 font-mono text-2xs text-ink-3">Esc</kbd>
        </label>

        {found.length === 0 && (
          <p role="status" className="px-5 py-6 text-center text-sm text-ink-2">
            Nothing matches “{query}”. Try a hospital name or a screen such as “Results”.
          </p>
        )}
        <ul
          id="palette-results"
          role="listbox"
          aria-label="Results"
          className={clsx('scroll-quiet max-h-[52vh] overflow-y-auto', found.length > 0 && 'p-2')}
        >
          {found.map((command, index) => (
            <li
              key={command.id}
              id={`palette-${command.id}`}
              role="option"
              aria-selected={index === current}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(command)}
              className={clsx(
                'flex cursor-pointer items-center gap-3 rounded-control px-3 py-2',
                index === current && 'bg-brand-tint',
              )}
            >
              <command.icon
                className={clsx('size-[1.15rem] shrink-0', index === current ? 'text-brand-strong' : 'text-ink-3')}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{command.label}</span>
                <span className="block truncate text-xs text-ink-3">{command.hint}</span>
              </span>
              <span className="shrink-0 text-2xs font-medium text-ink-3">
                <span className="sr-only">, in </span>
                {command.group}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
