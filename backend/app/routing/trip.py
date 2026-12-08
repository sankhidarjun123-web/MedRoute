"""An ambulance's journey to a hospital, and how it moves along it minute by minute."""

from __future__ import annotations

from dataclasses import dataclass

from app.routing.graph import RoadGraph
from app.routing.travel import TravelTables

ARRIVED_TOLERANCE_MIN = 1e-6


@dataclass(frozen=True)
class Trip:
    """Where an ambulance is and what is left of its route.

    nodes     junctions still ahead, ending at the hospital
    to_go     minutes from each of those junctions to the hospital
    lead_in   minutes until the ambulance reaches nodes[0]
    last_node the junction it most recently passed (for drawing its position)
    lead_total the full driving time of the segment it is on now
    """

    hospital_index: int
    nodes: tuple[int, ...]
    to_go: tuple[float, ...]
    lead_in: float = 0.0
    last_node: int | None = None
    lead_total: float = 0.0

    @property
    def remaining_min(self) -> float:
        return self.lead_in + self.to_go[0]

    @property
    def arrived(self) -> bool:
        return self.remaining_min <= ARRIVED_TOLERANCE_MIN

    @property
    def next_node(self) -> int:
        return self.nodes[0]

    def advanced(self, minutes: float) -> Trip:
        """The same trip after driving for `minutes`."""
        if minutes < self.lead_in:
            return Trip(
                self.hospital_index,
                self.nodes,
                self.to_go,
                self.lead_in - minutes,
                self.last_node,
                self.lead_total,
            )
        remaining_after = self.to_go[0] - (minutes - self.lead_in)
        if remaining_after <= ARRIVED_TOLERANCE_MIN:
            return Trip(self.hospital_index, self.nodes[-1:], (0.0,), 0.0, self.nodes[-1], 0.0)
        # Find the first junction ahead that is still further along than we have driven.
        index = next(i for i, left in enumerate(self.to_go) if left < remaining_after)
        return Trip(
            hospital_index=self.hospital_index,
            nodes=self.nodes[index:],
            to_go=self.to_go[index:],
            lead_in=remaining_after - self.to_go[index],
            last_node=self.nodes[index - 1],
            lead_total=self.to_go[index - 1] - self.to_go[index],
        )

    def position(self, graph: RoadGraph) -> tuple[float, float]:
        """Latitude and longitude of the ambulance right now."""
        ahead = self.nodes[0]
        if self.last_node is None or self.lead_total <= 0 or self.lead_in <= 0:
            return float(graph.lat[ahead]), float(graph.lon[ahead])
        done = 1.0 - min(1.0, self.lead_in / self.lead_total)
        behind = self.last_node
        return (
            float(graph.lat[behind] + (graph.lat[ahead] - graph.lat[behind]) * done),
            float(graph.lon[behind] + (graph.lon[ahead] - graph.lon[behind]) * done),
        )

    def polyline(self, graph: RoadGraph) -> list[tuple[float, float]]:
        """The rest of the route as map coordinates, starting from the ambulance."""
        points = [self.position(graph)]
        points.extend((float(graph.lat[n]), float(graph.lon[n])) for n in self.nodes)
        return points


def start_trip(tables: TravelTables, node: int, hospital_index: int) -> Trip:
    """A fresh trip from a junction to a hospital along the fastest route."""
    path = tables.path(node, hospital_index)
    return Trip(
        hospital_index=hospital_index,
        nodes=tuple(path),
        to_go=tuple(float(tables.minutes[hospital_index, n]) for n in path),
    )


def start_trip_from_hospital(tables: TravelTables, hospital_index: int, node: int) -> Trip:
    """A response trip from a hospital base to the road node nearest the patient."""
    path = tables.path_from_hospital(hospital_index, node)
    total = float(tables.from_minutes[hospital_index, node])
    # Response paths run base -> scene, while `Trip.to_go` always decreases from
    # the ambulance's current position to zero at its destination.
    remaining = tuple(
        max(0.0, total - float(tables.from_minutes[hospital_index, junction]))
        for junction in path
    )
    return Trip(hospital_index=hospital_index, nodes=tuple(path), to_go=remaining)


def redirect(trip: Trip, tables: TravelTables, hospital_index: int) -> Trip:
    """Re-plan a moving trip: finish the current road segment, then take the fastest
    route to `hospital_index` under the given travel tables.

    Used both to change hospital and to re-plan the route when traffic changes.
    """
    fresh = start_trip(tables, trip.next_node, hospital_index)
    return Trip(
        hospital_index=hospital_index,
        nodes=fresh.nodes,
        to_go=fresh.to_go,
        lead_in=trip.lead_in,
        last_node=trip.last_node,
        lead_total=trip.lead_total,
    )
