import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useRoads } from '@/api/hooks'
import { api, type AmbulanceProfile } from '@/api/client'
import type { CaseOut, LatLon } from '@/api/types'
import { routeAhead } from '@/lib/geo'
import { useHospitals, useLive } from '@/store/live'

const WIDTH = 640
const HEIGHT = 300
const MARGIN = 0.22 // empty space kept around the journey, as a share of its size

interface Frame {
  south: number
  north: number
  west: number
  east: number
}

/** The area to draw: the whole journey, widened to the shape of the picture. */
function frameAround(points: readonly LatLon[]): Frame {
  const lats = points.map((point) => point[0])
  const lons = points.map((point) => point[1])
  let south = Math.min(...lats)
  let north = Math.max(...lats)
  let west = Math.min(...lons)
  let east = Math.max(...lons)
  // A degree of longitude is shorter than a degree of latitude away from the equator.
  const squash = Math.cos(((south + north) / 2) * (Math.PI / 180))
  const height = Math.max(north - south, 0.004)
  const width = Math.max((east - west) * squash, 0.004)
  const wanted = WIDTH / HEIGHT
  const tall = width / height < wanted
  const padLat = (tall ? height : width / wanted) * (0.5 + MARGIN) - height / 2
  const padLon = ((tall ? height * wanted : width) * (0.5 + MARGIN) - width / 2) / squash
  south -= Math.max(padLat, height * MARGIN)
  north += Math.max(padLat, height * MARGIN)
  west -= Math.max(padLon, (width * MARGIN) / squash)
  east += Math.max(padLon, (width * MARGIN) / squash)
  return { south, north, west, east }
}

function project(frame: Frame, [lat, lon]: LatLon): [number, number] {
  return [
    ((lon - frame.west) / (frame.east - frame.west)) * WIDTH,
    ((frame.north - lat) / (frame.north - frame.south)) * HEIGHT,
  ]
}

function pathOf(frame: Frame, line: readonly LatLon[]): string {
  return line
    .map((point, index) => {
      const [x, y] = project(frame, point)
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join('')
}

function inside(frame: Frame, [lat, lon]: LatLon): boolean {
  return lat >= frame.south && lat <= frame.north && lon >= frame.west && lon <= frame.east
}

/**
 * The crew's map: just this journey. The streets around it, the way to go, the nearest
 * hospital that was passed over, and where the ambulance is now.
 */
export function MiniMap({ item }: { item: CaseOut }) {
  const roads = useRoads()
  const hospitals = useHospitals()
  const destination = hospitals.find((hospital) => hospital.id === item.destination_id)
  const responding = item.status === 'responding'
  const position = useLive(
    useShallow((store): LatLon => {
      const ambulance = store.ambulances.find((candidate) => candidate.id === item.id)
      return ambulance ? [ambulance.lat, ambulance.lon] : item.position
    }),
  )
  const start: LatLon = responding && destination ? [destination.lat, destination.lon] : item.origin
  const end: LatLon = responding ? item.origin : destination ? [destination.lat, destination.lon] : item.position
  const showNearest = !item.baseline.nearest_is_choice && item.baseline.route.length > 1 && item.status === 'en_route'

  // The frame is fixed for a journey, so the streets are worked out once, not every frame.
  // A re-planned route adds a decision, so the count is part of what makes a journey.
  const journey = `${item.id}:${item.destination_id}:${item.status}:${item.decisions.length}`
  const frame = useMemo(
    () => frameAround([start, end, ...item.route, ...(showNearest ? item.baseline.route : [])]),
    [journey], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const streets = useMemo(() => {
    if (!roads.data) return { major: '', medium: '' }
    const visible = (lines: LatLon[][]): string =>
      lines
        .filter((line) => line.some((point) => inside(frame, point)))
        .map((line) => pathOf(frame, line))
        .join('')
    return { major: visible(roads.data.major), medium: visible(roads.data.medium) }
  }, [roads.data, frame])

  const ahead = item.status === 'en_route' || responding ? routeAhead(item.route, position) : []
  const [startX, startY] = project(frame, start)
  const [endX, endY] = project(frame, end)
  const [nowX, nowY] = project(frame, position)
  const labelLeft = endX > WIDTH - 150

  return (
    <div>
    <svg
      role="img"
      aria-label={responding ? `Ambulance route from ${destination?.name ?? 'nearby hospital'} to the patient` : `Route from the patient to ${item.destination_name}`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="block aspect-[32/15] w-full rounded-[1rem] bg-[var(--map-bg)]"
    >
      <path d={streets.medium} fill="none" stroke="var(--road-medium)" strokeWidth="1.6" />
      <path d={streets.major} fill="none" stroke="var(--road-major)" strokeWidth="2.6" />
      {showNearest && (
        <path d={pathOf(frame, item.baseline.route)} fill="none" stroke="var(--ink-3)" strokeWidth="2.5" strokeDasharray="3 8" strokeLinecap="round" />
      )}
      {ahead.length > 1 && (
        <>
          <path d={pathOf(frame, ahead)} fill="none" stroke="var(--route-casing)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
          <path d={pathOf(frame, ahead)} fill="none" stroke="var(--route)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}

      <circle cx={startX} cy={startY} r="6" fill="var(--surface)" stroke="var(--sign)" strokeWidth="3.5" />

      <g transform={`translate(${endX} ${endY})`}>
        <rect x="-11" y="-11" width="22" height="22" rx="6" fill="var(--sign)" stroke="#fff" strokeWidth="2" />
        <path d="M0 -5.5v11M-5.5 0h11" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <text
          x={labelLeft ? -18 : 18}
          y="4.5"
          textAnchor={labelLeft ? 'end' : 'start'}
          fontSize="13"
          fontWeight="700"
          fill="var(--ink)"
          stroke="var(--map-bg)"
          strokeWidth="4"
          paintOrder="stroke"
        >
          {item.destination_name}
        </text>
      </g>

      {(item.status === 'en_route' || responding) && (
        <g transform={`translate(${nowX} ${nowY})`}>
          <circle r="13" fill="var(--route)" opacity="0.22" />
          <circle r="7.5" fill="var(--route)" stroke="#fff" strokeWidth="3" />
        </g>
      )}
    </svg>
    <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-xs text-ink-2">
      <span className="font-semibold">Current ambulance location</span>
      <span aria-live="polite" className="font-mono">{position[0].toFixed(5)}, {position[1].toFixed(5)}</span>
    </div>
    </div>
  )
}

/** Idle view for an ambulance account, centered on the vehicle's registered hospital. */
export function IdleAmbulanceMap() {
  const roads = useRoads()
  const hospitals = useHospitals()
  const [profile, setProfile] = useState<AmbulanceProfile | null>(null)
  useEffect(() => {
    void api.ambulanceProfile().then(setProfile).catch(() => setProfile(null))
  }, [])
  const hospital = hospitals.find((item) => item.id === profile?.hospital_id)
  const location: LatLon | null = hospital
    ? [hospital.lat, hospital.lon]
    : profile?.hospital_latitude != null && profile.hospital_longitude != null
      ? [profile.hospital_latitude, profile.hospital_longitude]
      : null
  const frame = useMemo(() => location ? frameAround([location, location]) : null, [location?.[0], location?.[1]])
  const streets = useMemo(() => {
    if (!roads.data || !frame) return { major: '', medium: '' }
    const visible = (lines: LatLon[][]): string => lines
      .filter((line) => line.some((point) => inside(frame, point)))
      .map((line) => pathOf(frame, line))
      .join('')
    return { major: visible(roads.data.major), medium: visible(roads.data.medium) }
  }, [roads.data, frame])

  if (!location || !frame) return <div className="flex aspect-[32/15] items-center justify-center rounded-[1rem] bg-[var(--map-bg)] text-sm text-ink-2">Loading ambulance hospital location…</div>
  const [x, y] = project(frame, location)
  const name = hospital?.name ?? profile?.hospital_name ?? 'Assigned hospital'
  return <div>
    <svg role="img" aria-label={`Ambulance stationed at ${name}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block aspect-[32/15] w-full rounded-[1rem] bg-[var(--map-bg)]">
      <path d={streets.medium} fill="none" stroke="var(--road-medium)" strokeWidth="1.6" />
      <path d={streets.major} fill="none" stroke="var(--road-major)" strokeWidth="2.6" />
      <circle cx={x} cy={y} r="15" fill="var(--route)" opacity="0.2" />
      <circle cx={x} cy={y} r="8" fill="var(--route)" stroke="#fff" strokeWidth="3" />
      <text x={x + 15} y={y - 14} fontSize="14" fontWeight="700" fill="var(--ink)" stroke="var(--map-bg)" strokeWidth="4" paintOrder="stroke">{name}</text>
    </svg>
    <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-xs text-ink-2">
      <span className="font-semibold">Current ambulance location · {name}</span>
      <span className="font-mono">{location[0].toFixed(5)}, {location[1].toFixed(5)}</span>
    </div>
  </div>
}
