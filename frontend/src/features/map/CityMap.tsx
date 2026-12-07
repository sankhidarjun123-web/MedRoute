import L, { type FitBoundsOptions, type LatLngBoundsExpression } from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { AttributionControl, MapContainer, TileLayer, ZoomControl, useMap, useMapEvents } from 'react-leaflet'

import { AmbulanceLayer, BaseRoads, GhostLayer, HospitalLayer, IncidentLayer, PinLayer, RouteLayer } from './layers'
import type { MetaOut } from '@/api/types'
import { useLive, useSelectedCase } from '@/store/live'

interface CityMapProps {
  meta: MetaOut
  /** False while another screen is showing; the map is kept alive underneath. */
  active: boolean
}

// The detailed map: street names, parks and water, from OpenStreetMap. It needs an
// internet connection. Without one the map falls back, by itself, to the one drawn from
// the project's own road data, so the app never shows a blank map.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
// How far past the city's edge the map may be moved. Generous, so a hospital near the edge
// can still be shown clear of the controls that sit over the map's own edges.
const BOUNDS_PADDING = 0.09

/** Places the new-emergency pin where the map is clicked, or with Enter from the keyboard. */
function ClickToPin() {
  const setPin = useLive((store) => store.setPin)
  const map = useMap()
  useEffect(() => {
    const container = map.getContainer()
    container.setAttribute('role', 'application')
    container.setAttribute(
      'aria-label',
      'Map of the city. Arrow keys move it. Press Enter to place the emergency at the centre of the view.',
    )
    // The mouse is not the only way to choose a location.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' || event.target !== container) return
      const centre = map.getCenter()
      setPin([centre.lat, centre.lng])
    }
    container.addEventListener('keydown', onKey)
    return () => container.removeEventListener('keydown', onKey)
  }, [map, setPin])
  useMapEvents({
    click: (event) => setPin([event.latlng.lat, event.latlng.lng]),
    // Ambulances glide between updates; that glide must pause while the map is dragged.
    dragstart: () => map.getContainer().classList.add('is-dragging'),
    dragend: () => map.getContainer().classList.remove('is-dragging'),
  })
  return null
}

/**
 * The detailed map. If its very first pictures cannot be fetched there is no internet,
 * so the built-in map takes over and a notice says why.
 */
function StreetTiles() {
  const loaded = useRef(false)
  const waiting = useRef<number | null>(null)
  useEffect(() => () => window.clearTimeout(waiting.current ?? undefined), [])
  const handlers = useMemo(
    () => ({
      tileload: () => {
        loaded.current = true
      },
      // One failed picture proves nothing (moving the map cancels pictures on purpose).
      // Only if none at all has arrived a few seconds later is the connection given up on.
      tileerror: () => {
        if (loaded.current || waiting.current !== null) return
        waiting.current = window.setTimeout(giveUpIfNothingLoaded, GIVE_UP_AFTER_MS, loaded)
      },
    }),
    [],
  )
  return (
    <>
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} eventHandlers={handlers} />
      {/* The map's props are read once, so the credit is its own piece that comes and goes. */}
      <AttributionControl position="bottomleft" prefix={false} />
    </>
  )
}

const GIVE_UP_AFTER_MS = 5000

function giveUpIfNothingLoaded(loaded: { current: boolean }): void {
  const store = useLive.getState()
  if (loaded.current || store.mapStyle !== 'streets') return
  store.setMapStyle('clean')
  store.notify({
    tone: 'info',
    title: 'Showing the built-in map',
    detail: 'The detailed map needs the internet. Everything else works the same.',
  })
}

/** Room left at each side of a journey for the labels under the hospitals at its ends. */
const LABEL_ROOM = 64

/**
 * The padding that keeps a fitted area clear of what sits on top of the map: the demo's
 * caption along the top, the dock along the bottom, and the labels round the markers.
 */
function visibleArea(sideRoom = 0): FitBoundsOptions {
  return {
    paddingTopLeft: [24 + sideRoom, sideRoom > 0 ? 124 : 28],
    paddingBottomRight: [24 + sideRoom, sideRoom > 0 ? 116 : 64],
  }
}

function prefersStillness(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** Starts with the whole city in view. */
function FitCity({ bounds }: { bounds: LatLngBoundsExpression }) {
  const map = useMap()
  useEffect(() => {
    if (map.getSize().x === 0) return // not on screen yet: nothing to fit into
    map.fitBounds(bounds, { ...visibleArea(), animate: false })
    // Only when the map first appears: after that the view belongs to the user.
  }, [map]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/**
 * Brings the selected ambulance's whole journey into view: where it started, where it
 * is going and the nearest hospital it passed over. It moves the map only when a
 * different ambulance is selected or its destination changes, never while you explore.
 * While another screen is showing, the map has no size to work with, so the move waits
 * until the map is back.
 */
function FollowCase({ active, city }: { active: boolean; city: LatLngBoundsExpression }) {
  const map = useMap()
  const item = useSelectedCase()
  const focus = useLive((store) => store.mapFocus)
  const lastFocus = useRef(focus)
  const generation = useLive((store) => store.state?.generation ?? 0)
  // Case numbers start again after "Start over", so the generation is part of the key.
  const journey =
    item && (item.status === 'en_route' || item.status === 'responding') ? `${generation}:${item.id}:${item.destination_id}:${item.status}` : null
  const shown = useRef<string | null>(null)
  useEffect(() => {
    // The recentre button: show the journey again, or the whole city if there is none.
    if (focus !== lastFocus.current) {
      lastFocus.current = focus
      shown.current = null
      if (!journey && map.getSize().x > 0) map.fitBounds(city, visibleArea())
    }
    if (!journey) {
      shown.current = null // so coming back to a journey shows it again
      return
    }
    if (!active || journey === shown.current || map.getSize().x === 0) return
    shown.current = journey
    const store = useLive.getState()
    const followed = store.state?.cases.find((candidate) => candidate.id === store.selectedCaseId)
    if (!followed) return
    // A route ends at the road outside a hospital, a little short of the hospital's own
    // marker, so the two hospitals are added to what must stay in view.
    const ends = (store.state?.hospitals ?? [])
      .filter((hospital) => hospital.id === followed.destination_id || hospital.id === followed.baseline.nearest_id)
      .map((hospital): [number, number] => [hospital.lat, hospital.lon])
    const points = [followed.origin, ...followed.route, ...followed.baseline.route, ...ends]
    if (points.length < 2) return
    // Selecting a case also changes what is around the map, and so the map's size. The
    // map only learns its new size a moment later, so it is told now, before fitting.
    map.invalidateSize({ animate: false })
    const options = { ...visibleArea(LABEL_ROOM), maxZoom: 15 }
    if (prefersStillness()) map.fitBounds(L.latLngBounds(points), { ...options, animate: false })
    else map.flyToBounds(L.latLngBounds(points), { ...options, duration: 0.8 })
  }, [journey, map, active, focus]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** Leaflet needs telling when its container reappears or changes size. */
function KeepSized({ active }: { active: boolean }) {
  const map = useMap()
  useEffect(() => {
    if (active) map.invalidateSize()
  }, [active, map])
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])
  return null
}

export function CityMap({ meta, active }: CityMapProps) {
  const style = useLive((store) => store.mapStyle)
  const [south, west, north, east] = meta.bounds
  const city: LatLngBoundsExpression = useMemo(
    () => [
      [south, west],
      [north, east],
    ],
    [south, west, north, east],
  )
  const limits: LatLngBoundsExpression = [
    [south - BOUNDS_PADDING, west - BOUNDS_PADDING],
    [north + BOUNDS_PADDING, east + BOUNDS_PADDING],
  ]

  return (
    <MapContainer
      center={meta.centre}
      zoom={12}
      minZoom={11}
      maxZoom={17}
      maxBounds={limits}
      maxBoundsViscosity={0.9}
      zoomSnap={0.5}
      className="size-full cursor-crosshair"
      attributionControl={false}
      zoomControl={false}
    >
      <ZoomControl position="topright" />
      {style === 'streets' ? <StreetTiles /> : <BaseRoads />}
      <ClickToPin />
      <KeepSized active={active} />
      <FitCity bounds={city} />
      <FollowCase active={active} city={city} />
      <IncidentLayer />
      <RouteLayer />
      <HospitalLayer />
      <GhostLayer />
      <AmbulanceLayer />
      <PinLayer />
    </MapContainer>
  )
}
