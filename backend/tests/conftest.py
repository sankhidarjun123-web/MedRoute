"""Shared fixtures: the parameters, the rule table and a small grid city."""

from __future__ import annotations

import pytest

from app.core.city import City, grid_test_city
from app.core.params import WorldParams, load_world_params
from app.domain.models import Hospital, HospitalStatus
from app.domain.requirements import RequirementTable, load_requirements
from app.domain.scoring import HospitalView
from app.routing.travel import TravelTimes


@pytest.fixture(scope="session")
def params() -> WorldParams:
    return load_world_params()


@pytest.fixture(scope="session")
def table() -> RequirementTable:
    return load_requirements()


@pytest.fixture(scope="session")
def city() -> City:
    return grid_test_city()


@pytest.fixture(scope="session")
def travel(city: City, params: WorldParams) -> TravelTimes:
    return TravelTimes(city.graph, [h.node for h in city.hospitals], params.traffic)


def make_hospital(
    hospital_id: str,
    capabilities: set[str] | None = None,
    bays: int = 20,
    icu_beds: int = 10,
) -> Hospital:
    return Hospital(
        id=hospital_id,
        name=f"Hospital {hospital_id}",
        lat=28.6,
        lon=77.2,
        node=0,
        kind="general",
        er_bays=bays,
        icu_beds=icu_beds,
        capabilities=frozenset({"emergency"} | (capabilities or set())),
        daily_walkins=150.0,
        icu_target_occupancy=0.75,
    )


def make_view(
    hospital: Hospital,
    travel_min: float,
    load: float = 0.5,
    icu_occupied: int = 0,
    accepting: bool = True,
    inbound_icu: int = 0,
    minute: int = 0,
) -> HospitalView:
    """A hospital as the decision logic sees it, with the forecast equal to the current load."""
    people = round(load * hospital.er_bays)
    status = HospitalStatus(
        hospital_id=hospital.id,
        minute=minute,
        er_occupied=min(people, hospital.er_bays),
        er_waiting=max(0, people - hospital.er_bays),
        icu_occupied=icu_occupied,
        accepting=accepting,
    )
    return HospitalView(hospital, status, travel_min, load, inbound_icu)
