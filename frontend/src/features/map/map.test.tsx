/** The map: its markers as HTML, and the real map library running without a screen. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import L, { type DivIcon } from 'leaflet'
import type { ReactElement } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { CityMap } from './CityMap'
import { ambulanceIcon, ghostIcon, hospitalIcon, jamIcon, labelOffset, originIcon, pinIcon, type HospitalIconOptions } from './markers'
import { api } from '@/api/client'
import type { MetaOut } from '@/api/types'
import { COLORS, tokenColor } from '@/lib/colors'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState, patient } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, roads: vi.fn() } }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

const meta: MetaOut = {
  city: 'New Delhi',
  centre: [28.6, 77.2],
  bounds: [28.56, 77.15, 28.67, 77.27],
  radius_m: 6000,
  categories: [],
  presets: [{ key: 'heart_attack', label: 'Heart attack', description: '', patient }],
  acuity_labels: {},
  severity_source: 'model',
  forecaster: 'xgb',
  assistant: 'built-in',
  speeds: [1],
  disclaimer: '',
}

function html(icon: DivIcon): string {
  return String(icon.options.html)
}

/** How far round a hospital's ring is filled, in percent. */
function gauge(icon: DivIcon): string | undefined {
  const holder = document.createElement('div')
  holder.innerHTML = html(icon)
  return holder.querySelector<HTMLElement>('[data-load]')?.dataset.load
}

const badge: HospitalIconOptions = {
  kind: 'general',
  load: 0.6,
  accepting: true,
  destination: false,
  passedOver: false,
  selected: false,
}

describe('map markers', () => {
  it('draws a hospital as a round badge with an H, inside a ring that fills as it gets busier', () => {
    const icon = hospitalIcon(badge)
    expect(html(icon)).toContain('>H<')
    expect(gauge(icon)).toBe('40') // load 0.6 on a ring that is full at 1.5
    expect(html(icon)).toMatch(/conic-gradient\([^)]+\) 40%, var\(--line\) 0\)/)
    expect(icon.options.className).toBe('bare')
  })

  it('makes a bigger hospital a bigger badge, centred on its spot', () => {
    expect(hospitalIcon({ ...badge, kind: 'tertiary' }).options.iconSize).toEqual([36, 36])
    expect(hospitalIcon(badge).options.iconSize).toEqual([32, 32])
    expect(hospitalIcon({ ...badge, kind: 'community' }).options.iconSize).toEqual([28, 28])
    expect(hospitalIcon({ ...badge, kind: 'unheard-of' }).options.iconSize).toEqual([32, 32])
    expect(hospitalIcon({ ...badge, kind: 'tertiary' }).options.iconAnchor).toEqual([18, 18])
    expect(hospitalIcon({ ...badge, kind: 'community' }).options.tooltipAnchor).toEqual([0, -18])
  })

  it('marks the destination, the hospital passed over, a selection and a closure differently', () => {
    const plain = html(hospitalIcon(badge))
    const destination = html(hospitalIcon({ ...badge, destination: true }))
    const passedOver = html(hospitalIcon({ ...badge, passedOver: true }))
    const selected = html(hospitalIcon({ ...badge, selected: true }))
    const closed = html(hospitalIcon({ ...badge, accepting: false }))
    expect(plain).not.toContain('outline')
    expect(plain).not.toContain('beacon')
    // Where the ambulance is going: filled in, pulsing, outlined in the colour of the route.
    expect(destination).toContain('background:var(--sign)')
    expect(destination).toContain('beacon')
    expect(destination).toContain('outline:3px solid var(--route)')
    expect(passedOver).toContain('dashed var(--ink-2)')
    expect(selected).toContain('solid var(--ink);')
    // Closed: greyed out and struck through.
    expect(plain).not.toContain('var(--danger)')
    expect(closed).toContain('var(--danger)')
    expect(closed).toContain('conic-gradient(var(--ink-3)')
    expect(closed).toContain('color:var(--ink-3)')
    expect(new Set([plain, destination, passedOver, selected, closed]).size).toBe(5)
  })

  it('outlines a hospital once: being the destination matters most, then being passed over', () => {
    const everything = html(hospitalIcon({ ...badge, destination: true, passedOver: true, selected: true }))
    expect(everything.match(/outline:/g)).toHaveLength(1)
    expect(everything).toContain('solid var(--route)')
    const two = html(hospitalIcon({ ...badge, passedOver: true, selected: true }))
    expect(two.match(/outline:/g)).toHaveLength(1)
    expect(two).toContain('dashed')
  })

  it('never lets a load off either end of the ring', () => {
    expect(gauge(hospitalIcon({ ...badge, load: 9 }))).toBe('100')
    expect(gauge(hospitalIcon({ ...badge, load: 1.5 }))).toBe('100')
    expect(gauge(hospitalIcon({ ...badge, load: 0.75 }))).toBe('50')
    expect(gauge(hospitalIcon({ ...badge, load: 0 }))).toBe('6') // an empty ring would look like no ring
  })

  it('puts a label far enough below a hospital to clear its badge, whatever its size', () => {
    expect(labelOffset('tertiary')).toEqual([0, 24])
    expect(labelOffset('general')).toEqual([0, 22])
    expect(labelOffset('community')).toEqual([0, 20])
    expect(labelOffset('unheard-of')).toEqual(labelOffset('general'))
  })

  it('draws an ambulance as a beacon with its case and urgency above it, and escapes the text', () => {
    const icon = html(ambulanceIcon('<C-001> & "co"', 2, true))
    expect(icon).toContain('&#60;C-001&#62; &#38; &#34;co&#34;')
    expect(icon).not.toContain('<C-001>')
    expect(icon).toContain('>2<')
    expect(icon).toContain('<svg') // the little ambulance
    expect(icon).toContain('beacon')
    expect(html(ambulanceIcon('C-001', 2.4, false))).toContain('>2<') // urgency is shown as a whole number
  })

  it('draws the ambulance that is being followed larger than the others', () => {
    const followed = ambulanceIcon('C-001', 2, true)
    const other = ambulanceIcon('C-001', 2, false)
    expect(followed.options.iconSize).toEqual([32, 32])
    expect(followed.options.iconAnchor).toEqual([16, 16])
    expect(other.options.iconSize).toEqual([26, 26])
    expect(other.options.iconAnchor).toEqual([13, 13])
    expect(followed.options.className).toBe('bare glide') // it glides between position updates
  })

  it('has a pin for a new emergency and a blue dot for where an ambulance set off', () => {
    expect(html(pinIcon())).toContain('<svg')
    expect(html(pinIcon())).toContain('var(--danger)')
    expect(pinIcon().options.iconAnchor).toEqual([15, 37]) // the tip of the pin
    const origin = originIcon()
    expect(html(origin)).toContain('var(--sign)')
    expect(html(origin)).not.toContain('var(--danger)')
    expect(html(origin)).not.toContain('<svg')
    expect(origin.options.iconSize).toEqual([16, 16])
    expect(origin.options.iconAnchor).toEqual([8, 8])
  })

  it('flags a traffic jam with a warning badge that says what it is', () => {
    const jam = jamIcon()
    expect(html(jam)).toContain('Traffic jam')
    expect(html(jam)).toContain('>!<')
    expect(html(jam)).toContain('background:var(--danger)')
    // The badge centres itself on the spot, so it takes up no room of its own.
    expect(html(jam)).toContain('translate(-50%,-50%)')
    expect(jam.options.iconSize).toEqual([0, 0])
    expect(jam.options.className).toBe('bare')
  })

  it('draws the ambulance that never was as a hollow, dashed twin with its own label', () => {
    const icon = html(ghostIcon())
    expect(icon).toContain('Nearest rule')
    expect(icon).toContain('dashed')
    expect(icon).not.toContain('beacon') // it does not pulse like a real ambulance
    expect(ghostIcon().options.iconSize).toEqual([16, 16])
    expect(ghostIcon().options.iconAnchor).toEqual([8, 8])
  })
})

describe('colours for the canvas', () => {
  it('points every named colour at a design token', () => {
    expect(Object.values(COLORS).every((value) => /^var\(--[a-z0-9-]+\)$/.test(value))).toBe(true)
  })

  it('reads the real colour behind a token, with a fallback when it is not defined', () => {
    document.documentElement.style.setProperty('--road-major', ' #34528c ')
    expect(tokenColor('--road-major')).toBe('#34528c')
    expect(tokenColor('--no-such-token', '#123456')).toBe('#123456')
    expect(tokenColor('--no-such-token')).toBe('#888888')
  })
})

describe('the city map', () => {
  beforeAll(() => {
    // The test environment has no drawing surface and cannot measure elements. These
    // stand-ins are enough for the map library to run; what it draws is checked by
    // the end-to-end tests in a real browser.
    const surface = new Proxy(
      {},
      { get: (_target, name) => (name === 'canvas' ? document.createElement('canvas') : () => undefined), set: () => true },
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(surface as never)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
  })

  beforeEach(() => {
    vi.clearAllMocks()
    // The detailed map is the default, but it is fetched from the internet. These tests
    // use the built-in drawing unless they are about the detailed one.
    useLive.setState({ ...initialStore, welcomeOpen: false, mapStyle: 'clean' }, true)
    mocked.roads.mockResolvedValue({ major: [], medium: [], minor: [] })
  })

  function show(ui: ReactElement): ReturnType<typeof render> {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <div className="dispatch">{ui}</div>
      </QueryClientProvider>,
    )
  }

  function busyWorld(): void {
    const followed = makeCase()
    const state = makeState({
      cases: [followed, makeCase({ id: 'C-002', destination_id: 'H06', destination_name: 'Dhanvantari General' })],
      hospitals: [
        hospital(),
        hospital({ id: 'H10', name: 'Shubham Family Hospital', kind: 'community', lat: 28.592, lon: 77.186 }),
        hospital({ id: 'H06', name: 'Dhanvantari General', kind: 'general', lat: 28.58, lon: 77.22, accepting: false }),
      ],
      ambulances: [
        { id: 'C-001', kind: 'case', lat: 28.595, lon: 77.19, destination_id: 'H01', eta_min: 9, acuity: 1 },
        { id: 'C-002', kind: 'case', lat: 28.59, lon: 77.2, destination_id: 'H06', eta_min: 12, acuity: 3 },
        { id: 'B-17', kind: 'background', lat: 28.61, lon: 77.21, destination_id: 'H01', eta_min: 5, acuity: 3 },
      ],
      incidents: [
        { id: 'I-001', kind: 'traffic_jam', label: 'Traffic jam ahead of C-001', started_clock: 'Tue 17:33', minutes_left: 30, lat: 28.6, lon: 77.2, radius_m: 400, hospital_id: null },
        { id: 'I-002', kind: 'closure', label: 'Dhanvantari General not accepting ambulances', started_clock: 'Tue 17:36', minutes_left: null, lat: null, lon: null, radius_m: null, hospital_id: 'H06' },
      ],
    })
    useLive.getState().applyState(state)
    useLive.setState({ selectedCaseId: 'C-001' })
  }

  it('describes itself to a screen reader and takes a location from the keyboard', async () => {
    useLive.getState().applyState(makeState())
    show(<CityMap meta={meta} active />)
    const map = await screen.findByRole('application')
    expect(map).toHaveAccessibleName(/Map of the city/)

    fireEvent.keyDown(map, { key: 'ArrowLeft' })
    expect(useLive.getState().pin).toBeNull()
    fireEvent.keyDown(map, { key: 'Enter' })
    const pin = useLive.getState().pin
    expect(pin).not.toBeNull()
    expect(pin?.[0]).toBeCloseTo(28.6, 1)
    expect(pin?.[1]).toBeCloseTo(77.2, 1)
    expect(useLive.getState().composing).toBe(true) // marking a spot brings the form forward
  })

  it('marks the spot that is clicked as the place of a new emergency', async () => {
    useLive.getState().applyState(makeState({ cases: [makeCase()] }))
    expect(useLive.getState().composing).toBe(false)
    show(<CityMap meta={meta} active />)
    const map = await screen.findByRole('application')
    fireEvent.click(map)
    expect(useLive.getState().pin).not.toBeNull()
    expect(useLive.getState().composing).toBe(true)
  })

  it('keeps its zoom buttons in the top right corner, clear of what sits over the map', async () => {
    useLive.getState().applyState(makeState())
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(screen.getByRole('button', { name: 'Zoom in' }).closest('.leaflet-top.leaflet-right')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Zoom out' }).closest('.leaflet-top.leaflet-right')).not.toBeNull()
  })

  it('labels where the followed ambulance is going and the nearer hospital it passed', async () => {
    busyWorld()
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(await screen.findByText('Nearest, not chosen')).toBeInTheDocument()
    expect(screen.getAllByText('Aarogya Institute').length).toBeGreaterThan(0)
    // Under the destination's name: how long until the ambulance gets there.
    const arriving = screen.getByText('arriving in 9 min')
    expect(arriving.tagName).toBe('SMALL')
    expect(arriving.parentElement).toHaveTextContent(/^Aarogya Institutearriving in 9 min$/)
    expect(screen.getByTitle('Dhanvantari General')).toBeInTheDocument()
    expect(screen.getByTitle('Ambulance for C-001')).toBeInTheDocument()
    expect(screen.getByTitle('Ambulance for C-002')).toBeInTheDocument()
  })

  it('selects a hospital or an ambulance when its marker is clicked', async () => {
    busyWorld()
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')

    fireEvent.click(screen.getByTitle('Dhanvantari General'))
    expect(useLive.getState().selectedHospitalId).toBe('H06')
    fireEvent.click(screen.getByTitle('Dhanvantari General'))
    expect(useLive.getState().selectedHospitalId).toBeNull() // a second click puts it away

    fireEvent.click(screen.getByTitle('Ambulance for C-002'))
    expect(useLive.getState().selectedCaseId).toBe('C-002')
  })

  it('stops counting down under the destination once the ambulance has arrived', async () => {
    const arrived = makeCase({ status: 'arrived', minutes_to_arrival: 17, arrived_clock: 'Tue 17:47' })
    useLive.getState().applyState(
      makeState({ cases: [arrived], hospitals: [hospital(), hospital({ id: 'H10', name: 'Shubham Family Hospital', kind: 'community', lat: 28.592, lon: 77.186 })] }),
    )
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(await screen.findByText('Aarogya Institute')).toBeInTheDocument()
    expect(screen.queryByText(/arriving in/)).not.toBeInTheDocument()
    expect(screen.queryByText('Nearest, not chosen')).not.toBeInTheDocument()
  })

  it('flags each traffic jam with a badge at its centre, and nothing else', async () => {
    busyWorld() // one jam on the road, and one hospital closed
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(await screen.findAllByText('Traffic jam')).toHaveLength(1)
  })

  it('opens on the detailed map and credits OpenStreetMap for it, and only for it', async () => {
    useLive.setState({ mapStyle: initialStore.mapStyle })
    expect(useLive.getState().mapStyle).toBe('streets')
    useLive.getState().applyState(makeState())
    const { container } = show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    await waitFor(() => expect(container.querySelector('.leaflet-control-attribution')).toHaveTextContent('OpenStreetMap'))
    expect(container.querySelector('.leaflet-bottom.leaflet-left .leaflet-control-attribution')).not.toBeNull()
    // The project's own road data is not even asked for while the detailed map is up.
    expect(mocked.roads).not.toHaveBeenCalled()
    expect(container.querySelector('.leaflet-base-roads-pane')).toBeNull()

    act(() => useLive.getState().setMapStyle('clean'))
    await waitFor(() => expect(container.querySelector('.leaflet-control-attribution')).toBeNull())
    await waitFor(() => expect(mocked.roads).toHaveBeenCalled())

    act(() => useLive.getState().setMapStyle('streets'))
    await waitFor(() => expect(container.querySelector('.leaflet-control-attribution')).toHaveTextContent('OpenStreetMap'))
  })

  it('survives being hidden behind another screen while the ambulance is rerouted', async () => {
    busyWorld()
    const { rerender } = show(<CityMap meta={meta} active={false} />)
    await screen.findByRole('application')
    const rerouted = makeCase({ destination_id: 'H06', destination_name: 'Dhanvantari General' })
    useLive.getState().applyState(makeState({ cases: [rerouted], hospitals: useLive.getState().state?.hospitals }))

    const client = new QueryClient()
    rerender(
      <QueryClientProvider client={client}>
        <div className="dispatch">
          <CityMap meta={meta} active />
        </div>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('application')).toBeInTheDocument()
  })

  it('shows where the nearest-hospital rule would have the patient, for as long as it would still be driving', async () => {
    const ghost = 'Where the nearest-hospital rule would have this patient'
    busyWorld()
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(await screen.findByTitle(ghost)).toBeInTheDocument()

    // The nearest hospital is a 4 minute drive: after that its own label tells the story.
    act(() => useLive.getState().applyFrame({ clock: { minute: 2495, label: 'Tue 17:35', running: true, speed: 1 }, ambulances: [] }))
    expect(screen.queryByTitle(ghost)).not.toBeInTheDocument()
  })

  it('draws no imaginary ambulance when the nearest hospital is the one chosen, or nothing is followed', async () => {
    const ghost = 'Where the nearest-hospital rule would have this patient'
    const baseline = { ...makeCase().baseline, nearest_id: 'H01', nearest_is_choice: true }
    useLive.getState().applyState(makeState({ cases: [makeCase({ baseline })] }))
    show(<CityMap meta={meta} active />)
    await screen.findByRole('application')
    expect(screen.queryByTitle(ghost)).not.toBeInTheDocument()
    expect(screen.queryByText('Nearest, not chosen')).not.toBeInTheDocument()

    act(() => useLive.getState().selectCase(null))
    expect(screen.queryByTitle(ghost)).not.toBeInTheDocument()
  })

  it('brings the journey of the selected ambulance into view', async () => {
    // Give the map a size, as it has in a browser, and ask for no animation so the move is immediate.
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900)
    const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }))
    try {
      // A short journey in the south-west corner, well away from the middle of the city.
      const corner = makeCase({
        origin: [28.57, 77.16],
        position: [28.57, 77.16],
        route: [
          [28.57, 77.16],
          [28.575, 77.165],
        ],
        baseline: { ...makeCase().baseline, route: [[28.57, 77.16], [28.571, 77.161]] },
      })
      useLive.getState().applyState(
        makeState({
          cases: [corner],
          hospitals: [hospital({ lat: 28.575, lon: 77.165 }), hospital({ id: 'H10', name: 'Shubham Family Hospital', lat: 28.571, lon: 77.161 })],
        }),
      )
      show(<CityMap meta={meta} active />)
      const map = await screen.findByRole('application')

      // Enter places the emergency at the centre of the view, which shows where the map is looking.
      fireEvent.keyDown(map, { key: 'Enter' })
      const centre = useLive.getState().pin
      expect(centre?.[0]).toBeGreaterThan(28.565)
      expect(centre?.[0]).toBeLessThan(28.58)
      expect(centre?.[1]).toBeGreaterThan(77.155)
      expect(centre?.[1]).toBeLessThan(77.17)
    } finally {
      width.mockRestore()
      height.mockRestore()
      vi.stubGlobal('matchMedia', undefined)
    }
  })

  it('draws the street network once the road data arrives, each road as an edge with a lighter middle', async () => {
    mocked.roads.mockResolvedValue({
      major: [
        [
          [28.59, 77.19],
          [28.61, 77.21],
        ],
      ],
      medium: [],
      minor: [],
    })
    const drawn = vi.spyOn(L.Path.prototype, 'onAdd')
    try {
      useLive.getState().applyState(makeState())
      const { container } = show(<CityMap meta={meta} active />)
      await screen.findByRole('application')
      await waitFor(() => expect(mocked.roads).toHaveBeenCalled())
      await waitFor(() => expect(container.querySelector('.leaflet-base-roads-pane canvas')).not.toBeNull())
      expect(container.querySelector('.leaflet-tile-pane img')).toBeNull() // nothing fetched from the internet

      // Three widths of road, drawn twice: all the edges first, then the middles on top.
      const lines = drawn.mock.contexts as L.Path[]
      const widths = lines.map((line) => line.options.weight ?? 0)
      expect(widths).toHaveLength(6)
      const [minorEdge, mediumEdge, majorEdge, minor, medium, major] = widths
      expect([minor, medium, major].every((width, index) => width < [minorEdge, mediumEdge, majorEdge][index])).toBe(true)
      expect(minor).toBeLessThan(medium)
      expect(medium).toBeLessThan(major)
      expect(lines.every((line) => line.options.interactive === false)).toBe(true)
    } finally {
      drawn.mockRestore()
    }
  })

  describe('given room to draw in', () => {
    let restoreSize: () => void = () => undefined

    beforeEach(() => {
      // Give the map a size, as it has in a browser.
      const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900)
      const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
      restoreSize = () => {
        width.mockRestore()
        height.mockRestore()
      }
    })

    afterEach(async () => {
      vi.useRealTimers()
      // With a size, the map really draws, and it does so on the next animation frame.
      // Let that frame pass before the map is taken down, or it would draw on nothing.
      await new Promise((resolve) => requestAnimationFrame(resolve))
      vi.stubGlobal('matchMedia', undefined)
      restoreSize()
    })

    /** Waits for the detailed map to ask for its pictures, and returns them. */
    async function tiles(container: HTMLElement): Promise<HTMLImageElement[]> {
      await screen.findByRole('application')
      await waitFor(() => expect(container.querySelectorAll('.leaflet-tile-pane img').length).toBeGreaterThan(1))
      return Array.from(container.querySelectorAll<HTMLImageElement>('.leaflet-tile-pane img'))
    }

    function showDetailedMap(): HTMLElement {
      useLive.setState({ mapStyle: 'streets' })
      useLive.getState().applyState(makeState())
      return show(<CityMap meta={meta} active />).container
    }

    it('asks OpenStreetMap for the pictures of the detailed map', async () => {
      const [first] = await tiles(showDetailedMap())
      expect(first.src).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/)
    })

    it('falls back on the built-in map, and says why, when no picture has arrived five seconds after the first one failed', async () => {
      const container = showDetailedMap()
      const [first, second] = await tiles(container)
      vi.useFakeTimers()
      fireEvent.error(first)
      act(() => {
        vi.advanceTimersByTime(3000)
      })
      fireEvent.error(second) // a later failure does not start the wait again
      act(() => {
        vi.advanceTimersByTime(1999)
      })
      expect(useLive.getState().mapStyle).toBe('streets')
      expect(useLive.getState().toasts).toEqual([])

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(useLive.getState().mapStyle).toBe('clean')
      expect(useLive.getState().toasts).toEqual([
        expect.objectContaining({
          tone: 'info',
          title: 'Showing the built-in map',
          detail: 'The detailed map needs the internet. Everything else works the same.',
        }),
      ])
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(useLive.getState().toasts).toHaveLength(1) // said once

      vi.useRealTimers()
      await waitFor(() => expect(container.querySelector('.leaflet-control-attribution')).toBeNull())
      expect(container.querySelector('.leaflet-tile-pane img')).toBeNull()
      await waitFor(() => expect(mocked.roads).toHaveBeenCalled())
    })

    it('stays on the detailed map when a picture had already arrived, whatever fails afterwards', async () => {
      const [first, second] = await tiles(showDetailedMap())
      vi.useFakeTimers()
      fireEvent.load(first)
      fireEvent.error(second) // moving the map cancels pictures on purpose
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(useLive.getState().mapStyle).toBe('streets')
      expect(useLive.getState().toasts).toEqual([])
    })

    it('forgives a failure if a picture arrives before the five seconds are up', async () => {
      const [first, second] = await tiles(showDetailedMap())
      vi.useFakeTimers()
      fireEvent.error(first)
      act(() => {
        vi.advanceTimersByTime(4000)
      })
      fireEvent.load(second)
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(useLive.getState().mapStyle).toBe('streets')
      expect(useLive.getState().toasts).toEqual([])
    })

    it('says nothing if the simple map was picked by hand while it was still waiting', async () => {
      const [first] = await tiles(showDetailedMap())
      vi.useFakeTimers()
      fireEvent.error(first)
      act(() => useLive.getState().setMapStyle('clean'))
      act(() => {
        vi.advanceTimersByTime(60_000)
      })
      expect(useLive.getState().mapStyle).toBe('clean')
      expect(useLive.getState().toasts).toEqual([])
    })

    it('shows the whole journey again when Recentre is pressed, and leaves the view alone otherwise', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }))
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds')
      try {
        busyWorld()
        show(<CityMap meta={meta} active />)
        await screen.findByRole('application')
        // Once for the whole city as the map opens, once for the journey of the ambulance being followed.
        await waitFor(() => expect(fit).toHaveBeenCalledTimes(2))

        const cases = useLive.getState().state?.cases
        const hospitals = useLive.getState().state?.hospitals
        act(() => useLive.getState().applyState(makeState({ cases, hospitals })))
        expect(fit).toHaveBeenCalledTimes(2) // the same journey: the view belongs to the user

        act(() => useLive.getState().refocusMap())
        expect(fit).toHaveBeenCalledTimes(3)
        const [shown, options] = fit.mock.lastCall ?? []
        expect(shown).toBeInstanceOf(L.LatLngBounds)
        const area = shown as L.LatLngBounds
        // Where it set off, where it is going, and the nearer hospital it passed over.
        expect(area.contains([28.59, 77.18])).toBe(true)
        expect(area.contains([28.6096, 77.2118])).toBe(true)
        expect(area.contains([28.592, 77.186])).toBe(true)
        expect(area.contains([28.58, 77.22])).toBe(false) // a hospital that is not part of this journey
        expect(options).toMatchObject({ maxZoom: 15, animate: false })

        act(() => useLive.getState().refocusMap())
        expect(fit).toHaveBeenCalledTimes(4)
      } finally {
        fit.mockRestore()
      }
    })

    it('glides to the journey, rather than jumping, for someone who has not asked for less motion', async () => {
      const fly = vi.spyOn(L.Map.prototype, 'flyToBounds').mockReturnThis()
      try {
        busyWorld()
        show(<CityMap meta={meta} active />)
        await screen.findByRole('application')
        await waitFor(() => expect(fly).toHaveBeenCalledTimes(1))
        expect(fly.mock.lastCall?.[1]).toMatchObject({ maxZoom: 15, duration: 0.8 })

        act(() => useLive.getState().refocusMap())
        expect(fly).toHaveBeenCalledTimes(2)
      } finally {
        fly.mockRestore()
      }
    })

    it('shows the whole city when Recentre is pressed with no ambulance on the road', async () => {
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds')
      try {
        useLive.getState().applyState(makeState())
        show(<CityMap meta={meta} active />)
        await screen.findByRole('application')
        await waitFor(() => expect(fit).toHaveBeenCalledTimes(1)) // the whole city, as the map opens

        act(() => useLive.getState().refocusMap())
        expect(fit).toHaveBeenCalledTimes(2)
        const [shown, options] = fit.mock.lastCall ?? []
        expect(shown).toEqual([
          [28.56, 77.15],
          [28.67, 77.27],
        ])
        expect(options).not.toHaveProperty('maxZoom')
      } finally {
        fit.mockRestore()
      }
    })
  })

  it('leaves the view alone when Recentre is pressed while the map has no size to fit into', async () => {
    const fit = vi.spyOn(L.Map.prototype, 'fitBounds')
    try {
      useLive.getState().applyState(makeState())
      show(<CityMap meta={meta} active />)
      await screen.findByRole('application')
      act(() => useLive.getState().refocusMap())
      expect(fit).not.toHaveBeenCalled()
    } finally {
      fit.mockRestore()
    }
  })
})
