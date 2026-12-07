"""How long each road takes to drive, given the time of day and any incidents."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from app.core.params import HOURS_PER_DAY, TrafficParams
from app.routing.graph import MAJOR_CLASSES, ROAD_CLASSES, RoadGraph

DEFAULT_SPEED_KPH = 20.0


@dataclass(frozen=True)
class Incident:
    """A traffic jam: every road within the radius takes `slowdown` times longer."""

    id: str
    lat: float
    lon: float
    radius_m: float
    slowdown: float
    label: str = "Traffic jam"


def period_for_minute(minute: int, traffic: TrafficParams) -> str:
    """Which traffic period ("night", "day" or "peak") a simulation minute falls in."""
    hour = (minute // 60) % HOURS_PER_DAY
    if hour in traffic.peak_hours:
        return "peak"
    if hour in traffic.night_hours:
        return "night"
    return "day"


def edge_minutes(
    graph: RoadGraph,
    traffic: TrafficParams,
    period: str,
    incidents: Sequence[Incident] = (),
) -> np.ndarray:
    """Minutes an ambulance needs to drive each edge of the graph."""
    speed = np.array([traffic.speed_kph.get(c, DEFAULT_SPEED_KPH) for c in ROAD_CLASSES])
    slowdown = traffic.slowdown[period]
    factor = np.array(
        [slowdown.major if c in MAJOR_CLASSES else slowdown.minor for c in ROAD_CLASSES]
    )

    metres_per_minute = speed[graph.edge_class] * 1000.0 / 60.0
    minutes = graph.edge_length_m / metres_per_minute * factor[graph.edge_class]
    for incident in incidents:
        jammed = graph.edges_within(incident.lat, incident.lon, incident.radius_m)
        minutes = np.where(jammed, minutes * incident.slowdown, minutes)
    return minutes * traffic.ambulance_time_factor
