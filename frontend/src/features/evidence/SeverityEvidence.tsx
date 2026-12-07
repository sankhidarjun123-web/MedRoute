import clsx from 'clsx'

import type { SeverityEvidence as SeverityData, SeverityScores, SeveritySlice } from './types'
import { Segmented } from '@/components/ui/Segmented'
import { acuityStyle } from '@/lib/acuity'
import { useState } from 'react'

interface SeverityEvidenceProps {
  data: SeverityData
}

type SliceName = 'ambulance' | 'overall'

const ROWS: readonly { key: keyof SeverityScores; label: string; hint: string; better: 'higher' | 'lower' }[] = [
  { key: 'accuracy', label: 'Same level as the nurse', hint: 'exact agreement', better: 'higher' },
  { key: 'quadratic_kappa', label: 'Agreement beyond chance', hint: 'weighted kappa, 0 to 1', better: 'higher' },
  { key: 'under_triage_rate', label: 'Called less urgent than the nurse', hint: 'the dangerous mistake', better: 'lower' },
  { key: 'over_triage_rate', label: 'Called more urgent than the nurse', hint: 'the costly mistake', better: 'lower' },
  { key: 'critical_recall', label: 'Critical patients caught', hint: 'levels 1 and 2', better: 'higher' },
  { key: 'critical_precision', label: 'Critical calls that were right', hint: '', better: 'higher' },
]

/** A margin over the trivial guess below which the model cannot be called clearly better. */
const CLEAR_MARGIN = 0.05

function share(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined ? 'n/a' : `${(value * 100).toFixed(digits)}%`
}

function cell(key: keyof SeverityScores, value: number | null | undefined): string {
  if (value === null || value === undefined) return 'n/a'
  return key === 'quadratic_kappa' ? value.toFixed(2) : share(value)
}

/** How often "always answer level 3" would agree with the nurse: the bar any model must clear. */
function alwaysUrgent(slice: SeveritySlice): number {
  const perLevel = slice.confusion_model.map((row) => row.reduce((sum, count) => sum + count, 0))
  const total = perLevel.reduce((sum, count) => sum + count, 0)
  return total === 0 ? 0 : perLevel[2] / total
}

function Confusion({ title, matrix }: { title: string; matrix: number[][] }) {
  const rowTotals = matrix.map((row) => row.reduce((sum, count) => sum + count, 0))
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-sm font-bold">{title}</figcaption>
      <table className="border-separate border-spacing-0.5 text-center text-xs">
        <thead>
          <tr>
            <td />
            {[1, 2, 3, 4, 5].map((level) => (
              <th key={level} scope="col" className="w-11 pb-0.5 font-semibold text-ink-3">
                said {level}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, truth) => (
            <tr key={truth}>
              <th scope="row" className="pr-1.5 text-right font-semibold whitespace-nowrap">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-[2px]" style={{ background: acuityStyle(truth + 1).color }} aria-hidden />
                  nurse {truth + 1}
                </span>
              </th>
              {row.map((count, said) => {
                const fraction = rowTotals[truth] === 0 ? 0 : count / rowTotals[truth]
                return (
                  <td
                    key={said}
                    title={`${count} patients the nurse rated ${truth + 1} were rated ${said + 1}`}
                    className={clsx('h-9 rounded-[3px]', truth === said && 'font-bold', fraction > 0.55 ? 'text-white' : 'text-ink')}
                    style={{ background: `color-mix(in srgb, var(--brand-strong) ${Math.round(Math.min(1, fraction * 1.05) * 100)}%, transparent)` }}
                  >
                    {Math.round(fraction * 100)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** The trained urgency model against the rule-based score, on real triage records. */
export function SeverityEvidence({ data }: SeverityEvidenceProps) {
  const [sliceName, setSliceName] = useState<SliceName>('ambulance')
  const slice = data.metrics[sliceName]
  const baseline = alwaysUrgent(slice)
  const years = data.trained_on.years
  const margin = slice.model.accuracy - baseline
  const verdict =
    margin > CLEAR_MARGIN ? 'clearly better' : margin > 0 ? 'only slightly better' : 'no better'

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          label="Which patients to score on"
          value={sliceName}
          onChange={setSliceName}
          options={[
            { value: 'ambulance', label: 'Ambulance arrivals' },
            { value: 'overall', label: 'All emergency visits' },
          ]}
        />
        <p className="text-xs text-ink-3">
          {slice.rows.toLocaleString()} held-out visits. Trained on {data.trained_on.rows.toLocaleString()} from{' '}
          {data.trained_on.dataset}, {years[0]} to {years[years.length - 1]}.
        </p>
      </div>

      <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-x-10 gap-y-8 max-xl:grid-cols-1">
        <div className="min-w-0">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-3">
                <th scope="col" className="py-2 pr-4 font-semibold">Measure</th>
                <th scope="col" className="py-2 pr-4 text-right font-semibold">Trained model</th>
                <th scope="col" className="py-2 text-right font-semibold">Early-warning rules</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => {
                const model = slice.model[row.key]
                const rules = slice.rules[row.key]
                const modelWins =
                  typeof model === 'number' && typeof rules === 'number' && (row.better === 'higher' ? model > rules : model < rules)
                return (
                  <tr key={row.key} className="border-t border-line-soft">
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      {row.label}
                      {row.hint && <span className="block text-xs text-ink-3">{row.hint}</span>}
                    </th>
                    <td className={clsx('py-2 pr-4 text-right', modelWins && 'font-bold')}>{cell(row.key, model)}</td>
                    <td className={clsx('py-2 text-right', !modelWins && typeof rules === 'number' && 'font-bold')}>
                      {cell(row.key, rules)}
                    </td>
                  </tr>
                )
              })}
              <tr className="border-t border-line-soft">
                <th scope="row" className="py-2 pr-4 text-left font-normal">
                  Telling critical from not
                  <span className="block text-xs text-ink-3">area under the curve, 0.5 is a coin toss</span>
                </th>
                <td className="py-2 pr-4 text-right font-bold">{slice.model.critical_roc_auc?.toFixed(2) ?? 'n/a'}</td>
                <td className="py-2 text-right text-ink-3">gives no probability</td>
              </tr>
            </tbody>
          </table>

          <p className="mt-4 text-sm leading-relaxed text-ink-2">
            Read this with care. Answering "level 3" for everyone would match the nurse {share(baseline, 1)} of
            the time here, and the model manages {share(slice.model.accuracy, 1)}:{' '}
            {verdict}. {margin > CLEAR_MARGIN ? 'It also' : 'Its value is elsewhere: it'} calls a patient
            less urgent than the nurse did {share(slice.model.under_triage_rate)} of the time, against{' '}
            {share(slice.rules.under_triage_rate)} for the rules, and it can rank who is likely to be critical.
            Triage labels are themselves noisy, and these are hospital-door readings from another country, not
            ambulance readings. In the live system the early-warning rules sit on top of the model as a safety
            net: they can raise a patient's urgency, never lower it.
          </p>
        </div>

        <div className="flex flex-wrap gap-8">
          <Confusion title="Trained model" matrix={slice.confusion_model} />
          <Confusion title="Early-warning rules" matrix={slice.confusion_rules} />
          <p className="w-full text-xs text-ink-3">
            Each row is the level the nurse gave; each cell is the percentage of those patients the system
            put at each level. A perfect system would be dark only on the diagonal.
          </p>
        </div>
      </div>
    </div>
  )
}
