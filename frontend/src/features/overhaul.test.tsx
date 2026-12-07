/** Tests for the parts that make the product's value plain: savings, guidance, safe actions. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import { StartOver } from '@/components/StartOver'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { WelcomeDialog } from '@/components/WelcomeDialog'
import { ImpactStrip } from '@/features/dispatch/ImpactStrip'
import { Headline } from '@/features/evidence/Headline'
import type { Experiments } from '@/features/evidence/types'
import { MapDock } from '@/features/map/MapDock'
import { useLive } from '@/store/live'
import { makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return {
    ...actual,
    api: { ...actual.api, startDemo: vi.fn(), reset: vi.fn(), override: vi.fn(), setClock: vi.fn() },
  }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
})

describe('the session total', () => {
  it('stays out of the way until an ambulance has been sent', () => {
    useLive.setState({ state: makeState() })
    const { container } = render(<ImpactStrip />)
    expect(container).toBeEmptyDOMElement()
  })

  it('adds up the minutes saved across every patient, and counts reroutes', () => {
    const cases = [makeCase(), makeCase({ id: 'C-002', reroutes: 1, baseline: { ...makeCase().baseline, saved_min: 8.4 } })]
    useLive.setState({ state: makeState({ cases }) })
    render(<ImpactStrip />)
    expect(screen.getByText('35 min sooner')).toBeInTheDocument()
    expect(screen.getByText('than the nearest hospital, across 2 patients, 1 reroute')).toBeInTheDocument()
  })
})

describe('the welcome screen', () => {
  it('explains the idea in one sentence and three steps', () => {
    useLive.setState({ welcomeOpen: true })
    render(<WelcomeDialog />)
    const dialog = screen.getByRole('dialog', { name: 'The nearest hospital is not always the right one.' })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Watch the one-minute demo' })).toHaveFocus()
    expect(within(dialog).getByText(/shown from three sides: Dispatch, Ambulance and Hospital desk/)).toBeInTheDocument()
    expect(within(dialog).getByText(/not a medical device; the crew always decides/)).toBeInTheDocument()
  })

  it('closes from its own close button', async () => {
    useLive.setState({ welcomeOpen: true })
    render(<WelcomeDialog />)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(useLive.getState().welcomeOpen).toBe(false)
  })

  it('starts the guided demo and steps aside', async () => {
    mocked.startDemo.mockResolvedValue(makeCase())
    useLive.setState({ welcomeOpen: true, view: 'log' })
    render(<WelcomeDialog />)
    await userEvent.click(screen.getByRole('button', { name: 'Watch the one-minute demo' }))
    expect(mocked.startDemo).toHaveBeenCalled()
    expect(useLive.getState()).toMatchObject({ welcomeOpen: false, view: 'dispatch' })
  })

  it('is shown once: closing it is remembered', async () => {
    useLive.setState({ welcomeOpen: true })
    render(<WelcomeDialog />)
    await userEvent.click(screen.getByRole('button', { name: 'Explore on my own' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.localStorage.getItem('medroute.welcomed')).toBe('yes')
  })

  it('closes with the Escape key', async () => {
    useLive.setState({ welcomeOpen: true })
    render(<WelcomeDialog />)
    await userEvent.keyboard('{Escape}')
    expect(useLive.getState().welcomeOpen).toBe(false)
  })
})

describe('asking before throwing work away', () => {
  it('puts focus on Cancel, and cancels with Escape', async () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(
      <ConfirmDialog open title="Start again?" confirmLabel="Start over" onConfirm={onConfirm} onCancel={onCancel}>
        Everything is cleared.
      </ConfirmDialog>,
    )
    expect(screen.getByRole('alertdialog', { name: 'Start again?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('renders nothing while closed', () => {
    render(
      <ConfirmDialog open={false} title="Start again?" confirmLabel="Start over" onConfirm={vi.fn()} onCancel={vi.fn()}>
        Everything is cleared.
      </ConfirmDialog>,
    )
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('does not reset the simulation when the question is cancelled', async () => {
    render(<StartOver rail />)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocked.reset).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('resets and confirms it once the answer is yes', async () => {
    mocked.reset.mockResolvedValue(makeState())
    render(<StartOver />)
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Start over' }))
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'good', title: 'Started over' })
  })
})

describe('the map controls', () => {
  it('keeps the map key folded away until asked for', async () => {
    render(<MapDock />)
    const toggle = screen.getByRole('button', { name: 'Map key' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(screen.getByText('What the map shows')).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Hospital. The ring fills as it gets busier')).toBeInTheDocument()
    expect(screen.getByText('The ambulance you are following, and its route')).toBeInTheDocument()
    expect(screen.getByText('Where the patient was picked up')).toBeInTheDocument()
    expect(screen.getByText('The way to the nearest hospital, not taken')).toBeInTheDocument()
    expect(screen.getByText('Other ambulances in the city')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close the map key' }))
    expect(screen.queryByText('What the map shows')).not.toBeInTheDocument()
  })

  it('counts the other ambulances out in the city in the map key', async () => {
    const other = { kind: 'background' as const, lat: 28.61, lon: 77.21, destination_id: 'H01', eta_min: 5, acuity: 3 }
    useLive.setState({
      ambulances: [
        { ...other, id: 'B-17' },
        { ...other, id: 'B-18' },
        { ...other, id: 'C-001', kind: 'case' as const },
      ],
    })
    render(<MapDock />)
    await userEvent.click(screen.getByRole('button', { name: 'Map key' }))
    expect(screen.getByText('Other ambulances in the city (2 out now)')).toBeInTheDocument()
  })

  it('opens on the detailed map and switches to the simple one and back', async () => {
    render(
      <MapDock>
        <p>session total</p>
      </MapDock>,
    )
    expect(screen.getByText('session total')).toBeInTheDocument()
    const styles = within(screen.getByRole('radiogroup', { name: 'Map style' }))
    expect(styles.getAllByRole('radio').map((option) => option.textContent)).toEqual(['Detailed', 'Simple'])
    expect(styles.getByRole('radio', { name: 'Detailed' })).toBeChecked()
    expect(styles.getByRole('radio', { name: 'Detailed' })).toHaveAttribute('title', expect.stringContaining('Needs internet'))
    expect(styles.getByRole('radio', { name: 'Simple' })).toHaveAttribute('title', expect.stringContaining('Works offline'))

    await userEvent.click(styles.getByRole('radio', { name: 'Simple' }))
    expect(useLive.getState().mapStyle).toBe('clean')
    expect(styles.getByRole('radio', { name: 'Simple' })).toBeChecked()
    await userEvent.click(styles.getByRole('radio', { name: 'Detailed' }))
    expect(useLive.getState().mapStyle).toBe('streets')
  })

  it('asks the map to show the whole journey again each time Recentre is pressed', async () => {
    render(<MapDock />)
    const recentre = screen.getByRole('button', { name: 'Recentre' })
    expect(recentre).toHaveAttribute('title', 'Show the whole journey again')
    expect(useLive.getState().mapFocus).toBe(0)
    await userEvent.click(recentre)
    expect(useLive.getState().mapFocus).toBe(1)
    await userEvent.click(recentre)
    expect(useLive.getState().mapFocus).toBe(2)
  })
})

describe('the headline results', () => {
  const stat = (mean: number | null) => ({ mean, ci95: 0.5, n: 30 })
  const experiments = (main: Experiments['main']): Experiments =>
    ({ main, versus_nearest: {}, sweeps: {} }) as unknown as Experiments

  it('states each result as a before and after', () => {
    const data = experiments({
      normal: {
        nearest: { mean_time_to_care: stat(31.3), critical_within_target: stat(40.5), transferred: stat(21.5) },
        medroute_xgb: { mean_time_to_care: stat(11.5), critical_within_target: stat(97.3), transferred: stat(1.9) },
      },
    })
    render(<Headline data={data} />)
    expect(screen.getByText('63%')).toBeInTheDocument()
    expect(screen.getByText(/11.5 min on average, against 31.3 min/)).toBeInTheDocument()
    expect(screen.getByText('97%')).toBeInTheDocument()
    expect(screen.getByText('Up from 41% with nearest-hospital routing.')).toBeInTheDocument()
    expect(screen.getByText('1.9%')).toBeInTheDocument()
  })

  it('leaves out a figure it cannot compute, and shows nothing without results', () => {
    const partial = experiments({
      normal: {
        nearest: { mean_time_to_care: stat(31.3), transferred: stat(null) },
        medroute_xgb: { mean_time_to_care: stat(11.5), transferred: stat(1.9) },
      },
    })
    const { rerender, container } = render(<Headline data={partial} />)
    expect(screen.getByText('63%')).toBeInTheDocument()
    expect(screen.queryByText('1.9%')).not.toBeInTheDocument()

    rerender(<Headline data={experiments({})} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('keyboard use of a dialog', () => {
  it('keeps Tab inside an open dialog and hands focus back when it closes', async () => {
    render(<StartOver />)
    const opener = screen.getByRole('button', { name: 'Start over' })
    await userEvent.click(opener)
    const dialog = within(screen.getByRole('alertdialog'))
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()

    await userEvent.tab()
    expect(dialog.getByRole('button', { name: 'Start over' })).toHaveFocus()
    await userEvent.tab() // would leave the dialog; goes back to its first button instead
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(dialog.getByRole('button', { name: 'Start over' })).toHaveFocus()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })
})
