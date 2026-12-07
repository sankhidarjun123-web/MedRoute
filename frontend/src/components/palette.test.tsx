/** Search (Ctrl+K): one box that jumps to a screen, a hospital, an ambulance or an action. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CommandPalette } from './CommandPalette'
import { api } from '@/api/client'
import { useLive } from '@/store/live'
import { hospital, makeCase, makeState } from '@/test/fixtures'

vi.mock('@/api/client', async (original) => {
  const actual = await original<typeof import('@/api/client')>()
  return { ...actual, api: { ...actual.api, startDemo: vi.fn(), setClock: vi.fn() } }
})

const mocked = vi.mocked(api)
const initialStore = useLive.getState()

function searchBox(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Search screens, hospitals, ambulances and actions' })
}

function options(): HTMLElement[] {
  return screen.queryAllByRole('option')
}

function selected(): HTMLElement {
  return screen.getByRole('option', { selected: true })
}

/** Opens search the way the header's button does. */
async function openSearch(): Promise<void> {
  render(<CommandPalette />)
  await userEvent.keyboard('{Control>}k{/Control}')
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  useLive.setState({ ...initialStore, welcomeOpen: false }, true)
  const state = makeState({
    cases: [makeCase()],
    hospitals: [hospital(), hospital({ id: 'H06', name: 'Dhanvantari General', accepting: false })],
  })
  useLive.setState({ state, clock: state.clock, selectedCaseId: null })
})

describe('opening and closing search', () => {
  it('stays out of the way until asked for', () => {
    render(<CommandPalette />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens with Ctrl+K from anywhere, ready to type in, and closes with the same keys', async () => {
    await openSearch()
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
    expect(searchBox()).toHaveFocus()
    expect(searchBox()).toHaveValue('')
    expect(searchBox()).toHaveAttribute('aria-autocomplete', 'list')

    await userEvent.keyboard('{Control>}K{/Control}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useLive.getState().paletteOpen).toBe(false)
  })

  it('opens with the Command key too, but not with a plain K', async () => {
    render(<CommandPalette />)
    await userEvent.keyboard('k')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.keyboard('{Meta>}k{/Meta}')
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
  })

  it('opens when the store says so, as the header button does', () => {
    useLive.setState({ paletteOpen: true })
    render(<CommandPalette />)
    expect(searchBox()).toHaveFocus()
  })

  it('closes with Escape without doing anything', async () => {
    await openSearch()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useLive.getState().view).toBe('dispatch')
  })

  it('closes when the dimmed page behind it is pressed, but not when the box itself is', async () => {
    await openSearch()
    const dialog = screen.getByRole('dialog', { name: 'Search' })
    fireEvent.pointerDown(dialog)
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()
    fireEvent.pointerDown(dialog.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('starts empty again each time it is opened', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'results')
    await userEvent.keyboard('{Escape}')
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(searchBox()).toHaveValue('')
    expect(options().length).toBeGreaterThan(1)
  })

  it('stops listening for Ctrl+K once it has left the page', async () => {
    const { unmount } = render(<CommandPalette />)
    unmount()
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(useLive.getState().paletteOpen).toBe(false)
  })
})

describe('what search lists', () => {
  it('opens on the screens and the first actions, nine at most, each with its group', async () => {
    await openSearch()
    const list = within(screen.getByRole('listbox', { name: 'Results' }))
    expect(list.getAllByRole('option')).toHaveLength(9)
    expect(list.getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringMatching(/^Dispatch.*, in Go to$/),
      expect.stringMatching(/^Ambulance.*, in Go to$/),
      expect.stringMatching(/^Hospital desk.*, in Go to$/),
      expect.stringMatching(/^All hospitals.*, in Go to$/),
      expect.stringMatching(/^Results.*, in Go to$/),
      expect.stringMatching(/^History.*, in Go to$/),
      expect.stringMatching(/^Run the guided demo.*, in Do$/),
      expect.stringMatching(/^Pause the simulation.*, in Do$/),
      expect.stringMatching(/^Switch to the dark theme.*, in Do$/),
    ])
  })

  it('narrows as you type, matching every word in any order, whatever the capitals', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'DESK hospital')
    expect(options().map((option) => option.textContent)).toEqual([
      expect.stringMatching(/^Hospital desk/),
      expect.stringMatching(/^Aarogya Institute.*Open its desk.*, in Hospitals$/),
      expect.stringMatching(/^Dhanvantari General.*Not accepting ambulances\. Open its desk.*, in Hospitals$/),
    ])
  })

  it('finds an ambulance by its case number or where it is heading', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'c-001')
    expect(options()).toHaveLength(1)
    expect(options()[0]).toHaveTextContent(/^C-001, suspected heart attackHeading to Aarogya Institute, in Ambulances$/)
  })

  it('finds everything of one kind by the name of its group', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'hospitals')
    expect(options().some((option) => /Dhanvantari General/.test(option.textContent ?? ''))).toBe(true)
  })

  it('says so, and suggests what to try, when nothing matches', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'zebra')
    expect(options()).toHaveLength(0)
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches “zebra”. Try a hospital name or a screen such as “Results”.')
    expect(searchBox()).not.toHaveAttribute('aria-activedescendant')

    // Enter and the arrows have nothing to act on; search stays open.
    await userEvent.keyboard('{ArrowDown}{ArrowUp}{Enter}')
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument()

    await userEvent.clear(searchBox())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(options()).toHaveLength(9)
  })
})

describe('choosing with the keyboard', () => {
  it('starts on the first result and tells screen readers which one is current', async () => {
    await openSearch()
    expect(selected()).toHaveTextContent(/^Dispatch/)
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1)
    expect(searchBox()).toHaveAttribute('aria-activedescendant', selected().id)
    expect(searchBox()).toHaveAttribute('aria-controls', screen.getByRole('listbox').id)
  })

  it('moves down and up with the arrow keys, wrapping at both ends', async () => {
    await openSearch()
    await userEvent.keyboard('{ArrowDown}')
    expect(selected()).toHaveTextContent(/^Ambulance/)
    expect(searchBox()).toHaveAttribute('aria-activedescendant', selected().id)
    expect(searchBox()).toHaveFocus() // focus never leaves the box

    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(selected()).toHaveTextContent(/^Switch to the dark theme/) // from the first, up wraps to the last
    await userEvent.keyboard('{ArrowDown}')
    expect(selected()).toHaveTextContent(/^Dispatch/)
  })

  it('opens the current result with Enter and closes', async () => {
    await openSearch()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(useLive.getState().view).toBe('desk')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('goes back to the first result whenever the search changes', async () => {
    await openSearch()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    await userEvent.type(searchBox(), 'h')
    expect(selected()).toBe(options()[0])
  })

  it('keeps a result current when the list shrinks under it', async () => {
    await openSearch()
    await userEvent.type(searchBox(), 'desk')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(selected()).toHaveTextContent(/^Dhanvantari General/)
    // The hospital list changes while search is open: one result is left.
    act(() => useLive.getState().applyState(makeState({ hospitals: [] })))
    expect(options()).toHaveLength(1)
    expect(selected()).toHaveTextContent(/^Hospital desk/)
  })
})

describe('choosing with the mouse', () => {
  it('makes the result under the pointer current, and opens it on a click', async () => {
    await openSearch()
    const history = screen.getByRole('option', { name: /^History/ })
    fireEvent.pointerMove(history)
    expect(history).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(history)
    expect(useLive.getState().view).toBe('log')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('what each result does', () => {
  async function choose(words: string): Promise<void> {
    await openSearch()
    await userEvent.type(searchBox(), `${words}{Enter}`)
  }

  it('jumps to a screen', async () => {
    await choose('results')
    expect(useLive.getState().view).toBe('evidence')
  })

  it('opens the desk of a hospital', async () => {
    await choose('dhanvantari')
    expect(useLive.getState()).toMatchObject({ view: 'desk', deskHospitalId: 'H06' })
  })

  it('shows an ambulance on the dispatch screen', async () => {
    useLive.setState({ view: 'log' })
    await choose('c-001')
    expect(useLive.getState()).toMatchObject({ view: 'dispatch', selectedCaseId: 'C-001' })
  })

  it('runs the guided demo on the dispatch screen', async () => {
    mocked.startDemo.mockResolvedValue(makeCase())
    useLive.setState({ view: 'log' })
    await choose('guided demo')
    expect(mocked.startDemo).toHaveBeenCalledTimes(1)
    expect(useLive.getState().view).toBe('dispatch')
  })

  it('pauses a running simulation, and offers to resume a paused one', async () => {
    mocked.setClock.mockImplementation(() => Promise.resolve(makeState()))
    await choose('pause')
    expect(mocked.setClock).toHaveBeenLastCalledWith({ running: false })

    useLive.setState({ clock: { minute: 2490, label: 'Tue 17:30', running: false, speed: 0.25 } })
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(searchBox(), 'clock')
    expect(selected()).toHaveTextContent(/^Resume the simulation/)
    await userEvent.keyboard('{Enter}')
    expect(mocked.setClock).toHaveBeenLastCalledWith({ running: true })
  })

  it('switches the theme, naming the one it will switch to', async () => {
    await choose('theme')
    expect(useLive.getState().theme).toBe('dark')
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.type(searchBox(), 'theme')
    expect(selected()).toHaveTextContent(/^Switch to the light theme/)
    await userEvent.keyboard('{Enter}')
    expect(useLive.getState().theme).toBe('light')
  })

  it('opens the assistant', async () => {
    await choose('ask a question')
    expect(useLive.getState().assistantOpen).toBe(true)
  })

  it('brings back the explanation of how it works', async () => {
    await choose('how it works')
    expect(useLive.getState().welcomeOpen).toBe(true)
  })

  it('reports an action that fails as a notification', async () => {
    mocked.startDemo.mockRejectedValue(new Error('The server is not answering.'))
    await choose('guided demo')
    await waitFor(() => expect(useLive.getState().toasts).toHaveLength(1))
    expect(useLive.getState().toasts[0]).toMatchObject({ tone: 'error', detail: 'The server is not answering.' })
  })
})
