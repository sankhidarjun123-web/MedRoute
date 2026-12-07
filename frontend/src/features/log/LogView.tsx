import { useDecisionLog } from '@/api/hooks'
import { errorMessage } from '@/api/client'
import { AcuityTag } from '@/components/ui/AcuityTag'

const KIND_LABELS: Record<string, string> = {
  dispatch: 'Sent',
  reroute: 'Rerouted',
  replan: 'New route',
  override: 'Crew decision',
  arrival: 'Arrived',
  care: 'Treatment began',
}

function localTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** The permanent record of every decision, kept in the database across restarts. */
export default function LogView() {
  const log = useDecisionLog(true)

  return (
    <div className="scroll-quiet h-full overflow-y-auto px-4 pb-5 md:px-5">
      <div className="panel overflow-hidden">
      <header className="max-w-[44rem] px-5 pt-5 pb-5">
        <p className="text-sm text-ink-2">
          Every choice the system made and every time the crew overruled it, newest first. A tool that
          recommends where patients go has to be able to show its working afterwards.
        </p>
      </header>

      {log.isError && (
        <p role="alert" className="mx-5 rounded-control bg-danger-tint px-3 py-2 text-sm font-semibold text-danger">
          {errorMessage(log.error)}
        </p>
      )}
      {log.isPending && <p className="px-5 text-sm text-ink-3">Loading the log…</p>}

      {log.data && log.data.entries.length === 0 && (
        <p className="px-5 text-sm text-ink-2">
          Nothing recorded yet. Decisions appear here as soon as an ambulance is sent.
        </p>
      )}

      {log.data && log.data.entries.length > 0 && (
        <>
          <p className="px-5 pb-2 text-xs text-ink-3">
            Showing {log.data.entries.length} of {log.data.total} entries.
          </p>
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full min-w-[56rem] border-collapse text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-3">
                  <th scope="col" className="py-2 pr-4 pl-5 font-semibold">Recorded</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Simulated time</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Case</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Event</th>
                  <th scope="col" className="py-2 pr-5 font-semibold">What happened</th>
                </tr>
              </thead>
              <tbody>
                {log.data.entries.map((entry) => (
                  <tr key={entry.id} className="border-t border-line-soft align-top">
                    <td className="py-2 pr-4 pl-5 whitespace-nowrap text-ink-2">{localTime(entry.recorded_at)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">{entry.clock}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 font-bold">
                        <AcuityTag acuity={entry.acuity} size="sm" compact />
                        {entry.case_id}
                      </span>
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap font-semibold">{KIND_LABELS[entry.kind] ?? entry.kind}</td>
                    <td className="py-2 pr-5 text-ink-2">{entry.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>
    </div>
  )
}
