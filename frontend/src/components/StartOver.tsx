import { RotateCcw } from 'lucide-react'
import { useState } from 'react'

import { Button } from './ui/Button'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import { useLive } from '@/store/live'

interface StartOverProps {
  /** A row in the side menu: an icon, with its name beside it when there is room. */
  rail?: boolean
}

/** Puts the simulated city back to how it was at the start, after asking first. */
export function StartOver({ rail = false }: StartOverProps) {
  const [asking, setAsking] = useState(false)
  const notify = useLive((store) => store.notify)
  const reset = useAction()

  const confirm = async (): Promise<void> => {
    const done = await reset.run(() => api.reset())
    setAsking(false)
    if (done) notify({ tone: 'good', title: 'Started over', detail: 'Every ambulance and incident has been cleared.' })
  }

  return (
    <>
      {rail ? (
        <button
          type="button"
          onClick={() => setAsking(true)}
          aria-label="Start over"
          title="Start over"
          className="flex h-10 w-full items-center gap-3 rounded-control px-3 text-sm font-semibold text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink max-2xl:justify-center max-2xl:px-0"
        >
          <RotateCcw className="size-5" aria-hidden />
          <span className="max-2xl:hidden">Start over</span>
        </button>
      ) : (
        <Button icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => setAsking(true)}>
          Start over
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        title="Start the simulation again?"
        confirmLabel="Start over"
        busy={reset.busy}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      >
        Every ambulance on the map, and any traffic jam, rush or closure you added, will be cleared. The
        History screen keeps its record.
      </ConfirmDialog>
    </>
  )
}
