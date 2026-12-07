"""The three situations every policy is tested in."""

from __future__ import annotations

from app.core.city import City
from app.core.params import MINUTES_PER_DAY
from app.sim.streams import Closure, MassCasualty, Scenario

EVENT_DAY = 1  # day 0 is the warm-up, so events happen on the first measured day


def standard_scenarios(city: City) -> dict[str, Scenario]:
    """Normal demand, a mass-casualty incident, and the largest hospital shutting its doors."""
    day_start = EVENT_DAY * MINUTES_PER_DAY
    largest = max(city.hospitals, key=lambda h: h.er_bays)
    return {
        "normal": Scenario(name="normal", label="Normal days"),
        "surge": Scenario(
            name="surge",
            label="Mass-casualty incident",
            mass_casualty=MassCasualty(
                start_minute=day_start + 18 * 60,
                duration_minutes=45,
                casualties=45,
                lat=city.lat,
                lon=city.lon,
                radius_m=min(1500.0, city.radius_m / 2),
            ),
        ),
        "outage": Scenario(
            name="outage",
            label="Largest hospital closed for 10 hours",
            closures=(Closure(largest.id, day_start + 10 * 60, day_start + 20 * 60),),
        ),
    }
