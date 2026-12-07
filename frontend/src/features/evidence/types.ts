/** The shape of the evidence files written by the experiment and training scripts. */

export interface Stat {
  /** Null when the value could not be computed (for example, no patients of that kind). */
  mean: number | null
  /** Half-width of the 95% confidence interval; null when there were too few runs to give one. */
  ci95: number | null
  n: number
}

export type MetricSet = Record<string, Stat>

export interface NamedItem {
  name: string
  label: string
}

export interface Sweep {
  title: string
  policies: string[]
  scenarios: string[]
  variants: string[]
  /** scenario -> variant -> policy -> metrics */
  results: Record<string, Record<string, Record<string, MetricSet>>>
}

export interface Experiments {
  meta: {
    generated_at: string
    city: string
    hospitals: number
    days_simulated: number
    days_measured: number
    seeds: number
    sweep_seeds: number
    cases_per_run: Record<string, number>
    policies: NamedItem[]
    scenarios: NamedItem[]
    metrics: Record<string, string>
    lower_is_better: Record<string, boolean>
  }
  /** scenario -> policy -> metrics */
  main: Record<string, Record<string, MetricSet>>
  versus_nearest: Record<string, Record<string, MetricSet>>
  sweeps: Record<string, Sweep>
}

export interface ErrorPair {
  mae: number | null
  rmse: number | null
}

export interface ForecastScores {
  label?: string
  n: number
  persistence: ErrorPair
  seasonal: ErrorPair
  xgb: ErrorPair
}

export interface ForecastEvidence {
  generated_at: string
  trained_on: {
    source: string
    city: string
    runs: { train: number; validation: number; test: number }
    days_per_run: number
    moments: { train: number; validation: number; test: number }
    trees: number
  }
  unit: string
  metrics: {
    overall: ForecastScores
    by_horizon: ForecastScores[]
    ambulances_inbound: ForecastScores
  }
  feature_importance: { feature: string; share: number }[]
}

export interface SeverityScores {
  accuracy: number
  macro_f1: number
  quadratic_kappa: number
  under_triage_rate: number
  over_triage_rate: number
  critical_recall: number
  critical_precision: number
  called_critical_share: number
  /** Only the model produces probabilities, so only it has this. */
  critical_roc_auc?: number
}

export interface SeveritySlice {
  rows: number
  model: SeverityScores
  rules: SeverityScores
  confusion_model: number[][]
  confusion_rules: number[][]
}

export interface SeverityEvidence {
  features: string[]
  critical_threshold: number | null
  trained_on: { dataset: string; years: number[]; rows: number; ambulance_only: boolean }
  metrics: {
    overall: SeveritySlice
    ambulance: SeveritySlice
    class_share: number[]
  }
  feature_importance: { feature: string; gain: number }[]
}

export interface Evidence {
  experiments: Experiments | null
  forecast: ForecastEvidence | null
  severity: SeverityEvidence | null
}
