"""Travel times from anywhere in the city to every hospital.

The trick: instead of searching from the ambulance to each hospital every time, we run
Dijkstra's shortest-path algorithm once from each hospital on the *reversed* road graph.
That gives the fastest time from every junction to that hospital in one pass. After
that, any travel-time question is a table lookup.

The tables are rebuilt only when traffic changes: a new time-of-day period or an incident.
"""

from __future__ import annotations

from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

from app.core.params import TrafficParams
from app.routing.graph import RoadGraph
from app.routing.traffic import Incident, edge_minutes, period_for_minute

NO_NEXT_HOP = -9999  # scipy's marker for "no path" and for the hospital's own node
MAX_CACHED_TABLES = 12


@dataclass(frozen=True, eq=False)
class TravelTables:
    """Fastest minutes, and the next junction to drive to, from every node to every hospital."""

    minutes: np.ndarray  # [hospital, node]
    next_hop: np.ndarray  # [hospital, node]
    hospital_nodes: tuple[int, ...]
    from_minutes: np.ndarray  # [hospital, node]
    from_predecessor: np.ndarray  # [hospital, node]

    def to_hospital(self, node: int, hospital_index: int) -> float:
        return float(self.minutes[hospital_index, node])

    def between(self, from_hospital: int, to_hospital: int) -> float:
        return float(self.minutes[to_hospital, self.hospital_nodes[from_hospital]])

    def path(self, node: int, hospital_index: int) -> list[int]:
        """Junctions on the fastest route from `node` to the hospital, both ends included."""
        if not np.isfinite(self.minutes[hospital_index, node]):
            raise ValueError(f"no route from node {node} to hospital {hospital_index}")
        hops = self.next_hop[hospital_index]
        route = [int(node)]
        while route[-1] != self.hospital_nodes[hospital_index]:
            following = int(hops[route[-1]])
            if following == NO_NEXT_HOP:
                raise ValueError(f"route from node {node} breaks at node {route[-1]}")
            route.append(following)
        return route

    def path_from_hospital(self, hospital_index: int, node: int) -> list[int]:
        """Junctions on the fastest route from a hospital to any road node."""
        if not np.isfinite(self.from_minutes[hospital_index, node]):
            raise ValueError(f"no route from hospital {hospital_index} to node {node}")
        predecessors = self.from_predecessor[hospital_index]
        reverse = [int(node)]
        while reverse[-1] != self.hospital_nodes[hospital_index]:
            previous = int(predecessors[reverse[-1]])
            if previous == NO_NEXT_HOP:
                raise ValueError(f"route to node {node} breaks at node {reverse[-1]}")
            reverse.append(previous)
        return list(reversed(reverse))


def build_tables(
    graph: RoadGraph, hospital_nodes: Sequence[int], minutes_per_edge: np.ndarray
) -> TravelTables:
    size = graph.node_count
    # Reverse every edge, so a search outward from a hospital measures the trip towards it.
    reversed_roads = csr_matrix(
        (minutes_per_edge, (graph.edge_to, graph.edge_from)), shape=(size, size)
    )
    minutes, next_hop = dijkstra(
        reversed_roads, directed=True, indices=list(hospital_nodes), return_predecessors=True
    )
    forward_roads = csr_matrix(
        (minutes_per_edge, (graph.edge_from, graph.edge_to)), shape=(size, size)
    )
    from_minutes, from_predecessor = dijkstra(
        forward_roads, directed=True, indices=list(hospital_nodes), return_predecessors=True
    )
    return TravelTables(
        minutes=minutes,
        next_hop=next_hop,
        hospital_nodes=tuple(int(n) for n in hospital_nodes),
        from_minutes=from_minutes,
        from_predecessor=from_predecessor,
    )


class TravelTimes:
    """Builds travel tables on demand and remembers the most recent ones."""

    def __init__(
        self, graph: RoadGraph, hospital_nodes: Sequence[int], traffic: TrafficParams
    ) -> None:
        self._graph = graph
        self._hospital_nodes = tuple(hospital_nodes)
        self._traffic = traffic
        self._cache: OrderedDict[tuple, TravelTables] = OrderedDict()

    def at(self, minute: int, incidents: Sequence[Incident] = ()) -> TravelTables:
        """Tables for the traffic at this simulation minute."""
        period = period_for_minute(minute, self._traffic)
        key = (period, tuple(sorted(incidents, key=lambda i: i.id)))
        if key in self._cache:
            self._cache.move_to_end(key)
            return self._cache[key]

        per_edge = edge_minutes(self._graph, self._traffic, period, incidents)
        tables = build_tables(self._graph, self._hospital_nodes, per_edge)
        self._cache[key] = tables
        if len(self._cache) > MAX_CACHED_TABLES:
            self._cache.popitem(last=False)
        return tables
