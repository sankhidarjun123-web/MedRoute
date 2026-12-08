/** The layers of the map. Each one reads only the part of the live state it draws. */
import L from 'leaflet'
import { Fragment, useMemo, useState } from 'react'
import { Circle, CircleMarker, Marker, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import { useShallow } from 'zustand/react/shallow'

import { ambulanceIcon, ghostIcon, hospitalIcon, jamIcon, labelOffset, originIcon, pinIcon } from './markers'
import { useRoads } from '@/api/hooks'
import type { HospitalOut, LatLon } from '@/api/types'
import { COLORS, tokenColor } from '@/lib/colors'
import { minutes, percent, plural } from '@/lib/format'
import { routeAhead } from '@/lib/geo'
import { ghostPlan, ghostPosition, ghostStage } from '@/lib/race'
import { useCases, useElapsed, useHospitals, useIncidents, useLive, useSelectedCase } from '@/store/live'

const ROUTE_GLOW = { color: COLORS.route, weight: 18, opacity: 0.16 }
const ROUTE_CASING = { color: 'var(--route-casing)', weight: 10, opacity: 0.95 }
const ROUTE_LINE = { color: COLORS.route, weight: 5.5, opacity: 1 }
const ROUTE_FLOW = { color: '#ffffff', weight: 1.6, opacity: 0.9, className: 'route-flow' }
const NOT_TAKEN = { color: COLORS.ink2, weight: 3, opacity: 0.75, dashArray: '3 9' }
const OTHER_ROUTE = { color: COLORS.ink3, weight: 3, opacity: 0.6, dashArray: '2 8' }
// Shared, so the map library sees the same object each frame and leaves the style alone.
const OTHER_AMBULANCE = { color: COLORS.surface, weight: 1.5, fillColor: COLORS.ink2, fillOpacity: 0.95 }
const ROADS_PANE = 'base-roads'

/**
 * The base map: every street in the city, drawn from the project's own road data.
 *
 * Nothing here comes from the internet, so the map always appears, including in a
 * lecture hall with no connection. It is drawn on a canvas, which copes easily with
 * the tens of thousands of line segments involved. Each road is drawn twice, a darker
 * edge under a lighter middle, which is what makes a line read as a street.
 */
export function BaseRoads() {
  const roads = useRoads()
  const theme = useLive((store) => store.theme)
  const map = useMap()
  const [zoom, setZoom] = useState(() => map.getZoom())
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) })

  const renderer = useMemo(() => {
    const pane = map.getPane(ROADS_PANE) ?? map.createPane(ROADS_PANE)
    pane.style.zIndex = '250' // above map tiles, below routes and markers
    pane.style.pointerEvents = 'none'
    return L.canvas({ pane: ROADS_PANE, padding: 0.4 })
  }, [map])

  // A canvas cannot read design tokens by itself, so the colours are looked up here,
  // again whenever the theme changes.
  const styles = useMemo(() => {
    const widen = zoom >= 15 ? 1.7 : zoom >= 14 ? 1.3 : 1
    void theme
    const edge = tokenColor('--road-casing')
    const middle = tokenColor('--road-fill')
    return {
      minorEdge: { color: edge, weight: 2.4 * widen, opacity: 1 },
      mediumEdge: { color: edge, weight: 3.8 * widen, opacity: 1 },
      majorEdge: { color: tokenColor('--road-major-casing'), weight: 5.6 * widen, opacity: 1 },
      minor: { color: middle, weight: 1.3 * widen, opacity: 1 },
      medium: { color: middle, weight: 2.5 * widen, opacity: 1 },
      major: { color: tokenColor('--road-major-fill'), weight: 3.8 * widen, opacity: 1 },
    }
  }, [theme, zoom])

  if (!roads.data) return null
  return (
    <>
      <Polyline positions={roads.data.minor} pathOptions={styles.minorEdge} renderer={renderer} interactive={false} />
      <Polyline positions={roads.data.medium} pathOptions={styles.mediumEdge} renderer={renderer} interactive={false} />
      <Polyline positions={roads.data.major} pathOptions={styles.majorEdge} renderer={renderer} interactive={false} />
      <Polyline positions={roads.data.minor} pathOptions={styles.minor} renderer={renderer} interactive={false} />
      <Polyline positions={roads.data.medium} pathOptions={styles.medium} renderer={renderer} interactive={false} />
      <Polyline positions={roads.data.major} pathOptions={styles.major} renderer={renderer} interactive={false} />
    </>
  )
}

function HospitalTip({ hospital }: { hospital: HospitalOut }) {
  return (
    <Tooltip className="plain" direction="top" opacity={1}>
      <strong className="block">{hospital.name}</strong>
      {hospital.accepting ? (
        <>
          <span className="block">
            Load {percent(hospital.load)}, {hospital.waiting} waiting
          </span>
          <span className="block">
            {hospital.icu_beds_available > 0 ? `ICU: ${hospital.icu_free} of ${hospital.icu_beds_available} in service free` : 'No ICU beds in service'}
            {hospital.inbound > 0 && `, ${plural(hospital.inbound, 'ambulance')} inbound`}
          </span>
        </>
      ) : (
        <span className="block">Not accepting ambulances</span>
      )}
    </Tooltip>
  )
}

export function HospitalLayer() {
  const hospitals = useHospitals()
  const selectedId = useLive((store) => store.selectedHospitalId)
  const selectHospital = useLive((store) => store.selectHospital)
  const followed = useSelectedCase()
  const moving = followed?.status === 'en_route'
  const destinationId = followed?.destination_id ?? null
  // The nearest hospital, when the ambulance is on its way somewhere else instead.
  const passedOverId =
    moving && followed && followed.baseline.nearest_id !== destinationId ? followed.baseline.nearest_id : null

  return (
    <>
      {hospitals.map((hospital) => (
        <HospitalMarker
          key={hospital.id}
          hospital={hospital}
          destination={hospital.id === destinationId}
          eta={moving && hospital.id === destinationId ? (followed?.eta_min ?? null) : null}
          passedOver={hospital.id === passedOverId}
          selected={hospital.id === selectedId}
          onSelect={() => selectHospital(hospital.id === selectedId ? null : hospital.id)}
        />
      ))}
    </>
  )
}

interface HospitalMarkerProps {
  hospital: HospitalOut
  destination: boolean
  /** Minutes until the followed ambulance gets here, when this is where it is going. */
  eta: number | null
  passedOver: boolean
  selected: boolean
  onSelect: () => void
}

function HospitalMarker({ hospital, destination, eta, passedOver, selected, onSelect }: HospitalMarkerProps) {
  // Rebuild the icon only when something it shows has visibly changed.
  const loadStep = Math.round(hospital.load * 20)
  const icon = useMemo(
    () =>
      hospitalIcon({
        kind: hospital.kind,
        load: loadStep / 20,
        accepting: hospital.accepting,
        destination,
        passedOver,
        selected,
      }),
    [hospital.kind, loadStep, hospital.accepting, destination, passedOver, selected],
  )
  return (
    <Marker
      position={[hospital.lat, hospital.lon]}
      icon={icon}
      zIndexOffset={destination ? 600 : 300}
      title={hospital.name}
      alt={hospital.name}
      keyboard
      eventHandlers={{ click: onSelect }}
    >
      {destination || passedOver ? (
        <Tooltip key="label" className="label" direction="bottom" offset={labelOffset(hospital.kind)} opacity={1} permanent>
          {destination ? hospital.name : 'Nearest, not chosen'}
          {destination && eta !== null && <small>arriving in {minutes(eta)}</small>}
        </Tooltip>
      ) : (
        <HospitalTip hospital={hospital} />
      )}
    </Marker>
  )
}

export function IncidentLayer() {
  const incidents = useIncidents()
  const jam = useMemo(() => jamIcon(), [])
  return (
    <>
      {incidents
        .filter((incident) => incident.kind === 'traffic_jam' && incident.lat !== null && incident.lon !== null)
        .map((incident) => (
          <Circle
            key={incident.id}
            center={[incident.lat as number, incident.lon as number]}
            radius={incident.radius_m ?? 400}
            pathOptions={{ color: COLORS.danger, weight: 2, dashArray: '6 6', fillColor: COLORS.danger, fillOpacity: 0.16 }}
          >
            <Marker position={[incident.lat as number, incident.lon as number]} icon={jam} interactive={false} keyboard={false} />
            <Tooltip className="plain" direction="top" opacity={1} sticky>
              <strong className="block">{incident.label}</strong>
              {incident.minutes_left !== null && <span>Clears in about {incident.minutes_left} min</span>}
            </Tooltip>
          </Circle>
        ))}
    </>
  )
}

/** The routes of every case on the road; the selected one is drawn as a bright road. */
export function RouteLayer() {
  const cases = useCases()
  const selectedId = useLive((store) => store.selectedCaseId)
  // The ambulance's position updates several times a second; follow it for the selected case.
  const position = useLive(
    useShallow((store): LatLon | null => {
      const ambulance = store.ambulances.find((item) => item.id === store.selectedCaseId)
      return ambulance ? [ambulance.lat, ambulance.lon] : null
    }),
  )
  const originMarker = useMemo(() => originIcon(), [])
  const moving = cases.filter((item) => (item.status === 'en_route' || item.status === 'responding') && item.route.length > 1)

  return (
    <>
      {moving
        .filter((item) => item.id !== selectedId)
        .map((item) => (
          <Polyline key={item.id} positions={item.route} pathOptions={OTHER_ROUTE} interactive={false} />
        ))}
      {moving
        .filter((item) => item.id === selectedId)
        .map((item) => {
          const ahead = routeAhead(item.route, position ?? item.position)
          const notTaken = item.baseline.route
          return (
            // Keyed by destination so a reroute draws a fresh line.
            <Fragment key={`${item.id}-${item.destination_id}`}>
              {/* The road not taken: the way to the nearest hospital. */}
              {item.status === 'en_route' && notTaken.length > 1 && item.baseline.nearest_id !== item.destination_id && (
                <Polyline positions={notTaken} pathOptions={NOT_TAKEN} interactive={false} />
              )}
              <Polyline positions={ahead} pathOptions={ROUTE_GLOW} interactive={false} />
              <Polyline positions={ahead} pathOptions={ROUTE_CASING} interactive={false} />
              <Polyline positions={ahead} pathOptions={ROUTE_LINE} interactive={false} />
              <Polyline positions={ahead} pathOptions={ROUTE_FLOW} interactive={false} />
              <Marker position={item.origin} icon={originMarker} interactive={false} keyboard={false} />
            </Fragment>
          )
        })}
    </>
  )
}

export function AmbulanceLayer() {
  const ambulances = useLive((store) => store.ambulances)
  const selectedId = useLive((store) => store.selectedCaseId)
  const selectCase = useLive((store) => store.selectCase)

  return (
    <>
      {ambulances
        .filter((ambulance) => ambulance.kind === 'background')
        .map((ambulance) => (
          <CircleMarker
            key={ambulance.id}
            center={[ambulance.lat, ambulance.lon]}
            radius={4.5}
            interactive={false}
            pathOptions={OTHER_AMBULANCE}
          />
        ))}
      {ambulances
        .filter((ambulance) => ambulance.kind === 'case')
        .map((ambulance) => (
          <CaseAmbulance
            key={ambulance.id}
            id={ambulance.id}
            acuity={ambulance.acuity}
            position={[ambulance.lat, ambulance.lon]}
            selected={ambulance.id === selectedId}
            onSelect={() => selectCase(ambulance.id)}
          />
        ))}
    </>
  )
}

interface CaseAmbulanceProps {
  id: string
  acuity: number
  position: LatLon
  selected: boolean
  onSelect: () => void
}

function CaseAmbulance({ id, acuity, position, selected, onSelect }: CaseAmbulanceProps) {
  const route = useCases().find((item) => item.id === id)?.route ?? []
  const ahead = route.length > 1 ? routeAhead(route, position) : []
  let heading = 0
  if (ahead.length > 1) {
    const [lat1, lon1] = ahead[0]
    const [lat2, lon2] = ahead[1]
    const toRad = Math.PI / 180
    const y = Math.sin((lon2 - lon1) * toRad) * Math.cos(lat2 * toRad)
    const x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
      Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lon2 - lon1) * toRad)
    // The ambulance drawing faces east; geographic bearings are measured clockwise from north.
    heading = Math.atan2(y, x) / toRad - 90
  }
  const icon = useMemo(() => ambulanceIcon(id, acuity, selected, heading), [id, acuity, selected, heading])
  // The position changes several times a second; the click handler should not be re-bound each time.
  const handlers = useMemo(() => ({ click: onSelect }), [id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Marker
      position={position}
      icon={icon}
      zIndexOffset={selected ? 1000 : 800}
      title={`Ambulance for ${id}`}
      alt={`Ambulance for ${id}`}
      eventHandlers={handlers}
    />
  )
}

/**
 * The ambulance that never was: where this patient would be right now under the rule
 * "drive to the nearest hospital". It follows the dashed road not taken.
 */
export function GhostLayer() {
  const item = useSelectedCase()
  const elapsed = useElapsed(item?.created_minute ?? 0)
  const icon = useMemo(() => ghostIcon(), [])
  if (!item || item.baseline.nearest_is_choice) return null
  const position = ghostPosition(item.baseline, elapsed)
  if (!position) return null
  const stage = ghostStage(ghostPlan(item.baseline), elapsed)
  if (stage !== 'driving') return null // once it arrives, the hospital's own label tells the story
  return (
    <Marker
      position={position}
      icon={icon}
      zIndexOffset={700}
      interactive={false}
      keyboard={false}
      title="Where the nearest-hospital rule would have this patient"
      alt="Where the nearest-hospital rule would have this patient"
    />
  )
}

export function PinLayer() {
  const pin = useLive((store) => store.pin)
  const icon = useMemo(() => pinIcon(), [])
  if (!pin) return null
  return <Marker position={pin} icon={icon} zIndexOffset={900} interactive={false} keyboard={false} />
}
