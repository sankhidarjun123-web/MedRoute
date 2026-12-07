/** Tests for the things that go wrong: a dead connection, stale data, bad values, crashes. */
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api/client'
import { useLiveStream } from '@/api/stream'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Segmented } from '@/components/ui/Segmented'
import { usePreview } from '@/features/dispatch/usePreview'
import { meanOf, withInterval } from '@/features/evidence/policy'
import { PolicyBars } from '@/features/evidence/PolicyBars'
import HospitalsView from '@/features/hospitals/HospitalsView'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, preview: vi.fn() } }
})

const initialStore = useLive.getState()

/** A stand-in for the browser's EventSource that the test drives by hand. */
class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: FakeEventSource[] = []

  readyState = FakeEventSource.CONNECTING
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  readonly url: string
  private readonly listeners = new Map<string, (event: MessageEvent<string>) => void>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(name: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(name, listener)
  }

  close(): void {
    this.closed = true
    this.readyState = FakeEventSource.CLOSED
  }

  open(): void {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.()
  }

  /** The server answered with an error status: the browser gives up for good. */
  failForGood(): void {
    this.readyState = FakeEventSource.CLOSED
    this.onerror?.()
  }

  /** The connection dropped: the browser will retry by itself. */
  drop(): void {
    this.readyState = FakeEventSource.CONNECTING
    this.onerror?.()
  }

  send(name: string, data: string): void {
    this.listeners.get(name)?.({ data } as MessageEvent<string>)
  }
}

beforeEach(() => {
  useLive.setState(initialStore, true)
  FakeEventSource.instances = []
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the live connection', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
  })

  it('applies states and frames as they arrive', () => {
    renderHook(() => useLiveStream())
    const [stream] = FakeEventSource.instances
    expect(stream.url).toBe('/api/stream')

    stream.open()
    expect(useLive.getState().connection).toBe('open')
    stream.send('state', JSON.stringify(makeState({ cases: [makeCase()] })))
    expect(useLive.getState().state?.cases).toHaveLength(1)

    stream.send('frame', JSON.stringify({ clock: { minute: 2491, label: 'Tue 17:31', running: true, speed: 1 }, ambulances: [] }))
    expect(useLive.getState().clock?.label).toBe('Tue 17:31')
  })

  it('skips a message it cannot read instead of failing', () => {
    renderHook(() => useLiveStream())
    const [stream] = FakeEventSource.instances
    stream.send('state', '{ not json')
    stream.send('frame', '')
    expect(useLive.getState().state).toBeNull()
  })

  it('rebuilds the connection when the browser gives up, for as long as it takes', () => {
    // This is what happens when the dashboard is opened before the backend is running.
    renderHook(() => useLiveStream())
    FakeEventSource.instances[0].failForGood()
    expect(useLive.getState().connection).toBe('lost')
    expect(FakeEventSource.instances).toHaveLength(1)

    vi.advanceTimersByTime(1000)
    expect(FakeEventSource.instances).toHaveLength(2)
    FakeEventSource.instances[1].failForGood()
    vi.advanceTimersByTime(1999)
    expect(FakeEventSource.instances).toHaveLength(2) // the second wait is longer
    vi.advanceTimersByTime(1)
    expect(FakeEventSource.instances).toHaveLength(3)

    FakeEventSource.instances[2].open()
    expect(useLive.getState().connection).toBe('open')
  })

  it('leaves the browser to retry a connection that merely dropped', () => {
    renderHook(() => useLiveStream())
    FakeEventSource.instances[0].open()
    FakeEventSource.instances[0].drop()
    vi.advanceTimersByTime(10_000)
    expect(useLive.getState().connection).toBe('lost')
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it('closes the connection and stops retrying when the page goes away', () => {
    const { unmount } = renderHook(() => useLiveStream())
    FakeEventSource.instances[0].failForGood()
    unmount()
    vi.advanceTimersByTime(10_000)
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(FakeEventSource.instances[0].closed).toBe(true)
  })
})

describe('the urgency preview', () => {
  const assessment = makeCase().assessment

  it('never shows the assessment of the previous values next to edited ones', async () => {
    const preview = vi.mocked(api.preview)
    preview.mockResolvedValueOnce({ assessment, needs: [], category_label: 'Suspected heart attack' })
    const { result, rerender } = renderHook(({ current }) => usePreview(current), { initialProps: { current: patient } })
    await waitFor(() => expect(result.current?.assessment.acuity).toBe(1))

    // The vital signs change and the server fails to answer: nothing is better than something stale.
    preview.mockRejectedValueOnce(new Error('server down'))
    rerender({ current: { ...patient, age: 59 } })
    expect(result.current).toBeNull()
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
    expect(result.current).toBeNull()
  })

  it('shows nothing while the form is incomplete', () => {
    const { result } = renderHook(() => usePreview(null))
    expect(result.current).toBeNull()
    expect(api.preview).not.toHaveBeenCalled()
  })
})

describe('missing numbers in the evidence', () => {
  it('writes a missing value as "n/a" instead of failing', () => {
    expect(withInterval({ mean: null, ci95: null, n: 0 })).toBe('n/a')
    expect(meanOf({ mean: null, ci95: null, n: 0 })).toBeNull()
    expect(meanOf(undefined)).toBeNull()
    expect(meanOf({ mean: 3.2, ci95: 0.1, n: 30 })).toBe(3.2)
  })

  it('leaves a policy with no result out of the chart', () => {
    const results = {
      nearest: { mean_time_to_care: { mean: 24.3, ci95: 1.2, n: 30 } },
      oracle: { mean_time_to_care: { mean: null, ci95: null, n: 0 } },
    }
    render(<PolicyBars results={results} policies={['nearest', 'oracle']} metric="mean_time_to_care" unit="min" />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByText('Oracle, perfect foresight')).not.toBeInTheDocument()
  })
})

describe('containing a crash', () => {
  function Unreliable({ broken }: { broken: boolean }) {
    if (broken) throw new Error('unexpected value')
    return <p>All good</p>
  }

  it('shows a message in place of the part that failed, and can try again', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined) // React reports the crash itself
    const { rerender } = render(
      <ErrorBoundary what="the evidence report">
        <Unreliable broken />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong showing the evidence report.')

    rerender(
      <ErrorBoundary what="the evidence report">
        <Unreliable broken={false} />
      </ErrorBoundary>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('All good')).toBeInTheDocument()
    quiet.mockRestore()
  })
})

describe('keyboard use', () => {
  it('moves between segments with the arrow keys, with one tab stop for the group', async () => {
    const onChange = vi.fn()
    const options = [
      { value: 'a', label: 'One' },
      { value: 'b', label: 'Two' },
      { value: 'c', label: 'Three' },
    ]
    render(<Segmented label="Choice" value="a" onChange={onChange} options={options} />)
    const [one, two, three] = screen.getAllByRole('radio')
    expect([one.tabIndex, two.tabIndex, three.tabIndex]).toEqual([0, -1, -1])

    one.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith('b')
    expect(two).toHaveFocus()

    await userEvent.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith('c') // from the first choice, left wraps round to the last
    await userEvent.keyboard('a')
    expect(onChange).toHaveBeenCalledTimes(2) // other keys are left alone
  })
})

describe('the hospitals board under a changing world', () => {
  it('keeps its rows in place when loads change, until asked to sort again', async () => {
    const calm = hospital({ id: 'H01', name: 'Aarogya Institute', load: 0.6 })
    const busy = hospital({ id: 'H09', name: 'Prakash Community', load: 1.8 })
    useLive.setState({ state: makeState({ hospitals: [calm, busy] }) })
    render(<HospitalsView />)
    const names = (): string[] => screen.getAllByRole('rowheader').map((cell) => cell.textContent ?? '')
    expect(names()[0]).toContain('Prakash Community')

    // The loads swap round. The rows must not move under the mouse.
    act(() => {
      useLive.setState({ state: makeState({ hospitals: [{ ...calm, load: 2.4 }, { ...busy, load: 0.2 }] }) })
    })
    expect(names()[0]).toContain('Prakash Community')

    await userEvent.click(screen.getByRole('button', { name: 'Sort by load now' }))
    expect(names()[0]).toContain('Aarogya Institute')
  })
})
