import { Brand } from './Brand'

interface StartupScreenProps {
  failed: boolean
}

/** Shown until the first data arrives, and when the backend cannot be reached. */
export function StartupScreen({ failed }: StartupScreenProps) {
  const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  return (
    <div className="grid h-full place-items-center bg-bg p-6">
      <div className="w-full max-w-md">
        <Brand size="lg" />
        {failed ? (
          <div role="alert" className="panel mt-7 p-5">
            <h1 className="text-lg font-bold">
              {isLocal ? 'Waiting for the MedRoute server' : 'MedRoute server is unavailable'}
            </h1>
            {isLocal ? (
              <>
                <p className="mt-2 text-sm text-ink-2">
                  The dashboard is open but the server behind it is not answering yet. Start it by
                  double-clicking <strong className="text-ink">Start MedRoute</strong> in the project folder. This
                  page connects by itself as soon as it is up.
                </p>
                <p className="mt-3 text-xs text-ink-3">For developers: node scripts/dev.mjs</p>
              </>
            ) : (
              <>
                <p className="mt-2 text-sm text-ink-2">
                  The deployed dashboard cannot reach its backend. Please try again later or contact
                  the site administrator.
                </p>
                <p className="mt-3 text-xs text-ink-3">
                  <a className="underline" href="https://medroute-u392.onrender.com/api/health">
                    Check backend status
                  </a>
                </p>
              </>
            )}
          </div>
        ) : (
          <div role="status" className="mt-7">
            <p className="display text-xl font-bold">Starting the simulation…</p>
            <p className="mt-1 text-sm text-ink-2">Loading the city, its hospitals and the evening traffic.</p>
            <div className="mt-6 space-y-2.5">
              <div className="skeleton h-3 w-full" />
              <div className="skeleton h-3 w-4/5" />
              <div className="skeleton h-3 w-3/5" />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
