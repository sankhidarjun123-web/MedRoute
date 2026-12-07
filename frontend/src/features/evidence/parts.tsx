/** Small shared pieces of the evidence report. */
import type { ReactNode } from 'react'


interface ReportSectionProps {
  title: string
  lead?: ReactNode
  children: ReactNode
}

/** One question the report answers, with its heading and a sentence of context. */
export function ReportSection({ title, lead, children }: ReportSectionProps) {
  return (
    <section className="border-t border-line px-5 py-8">
      <div className="max-w-[46rem]">
        <h2 className="text-xl font-extrabold">{title}</h2>
        {lead && <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{lead}</p>}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  )
}

interface FigureProps {
  label: string
  value: string
  note?: string
}

/** A single number worth remembering, with what it measures. */
export function Figure({ label, value, note }: FigureProps) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-ink-3">{label}</p>
      <p className="text-2xl leading-tight font-extrabold">{value}</p>
      {note && <p className="text-xs text-ink-2">{note}</p>}
    </div>
  )
}

export function NotGenerated({ command }: { command: string }) {
  return (
    <div className="max-w-[40rem] rounded-control border border-dashed border-line bg-surface-2 p-4">
      <p className="text-sm font-semibold">These results have not been generated yet.</p>
      <p className="mt-1 text-sm text-ink-2">Run this from the backend folder, then reload:</p>
      <pre className="mt-2 overflow-x-auto rounded-control border border-line-soft bg-surface-2 px-3 py-2 text-xs text-ink">
        <code>{command}</code>
      </pre>
    </div>
  )
}
