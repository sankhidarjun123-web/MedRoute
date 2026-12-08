import clsx from 'clsx'
import {
  Baby,
  Bone,
  Brain,
  ChevronDown,
  Dices,
  Flame,
  HeartPulse,
  MapPin,
  Siren,
  Stethoscope,
  Wind,
  type LucideIcon,
} from 'lucide-react'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'

import { Cell, NumberCell } from './FormCell'
import { usePreview } from './usePreview'
import { api } from '@/api/client'
import { useAction } from '@/api/hooks'
import type { Category, Consciousness, MetaOut, PreviewOut } from '@/api/types'
import { AcuityTag } from '@/components/ui/AcuityTag'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Segmented'
import { oneIn } from '@/lib/format'
import { randomPointIn } from '@/lib/geo'
import {
  CONSCIOUSNESS_LABELS,
  DEFAULT_PATIENT,
  parseForm,
  sameClinicalForm,
  toForm,
  type FormErrors,
  type FormValues,
  type NumericField,
} from '@/lib/patient'
import { useLive } from '@/store/live'

interface EmergencyFormProps {
  meta: MetaOut
}

const SCENARIO_ICONS: Record<string, LucideIcon> = {
  heart_attack: HeartPulse,
  stroke: Brain,
  road_accident: Siren,
  breathing: Wind,
  labour: Baby,
  child_fever: Stethoscope,
  burn: Flame,
  minor_injury: Bone,
}

/** One numbered step of the form. The numbers are real: the steps happen in this order. */
function Step({ number, title, done, children }: { number: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <section>
      <h3 className="flex items-center gap-2 text-sm font-bold">
        <span
          aria-hidden
          className={clsx(
            'grid size-5 place-items-center rounded-full font-mono text-2xs font-bold transition-colors',
            done ? 'bg-ok text-on-inverse' : 'bg-surface-3 text-ink-2',
          )}
        >
          {number}
        </span>
        {title}
      </h3>
      <div className="mt-2">{children}</div>
    </section>
  )
}

function Assessment({ preview }: { preview: PreviewOut | null }) {
  if (!preview) {
    return <div className="skeleton h-[3.25rem]" aria-label="Working out how urgent this is" />
  }
  const { assessment, needs } = preview
  const must = needs.filter((need) => need.chance >= 1)
  const may = needs.filter((need) => need.chance < 1)
  return (
    <div
      aria-live="polite"
      className="rounded-control border border-line-soft bg-surface-2 px-3 py-2.5"
      title={
        assessment.source === 'model'
          ? 'Urgency estimated by the trained model, with safety rules on top'
          : 'Urgency estimated by the early-warning rules'
      }
    >
      <div className="flex items-center justify-between gap-2.5">
        <p className="text-xs text-ink-3">How urgent</p>
        <AcuityTag acuity={assessment.acuity} size="md" />
      </div>
      {(must.length > 0 || may.length > 0) && (
        <dl className="mt-1.5 space-y-0.5 text-xs">
          {must.length > 0 && (
            <div className="flex gap-1.5">
              <dt className="shrink-0 text-ink-3">Must have</dt>
              <dd className="font-semibold">{must.map((need) => need.label).join(', ')}</dd>
            </div>
          )}
          {may.length > 0 && (
            <div className="flex gap-1.5">
              <dt className="shrink-0 text-ink-3">May need</dt>
              <dd className="text-ink-2">{may.map((need) => `${need.label} (${oneIn(need.chance)})`).join(', ')}</dd>
            </div>
          )}
        </dl>
      )}
      {assessment.red_flags.length > 0 && (
        <p className="mt-1.5 text-2xs leading-snug text-warn">Raised because: {assessment.red_flags.join('; ')}.</p>
      )}
    </div>
  )
}

export function EmergencyForm({ meta }: EmergencyFormProps) {
  const presets = meta.presets
  const [values, setValues] = useState<FormValues>(() => toForm(presets[0]?.patient ?? DEFAULT_PATIENT))
  const [showErrors, setShowErrors] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const pin = useLive((store) => store.pin)
  const setPin = useLive((store) => store.setPin)
  const send = useAction()

  const parsed = useMemo(() => parseForm(values), [values])
  const preview = usePreview(parsed.ok ? parsed.patient : null)
  // Problems are pointed out once someone has tried to send, not while they are still typing.
  const errors: FormErrors = parsed.ok || !showErrors ? {} : parsed.errors
  const firstError = Object.values(errors)[0]
  const active = presets.find((preset) => sameClinicalForm(toForm(preset.patient), values))

  const setNumber = (field: NumericField, value: string): void =>
    setValues((current) => ({ ...current, [field]: value }))

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setShowErrors(true)
    if (!parsed.ok) {
      setDetailsOpen(true) // show the field that needs fixing
      return
    }
    if (!pin) return
    const sent = await send.run(() => api.createCase({ patient: parsed.patient, lat: pin[0], lon: pin[1] }))
    if (sent) {
      setPin(null)
      setShowErrors(false)
    }
  }

  const number = (field: NumericField, span: 2 | 3) => (
    <NumberCell field={field} span={span} value={values[field]} error={errors[field]} onChange={setNumber} />
  )

  return (
    <section aria-labelledby="new-emergency" className="px-4 pt-4 pb-4">
      <h2 id="new-emergency" className="text-xl font-extrabold">
        New emergency
      </h2>
      <p className="mt-0.5 text-xs text-ink-3">Mark where they are. A nearby ambulance responds, then MedRoute chooses the hospital at pickup.</p>

      <form onSubmit={(event) => void submit(event)} noValidate className="mt-3.5 space-y-4">
        <Step number={1} title="Who is the patient?" done={parsed.ok}>
          <label className="block text-xs font-semibold text-ink-2">
            Patient name
            <input
              required
              maxLength={120}
              autoComplete="name"
              value={values.name}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'form-error' : undefined}
              onChange={(event) => setValues({ ...values, name: event.target.value })}
              className="mt-1 block w-full rounded-control border border-line-soft bg-surface-2 px-3 py-2 text-sm font-semibold text-ink outline-none focus:border-brand"
              placeholder="Enter the patient's name"
            />
          </label>
          <label className="block text-xs font-semibold text-ink-2">
            Emergency condition
            <select
              name="category"
              value={values.category}
              onChange={(event) => setValues({ ...values, category: event.target.value as Category })}
              className="mt-1 block w-full rounded-control border border-line-soft bg-surface-2 px-3 py-2 text-sm font-semibold text-ink outline-none focus:border-brand"
            >
              {meta.categories.map((category) => (
                <option key={category.key} value={category.key}>{category.label}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Example patients">
            {presets.map((preset) => {
              const Icon = SCENARIO_ICONS[preset.key] ?? Stethoscope
              const selected = preset.key === active?.key
              return (
                <button
                  key={preset.key}
                  type="button"
                  title={preset.description}
                  aria-pressed={selected}
                  onClick={() => setValues({ ...toForm(preset.patient), name: values.name })}
                  className={clsx(
                    'flex min-h-[3.7rem] flex-col items-center justify-start gap-1 rounded-control border px-1 pt-2 pb-1.5 text-center text-2xs leading-[1.15] font-semibold transition-colors',
                    selected
                      ? 'border-brand bg-brand-tint text-ink'
                      : 'border-line-soft bg-surface-2 text-ink-2 hover:border-line hover:bg-surface-3 hover:text-ink',
                  )}
                >
                  <Icon className={clsx('size-4 shrink-0', selected ? 'text-brand' : 'text-ink-3')} aria-hidden />
                  <span className="min-w-0">{preset.label}</span>
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs leading-snug text-ink-2">
            {active ? active.description : 'A patient with your own values.'}
          </p>

          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-controls="patient-details"
            onClick={() => setDetailsOpen(!detailsOpen)}
            className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
          >
            <ChevronDown className={clsx('size-3.5 transition-transform', detailsOpen && 'rotate-180')} aria-hidden />
            {detailsOpen ? 'Hide age and vital signs' : 'Change age and vital signs'}
          </button>

          {detailsOpen && (
            <div
              id="patient-details"
              className="mt-2 grid grid-cols-6 gap-px overflow-hidden rounded-control border border-line bg-line"
              style={{ animation: 'fade-in 160ms ease-out' }}
            >
              {number('age', 2)}
              <Cell label="Sex" span={2} group>
                <span className="flex h-7 items-center">
                  <Segmented
                    label="Sex"
                    size="sm"
                    value={values.sex}
                    onChange={(sex) => setValues({ ...values, sex })}
                    options={[
                      { value: 'F', label: 'Female' },
                      { value: 'M', label: 'Male' },
                    ]}
                  />
                </span>
              </Cell>
              {number('pain', 2)}

              {number('heart_rate', 2)}
              {number('resp_rate', 2)}
              {number('spo2', 2)}
              {number('blood_glucose_mg_dl', 2)}

              <Cell label="Blood pressure" span={3} invalid={Boolean(errors.systolic_bp || errors.diastolic_bp)}>
                <span className="flex items-baseline gap-1">
                  <input
                    type="number"
                    inputMode="numeric"
                    aria-label="Upper blood pressure"
                    aria-invalid={Boolean(errors.systolic_bp)}
                    aria-describedby={errors.systolic_bp ? 'form-error' : undefined}
                    value={values.systolic_bp}
                    onChange={(event) => setNumber('systolic_bp', event.target.value)}
                    className="w-11 min-w-0 bg-transparent text-lg leading-7 font-bold outline-none"
                  />
                  <span className="text-lg text-ink-3">/</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    aria-label="Lower blood pressure"
                    aria-invalid={Boolean(errors.diastolic_bp)}
                    aria-describedby={errors.diastolic_bp ? 'form-error' : undefined}
                    value={values.diastolic_bp}
                    onChange={(event) => setNumber('diastolic_bp', event.target.value)}
                    className="w-11 min-w-0 bg-transparent text-lg leading-7 font-bold outline-none"
                  />
                  <span className="ml-auto shrink-0 text-2xs text-ink-3">mmHg</span>
                </span>
              </Cell>
              {number('temperature_c', 3)}

              <Cell label="Consciousness" span={4}>
                <select
                  name="consciousness"
                  value={values.consciousness}
                  onChange={(event) => setValues({ ...values, consciousness: event.target.value as Consciousness })}
                  className="-ml-1 w-full bg-transparent text-sm leading-7 font-bold outline-none"
                >
                  {(Object.keys(CONSCIOUSNESS_LABELS) as Consciousness[]).map((level) => (
                    <option key={level} value={level}>
                      {CONSCIOUSNESS_LABELS[level]}
                    </option>
                  ))}
                </select>
              </Cell>
              <Cell label="On oxygen" span={2}>
                <span className="flex h-7 items-center gap-2 text-sm font-bold">
                  <input
                    type="checkbox"
                    checked={values.on_oxygen}
                    onChange={(event) => setValues({ ...values, on_oxygen: event.target.checked })}
                    className="size-4 accent-[var(--color-brand)]"
                  />
                  {values.on_oxygen ? 'Yes' : 'No'}
                </span>
              </Cell>
            </div>
          )}

          {firstError && (
            <p id="form-error" role="alert" className="mt-2 text-xs font-semibold text-danger">
              {firstError}.
            </p>
          )}

          <div className="mt-2.5">{parsed.ok && <Assessment preview={preview} />}</div>
        </Step>

        <Step number={2} title="Where are they?" done={pin !== null}>
          <div
            className={clsx(
              'flex items-center gap-2 rounded-control border px-2.5 py-2',
              pin ? 'border-ok/50 bg-ok-tint' : showErrors ? 'border-danger bg-danger-tint' : 'border-dashed border-line',
            )}
          >
            <MapPin className={clsx('size-4 shrink-0', pin ? 'text-ok' : 'text-ink-3')} aria-hidden />
            <p className="min-w-0 flex-1 text-xs leading-snug">
              {pin ? (
                <>
                  <span className="font-semibold">Location set.</span>{' '}
                  <span className="text-ink-2">Click the map again to move it.</span>
                </>
              ) : (
                <span
                  role={showErrors ? 'alert' : undefined}
                  className={clsx(showErrors ? 'font-semibold text-danger' : 'text-ink-2')}
                >
                  {showErrors ? 'Location needed: click the map where the patient is.' : 'Click the map where the patient is.'}
                </span>
              )}
            </p>
            <Button
              size="sm"
              variant="ghost"
              icon={<Dices className="size-3.5" aria-hidden />}
              onClick={() => setPin(randomPointIn(meta.bounds))}
            >
              Random spot
            </Button>
          </div>
        </Step>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          busy={send.busy}
          title="MedRoute picks a suitably equipped nearby ambulance, then scores hospitals at patient pickup"
          icon={<Siren className="size-4.5" aria-hidden />}
        >
          Send ambulance
        </Button>
      </form>
    </section>
  )
}
