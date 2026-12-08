/** The app's screens: one list that the side menu, the page header and search all read. */
import { Ambulance, ChartNoAxesColumn, History, Hospital, Network, Radio, SlidersHorizontal, type LucideIcon } from 'lucide-react'

import type { View } from '@/store/live'

export interface Screen {
  id: View
  /** The name in the side menu. */
  label: string
  /** A shorter name for the narrow rail and the phone tab bar. */
  short: string
  /** One line under the page title saying what the screen is for. */
  subtitle: string
  icon: LucideIcon
  group: 'Live' | 'Proof'
}

export const SCREENS: readonly Screen[] = [
  {
    id: 'dispatch',
    label: 'Dispatch',
    short: 'Dispatch',
    subtitle: 'Send an ambulance to the hospital that starts the right care soonest.',
    icon: Radio,
    group: 'Live',
  },
  {
    id: 'crew',
    label: 'Ambulance',
    short: 'Crew',
    subtitle: 'What the crew sees: where to go, why, and what the hospital has been told.',
    icon: Ambulance,
    group: 'Live',
  },
  {
    id: 'desk',
    label: 'Hospital desk',
    short: 'Desk',
    subtitle: 'What one hospital sees: who is on the way, and what it can report back.',
    icon: Hospital,
    group: 'Live',
  },
  {
    id: 'resources',
    label: 'Hospital management',
    short: 'Manage',
    subtitle: 'Update ICU beds in service and hospital capabilities.',
    icon: SlidersHorizontal,
    group: 'Live',
  },
  {
    id: 'hospitals',
    label: 'All hospitals',
    short: 'Network',
    subtitle: 'Every emergency department in the city, live.',
    icon: Network,
    group: 'Live',
  },
  {
    id: 'evidence',
    label: 'Results',
    short: 'Results',
    subtitle: 'How MedRoute compares with simpler rules over thousands of simulated emergencies.',
    icon: ChartNoAxesColumn,
    group: 'Proof',
  },
  {
    id: 'log',
    label: 'History',
    short: 'History',
    subtitle: 'Every decision the system has made, kept for review.',
    icon: History,
    group: 'Proof',
  },
]

export function screenFor(view: View): Screen {
  return SCREENS.find((screen) => screen.id === view) ?? SCREENS[0]
}
