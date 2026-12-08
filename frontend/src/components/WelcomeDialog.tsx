import { Activity, Route, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useRef } from 'react'

import { Button } from './ui/Button'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import { useDialog } from '@/lib/useDialog'
import { useLive } from '@/store/live'

const STEPS = [
  {
    icon: Activity,
    title: 'It reads the patient',
    text: 'From the vital signs and the type of emergency it works out how urgent this is, and what the hospital must have: a cath lab for a heart attack, a free ICU bed for someone who cannot breathe.',
  },
  {
    icon: Route,
    title: 'It scores every hospital in minutes',
    text: 'Drive time in current traffic, plus the wait expected when the ambulance arrives, plus the risk of needing a transfer. The hospital with the fewest minutes to the right care wins.',
  },
  {
    icon: ShieldCheck,
    title: 'It keeps watching',
    text: 'If a road jams or the hospital fills up while the ambulance is moving, it checks again and reroutes, and always says why.',
  },
] as const

/**
 * The first thing a new visitor sees: what the product is for, in one sentence and three
 * steps, with one obvious thing to do next.
 */
export function WelcomeDialog({ showDemo = true }: { showDemo?: boolean }) {
  const open = useLive((store) => store.welcomeOpen)
  const setOpen = useLive((store) => store.setWelcomeOpen)
  const setView = useLive((store) => store.setView)
  const demo = useAction()
  const primary = useRef<HTMLButtonElement>(null)
  const dialog = useDialog(open, () => setOpen(false), primary)

  if (!open) return null

  const watchDemo = async (): Promise<void> => {
    setOpen(false)
    setView('dispatch')
    await demo.run(() => api.startDemo())
  }

  return (
    <div
      className="fixed inset-0 z-[2000] grid place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-[3px]"
      style={{ animation: 'fade-in 180ms ease-out' }}
      onClick={(event) => {
        if (event.target === event.currentTarget) setOpen(false)
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="panel relative w-full max-w-[46rem] p-8 max-sm:p-5"
        style={{ animation: 'rise-in 260ms var(--ease-out-quart)' }}
      >
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className="absolute top-4 right-4 grid size-8 place-items-center rounded-control text-ink-3 hover:bg-surface-3 hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>

        <p className="text-sm font-semibold text-brand">MedRoute AI</p>
        <h2 id="welcome-title" className="mt-1 max-w-[30rem] text-3xl leading-[1.1] font-extrabold text-balance">
          The nearest hospital is not always the right one.
        </h2>
        <p className="mt-3 max-w-[36rem] text-base text-ink-2">
          It may have no free ICU bed, no specialist, or a two-hour queue. MedRoute tells an ambulance crew
          which hospital will get this patient to the right care soonest, and why.
        </p>

        <ol className="mt-7 grid grid-cols-3 gap-4 max-md:grid-cols-1">
          {STEPS.map((step, index) => (
            <li key={step.title} className="rounded-control border border-line-soft bg-surface-2 p-4">
              <span className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-full bg-brand-tint text-brand">
                  <step.icon className="size-4" aria-hidden />
                </span>
                <span className="font-mono text-xs text-ink-3">Step {index + 1}</span>
              </span>
              <p className="mt-3 text-sm font-bold">{step.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-2">{step.text}</p>
            </li>
          ))}
        </ol>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          {showDemo && <Button
            ref={primary}
            variant="primary"
            size="lg"
            busy={demo.busy}
            icon={<Sparkles className="size-4.5" aria-hidden />}
            onClick={() => void watchDemo()}
          >
            Watch the one-minute demo
          </Button>}
          <Button size="lg" variant="ghost" onClick={() => setOpen(false)}>
            Explore on my own
          </Button>
          <p className="ml-auto max-w-[15rem] text-xs text-ink-3 max-md:ml-0">
            The same emergency is shown from three sides: Dispatch, Ambulance and Hospital desk. A prototype
            on simulated data, not a medical device; the crew always decides.
          </p>
        </div>
      </div>
    </div>
  )
}
