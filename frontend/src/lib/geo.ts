/** Geometry helpers for the map. */
import type { LatLon } from '@/api/types'

function squaredDistance(a: LatLon, b: LatLon): number {
  const dLat = a[0] - b[0]
  const dLon = a[1] - b[1]
  return dLat * dLat + dLon * dLon
}

/**
 * The route still ahead of the ambulance.
 *
 * The full route arrives once a simulated minute, but the ambulance's position arrives
 * several times a second. Drawing the route from the ambulance's latest position keeps
 * the line from trailing behind it.
 */
export function routeAhead(route: readonly LatLon[], position: LatLon): LatLon[] {
  if (route.length < 2) return [...route]
  let nearest = 0
  let best = Number.POSITIVE_INFINITY
  for (let index = 0; index < route.length; index += 1) {
    const distance = squaredDistance(route[index], position)
    if (distance < best) {
      best = distance
      nearest = index
    }
  }
  return [position, ...route.slice(nearest + 1)]
}

/** A random point inside the bounds, kept away from the very edge. */
export function randomPointIn(
  bounds: readonly [number, number, number, number],
  random: () => number = Math.random,
): LatLon {
  const [south, west, north, east] = bounds
  const inset = 0.18
  const lat = south + (north - south) * (inset + random() * (1 - 2 * inset))
  const lon = west + (east - west) * (inset + random() * (1 - 2 * inset))
  return [lat, lon]
}
