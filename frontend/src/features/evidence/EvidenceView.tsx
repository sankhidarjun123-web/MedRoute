import { useState } from 'react'

import { ForecastEvidence } from './ForecastEvidence'
import { Headline } from './Headline'
import { MetricsTable } from './MetricsTable'
import { NotGenerated, ReportSection } from './parts'
import { meanOf, withInterval } from './policy'
import { PolicyBars } from './PolicyBars'
import { SeverityEvidence } from './SeverityEvidence'
import { SweepChart } from './SweepChart'
import { SweepTable } from './SweepTable'
import type { Experiments } from './types'
import { errorMessage } from '@/api/client'
import { useEvidence } from '@/api/hooks'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Segmented'

const HEADLINE = 'medroute_xgb'
const TIME = 'mean_time_to_care'

function Comparison({ data }: { data: Experiments }) {
  const scenarios = data.meta.scenarios.filter((scenario) => data.main[scenario.name])
  const [scenario, setScenario] = useState(scenarios[0]?.name ?? 'normal')
  const results = data.main[scenario] ?? {}
  const policies = data.meta.policies.map((policy) => policy.name)

  const ours = meanOf(results[HEADLINE]?.[TIME])
  const nearest = meanOf(results.nearest?.[TIME])
  const capable = meanOf(results.nearest_capable?.[TIME])
  const oracle = meanOf(results.oracle?.[TIME])
  const difference = data.versus_nearest[scenario]?.[HEADLINE]?.[TIME]
  const change = ours !== null && nearest !== null && nearest > 0 ? Math.round((1 - ours / nearest) * 100) : null
  // Only meaningful when our result lies between the simple policy and the ideal.
  const gapClosed =
    ours !== null && capable !== null && oracle !== null && capable > oracle && ours <= capable && ours >= oracle
      ? Math.round(((capable - ours) / (capable - oracle)) * 100)
      : null

  return (
    <>
      <div className="mb-5">
        <Segmented
          label="Scenario"
          value={scenario}
          onChange={setScenario}
          options={scenarios.map((item) => ({ value: item.name, label: item.label }))}
        />
      </div>

      <p className="mb-2 text-sm font-bold">Minutes from the call until the right care begins</p>
      <PolicyBars results={results} policies={policies} metric={TIME} unit="min" highlight={HEADLINE} />

      {ours !== null && nearest !== null && change !== null && (
        <p className="mt-5 max-w-[46rem] text-sm leading-relaxed text-ink-2">
          <strong className="text-ink">
            {ours.toFixed(1)} minutes against {nearest.toFixed(1)} for the nearest hospital: {Math.abs(change)}%{' '}
            {change >= 0 ? 'sooner' : 'later'}.
          </strong>{' '}
          {meanOf(difference) !== null && (
            <>
              Compared call by call on identical emergencies, the difference is {withInterval(difference)} minutes.{' '}
            </>
          )}
          {gapClosed !== null && (
            <>
              Against simply going to the nearest hospital that can treat the patient, it closes {gapClosed}% of
              the gap to the oracle, which knows the future and so cannot exist.{' '}
            </>
          )}
          {change >= 0 && <>The cost is a longer drive: see "ambulance tied up" below.</>}
        </p>
      )}

      <div className="mt-6">
        <MetricsTable results={results} policies={policies} highlight={HEADLINE} />
      </div>
    </>
  )
}

/** What each sensitivity chart is meant to show, in a sentence. */
const SWEEP_NOTES: Record<string, string> = {
  info_delay:
    'With fresh reports all three versions do equally well. As the reports get older, trusting the last one costs more and more; the trained forecast holds up best.',
  transfer_delay:
    'The shorter a transfer is assumed to be, the better the nearest-hospital policy looks. Even at 15 minutes it stays well behind.',
  demand: 'Every policy slows down as the city gets busier, but the gap between them widens.',
}

function Sensitivity({ data }: { data: Experiments }) {
  const labels = Object.fromEntries(data.meta.scenarios.map((scenario) => [scenario.name, scenario.label]))
  const charts = Object.entries(data.sweeps).flatMap(([name, sweep]) =>
    sweep.scenarios.map((scenario) => ({ key: `${name}-${scenario}`, name, sweep, scenario })),
  )
  if (charts.length === 0) {
    return <p className="text-sm text-ink-2">The sensitivity runs were skipped (the quick mode leaves them out).</p>
  }
  return (
    <div className="grid grid-cols-2 gap-x-10 gap-y-10 max-xl:grid-cols-1">
      {charts.map(({ key, name, sweep, scenario }) =>
        name === 'reroute_rule' ? (
          <div key={key}>
            <SweepTable sweep={sweep} scenario={scenario} scenarioLabel={labels[scenario] ?? scenario} policy={HEADLINE} />
            <p className="mt-2 text-xs leading-relaxed text-ink-2">
              Switching for any gain at all changes destination far more often for almost no benefit. The
              threshold keeps nearly all of the gain with a fraction of the disruption to the crew.
            </p>
          </div>
        ) : (
          <SweepChart
            key={key}
            sweep={sweep}
            scenario={scenario}
            scenarioLabel={labels[scenario] ?? scenario}
            // The status delay cannot affect a policy that ignores hospital load, so it is left off
            // and the axis is fitted to the three that it does affect.
            hide={name === 'info_delay' ? ['nearest_capable'] : []}
            zoom={name === 'info_delay'}
            note={SWEEP_NOTES[name]}
          />
        ),
      )}
    </div>
  )
}

/** The case for the system, and its limits, built from the experiment and training outputs. */
export default function EvidenceView() {
  const evidence = useEvidence()

  if (evidence.isPending) return <p className="p-8 text-sm text-ink-3">Loading the results…</p>
  if (evidence.isError) {
    return (
      <div role="alert" className="m-5 max-w-[34rem]">
        <p className="rounded-control bg-danger-tint px-3 py-2 text-sm font-semibold text-danger">
          {errorMessage(evidence.error)}
        </p>
        <Button className="mt-3" busy={evidence.isFetching} onClick={() => void evidence.refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  const { experiments, forecast, severity } = evidence.data
  const meta = experiments?.meta
  const calls = meta ? Math.round(Object.values(meta.cases_per_run)[0] ?? 0) : 0

  return (
    <div className="scroll-quiet h-full overflow-y-auto px-4 pb-5 md:px-5">
      <div className="panel mx-auto max-w-[78rem] overflow-hidden">
      <header className="max-w-[48rem] px-5 pt-6 pb-7">
        <p className="text-sm leading-relaxed text-ink-2">
          The Dispatch screen makes a claim: that choosing a hospital this way gets patients to the right care
          sooner than driving to the nearest one. This page is the test of that claim, and of each model behind
          it. Every number here comes from simulation or from public records. None comes from real patients
          treated by this system.
        </p>
        {meta && (
          <p className="mt-2 text-xs text-ink-3">
            {meta.seeds} simulated runs for every policy and scenario, each covering {meta.days_measured} measured
            days in {meta.city} with {meta.hospitals} hospitals and about {calls.toLocaleString()} ambulance calls.
            Every policy faced exactly the same calls. Intervals are 95% confidence.
          </p>
        )}
      </header>

      {experiments && (
        <div className="px-5 pb-8">
          <Headline data={experiments} />
        </div>
      )}

      <ReportSection
        title="Does it get patients to care sooner?"
        lead="Six ways of choosing a hospital, from the simplest to an impossible ideal. Shorter bars are better. The whiskers show how much the answer varies from run to run."
      >
        {experiments ? <Comparison data={experiments} /> : <NotGenerated command="python -m experiments.run" />}
      </ReportSection>

      <ReportSection
        title="How much does that depend on our assumptions?"
        lead="A simulated world is built on assumptions, and a result that only holds for one set of them is worth little. Each chart changes one assumption and leaves the rest alone."
      >
        {experiments ? <Sensitivity data={experiments} /> : <NotGenerated command="python -m experiments.run" />}
      </ReportSection>

      <ReportSection
        title="Is the load forecast better than a simple guess?"
        lead="The system has to judge how busy a hospital will be when the ambulance arrives, from a status report that is already minutes old. The trained model competes with two guesses that need no machine learning."
      >
        {forecast ? <ForecastEvidence data={forecast} /> : <NotGenerated command="python -m training.forecast.train" />}
      </ReportSection>

      <ReportSection
        title="Is the urgency estimate any good?"
        lead="The severity model was trained on real emergency-department records, where a triage nurse gave each patient a level from 1 to 5. It is compared with the early-warning score rules on visits it never saw."
      >
        {severity ? <SeverityEvidence data={severity} /> : <NotGenerated command="python -m training.severity.train" />}
      </ReportSection>

      <ReportSection title="What this does not show">
        <ul className="max-w-[46rem] list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-2">
          <li>
            The city is simulated. Hospital capacities, patient flows and traffic are plausible assumptions, not
            measurements. The results show how the policies compare under those assumptions, not what would
            happen on real streets.
          </li>
          <li>
            A longer drive keeps an ambulance away from its next call. That cost is reported as transport time
            but its knock-on effect on later patients is not simulated.
          </li>
          <li>
            The transfer delay when a patient reaches the wrong hospital is set to 30 minutes, which is kind to
            the nearest-hospital policy. Real transfers usually take longer.
          </li>
          <li>
            Time to care is not the same as outcome. Nothing here measures whether patients did better.
          </li>
          <li>
            This is a decision-support prototype. Real use would need clinical validation, verified live data,
            regulatory review and a clinician in charge of every decision.
          </li>
        </ul>
      </ReportSection>
      </div>
    </div>
  )
}
