import { useLive } from '@/store/live'

/** How long a caption stays up, in simulated minutes, if no newer one replaces it. */
const VISIBLE_FOR_MINUTES = 5

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The guided demo's running commentary, shown like a subtitle at the top of the map so
 * it can be read from the back of a room.
 */
export function DemoCaption() {
  const caption = useLive((store) => store.state?.events.find((event) => event.kind === 'demo') ?? null)
  // A yes or no, not the time itself, so this does not redraw on every tick of the clock.
  const current = useLive((store) => (store.clock?.minute ?? 0) - (caption?.minute ?? 0) <= VISIBLE_FOR_MINUTES)
  if (!caption || !current) return null

  // Titles read "Guided demo, step 2 of 3: traffic jam ahead".
  const [step, ...rest] = caption.title.split(': ')
  const headline = rest.join(': ')
  return (
    <div
      key={caption.id}
      role="status"
      className="pointer-events-none absolute top-3 left-1/2 z-[500] w-[min(34rem,calc(100%-7rem))] -translate-x-1/2 rounded-[1rem] bg-inverse px-4 py-2.5 text-on-inverse shadow-[inset_4px_0_0_var(--route),0_12px_30px_rgb(18_26_47/0.3)]"
      style={{ animation: 'fade-in 260ms ease-out' }}
    >
      <p className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="font-mono text-2xs opacity-60">{step}</span>
        {headline && <span className="display text-lg leading-snug font-bold">{capitalise(headline)}</span>}
      </p>
      {caption.detail && <p className="text-sm leading-snug opacity-80">{caption.detail}</p>}
    </div>
  )
}
