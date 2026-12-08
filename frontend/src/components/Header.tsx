import { MessageSquare, Search, Sparkles } from 'lucide-react'

import { AlertsMenu } from './AlertsMenu'
import { BrandMark } from './Brand'
import { screenFor } from './screens'
import { SimClock } from './SimClock'
import { Button } from './ui/Button'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { MetaOut } from '@/api/types'
import { ImpactStrip } from '@/features/dispatch/ImpactStrip'
import { useLive } from '@/store/live'

interface HeaderProps {
  meta: MetaOut
  showSimulationTools?: boolean
}

/** The top of every screen: what this screen is, and the tools that are always to hand. */
export function Header({ meta, showSimulationTools = true }: HeaderProps) {
  const view = useLive((store) => store.view)
  const setView = useLive((store) => store.setView)
  const demoActive = useLive((store) => store.state?.demo_active ?? false)
  const assistantOpen = useLive((store) => store.assistantOpen)
  const setAssistantOpen = useLive((store) => store.setAssistantOpen)
  const setPaletteOpen = useLive((store) => store.setPaletteOpen)
  const demo = useAction()
  const screen = screenFor(view)

  const startDemo = async (): Promise<void> => {
    setView('dispatch')
    await demo.run(() => api.startDemo())
  }

  return (
    <header className="relative z-[600] flex shrink-0 items-center gap-x-4 gap-y-2 px-4 pt-3.5 pb-2.5 md:px-5 max-lg:flex-wrap">
      <span className="md:hidden">
        <BrandMark />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl leading-tight font-extrabold">{screen.label}</h1>
        <p className="truncate text-sm text-ink-2 max-sm:hidden">{screen.subtitle}</p>
      </div>

      <div className="flex items-center gap-2">
        <span className="max-xl:hidden">
          <ImpactStrip />
        </span>
        {showSimulationTools && <>
        <SimClock meta={meta} />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search"
          title="Search (Ctrl+K)"
          className="flex h-10 items-center gap-2 rounded-full border border-line-soft bg-surface px-3 text-sm text-ink-3 transition-colors hover:bg-surface-3 hover:text-ink 2xl:w-52"
        >
          <Search className="size-[1.15rem] shrink-0" aria-hidden />
          <span className="flex-1 text-left max-2xl:hidden">Search…</span>
          <kbd className="rounded-md border border-line px-1.5 font-mono text-2xs max-2xl:hidden">Ctrl K</kbd>
        </button>
        </>}
        <AlertsMenu />
        <button
          type="button"
          aria-expanded={assistantOpen}
          aria-label="Ask"
          title="Ask a question about a decision"
          onClick={() => setAssistantOpen(!assistantOpen)}
          className={`grid size-10 place-items-center rounded-full border border-line-soft bg-surface text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink ${showSimulationTools ? 'max-sm:hidden' : ''} aria-expanded:border-sign aria-expanded:bg-sign-tint aria-expanded:text-sign`}
        >
          <MessageSquare className="size-[1.15rem]" aria-hidden />
        </button>
        {showSimulationTools && <Button
          variant="primary"
          className="h-10 rounded-full px-4"
          icon={<Sparkles className="size-4" aria-hidden />}
          busy={demo.busy}
          onClick={() => void startDemo()}
        >
          <span className="max-sm:sr-only">{demoActive ? 'Restart guided demo' : 'Run guided demo'}</span>
        </Button>}
      </div>
    </header>
  )
}
