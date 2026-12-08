"""Loads road geometry from disk and city/hospital records from PostgreSQL."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.db.models import CitySettingsRow, HospitalCapabilityRow, HospitalRow
from app.core.params import DATA_DIR, MINUTES_PER_DAY, load_world_params
from app.domain.models import Hospital
from app.routing.graph import RoadGraph, grid_city


class _HospitalRecord(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    kind: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    node: int = Field(ge=0)
    er_bays: int = Field(gt=0)
    icu_beds: int = Field(ge=0)
    icu_beds_available: int | None = Field(default=None, ge=0)
    capabilities: tuple[str, ...]
    daily_walkins: float = Field(gt=0)
    icu_target_occupancy: float = Field(ge=0, lt=1)

    def to_hospital(self) -> Hospital:
        return Hospital(
            id=self.id,
            name=self.name,
            lat=self.lat,
            lon=self.lon,
            node=self.node,
            kind=self.kind,
            er_bays=self.er_bays,
            icu_beds=self.icu_beds,
            icu_beds_available=self.icu_beds_available,
            capabilities=frozenset(self.capabilities),
            daily_walkins=self.daily_walkins,
            icu_target_occupancy=self.icu_target_occupancy,
        )


class _CityRecord(BaseModel):
    model_config = ConfigDict(frozen=True, extra="ignore")

    name: str
    lat: float
    lon: float
    radius_m: float


class _CityFile(BaseModel):
    model_config = ConfigDict(frozen=True, extra="ignore")

    city: _CityRecord
    hospitals: tuple[_HospitalRecord, ...] = Field(min_length=2)


@dataclass(frozen=True, eq=False)
class City:
    name: str
    lat: float
    lon: float
    radius_m: float
    graph: RoadGraph
    hospitals: tuple[Hospital, ...]

    def hospital_index(self, hospital_id: str) -> int:
        for index, hospital in enumerate(self.hospitals):
            if hospital.id == hospital_id:
                return index
        raise KeyError(f"unknown hospital: {hospital_id}")


def _validate(graph: RoadGraph, hospitals: tuple[Hospital, ...]) -> None:
    ids = [h.id for h in hospitals]
    if len(set(ids)) != len(ids):
        raise ValueError("hospital ids must be unique")
    for hospital in hospitals:
        if hospital.node >= graph.node_count:
            raise ValueError(
                f"{hospital.id} sits on junction {hospital.node}, which is not in the road graph. "
                "Rebuild the city with: python -m tools.build_city"
            )


def load_city_from(roads_path: Path, hospitals_path: Path) -> City:
    try:
        document = json.loads(hospitals_path.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise FileNotFoundError(
            f"Hospital list not found at {hospitals_path}. "
            "Build it with: python -m tools.build_city"
        ) from error
    parsed = _CityFile.model_validate(document)
    graph = RoadGraph.load(roads_path)
    hospitals = tuple(record.to_hospital() for record in parsed.hospitals)
    _validate(graph, hospitals)
    return City(
        name=parsed.city.name,
        lat=parsed.city.lat,
        lon=parsed.city.lon,
        radius_m=parsed.city.radius_m,
        graph=graph,
        hospitals=hospitals,
    )


def load_city_from_database(roads_path: Path, engine: Engine) -> City:
    """Load city and hospital master records from PostgreSQL."""
    graph = RoadGraph.load(roads_path)
    with Session(engine) as session:
        city_row = session.get(CitySettingsRow, 1)
        hospital_rows = list(
            session.scalars(select(HospitalRow).order_by(HospitalRow.id)).all()
        )
        capability_rows = list(
            session.scalars(select(HospitalCapabilityRow).order_by(
                HospitalCapabilityRow.hospital_id, HospitalCapabilityRow.capability
            )).all()
        )
        if city_row is None:
            raise RuntimeError("No city settings were found. Run sql/002_seed_current_data.sql in Neon.")
        if not hospital_rows:
            raise RuntimeError("No hospitals were found. Run sql/002_seed_current_data.sql in Neon.")
        city = _CityRecord.model_validate(
            {
                "name": city_row.name,
                "lat": city_row.latitude,
                "lon": city_row.longitude,
                "radius_m": city_row.radius_m,
            }
        )
        capabilities: dict[str, list[str]] = {}
        for row in capability_rows:
            capabilities.setdefault(row.hospital_id, []).append(row.capability)
        hospitals = tuple(
            _HospitalRecord.model_validate(
                {
                    "id": row.id,
                    "name": row.name,
                    "kind": row.kind,
                    "lat": row.latitude,
                    "lon": row.longitude,
                    "node": row.node,
                    "er_bays": row.er_bays,
                    "icu_beds": row.icu_beds,
                    "icu_beds_available": row.icu_beds_available,
                    "capabilities": capabilities.get(row.id, []),
                    "daily_walkins": row.daily_walkins,
                    "icu_target_occupancy": row.icu_target_occupancy,
                }
            ).to_hospital()
            for row in hospital_rows
        )
    _validate(graph, hospitals)
    return City(city.name, city.lat, city.lon, city.radius_m, graph, hospitals)


def _daily_walkins(load: float, bays: int) -> float:
    params = load_world_params()
    mean_treatment = params.treatment.mean_minutes(params.arrivals.walkin_acuity_mix)
    return load * bays * MINUTES_PER_DAY / mean_treatment


@lru_cache(maxsize=2)
def grid_test_city(size: int = 12) -> City:
    """A small made-up city on a square grid, with five hospitals. Used by the tests."""
    graph = grid_city(size=size)
    everything = frozenset(
        {
            "emergency",
            "cath_lab",
            "stroke_unit",
            "trauma_centre",
            "neurosurgery",
            "obstetrics",
            "nicu",
            "paediatrics",
            "picu",
            "burn_unit",
        }
    )
    last = size - 1
    layout = [
        # name, (row, col), kind, bays, icu beds, capabilities, walk-in load
        ("Central Teaching", (size // 2, size // 2), "tertiary", 30, 20, everything, 0.60),
        (
            "North General",
            (last, size // 2),
            "general",
            20,
            10,
            frozenset({"emergency", "cath_lab", "stroke_unit"}),
            0.55,
        ),
        (
            "East General",
            (size // 2, last),
            "general",
            18,
            8,
            frozenset({"emergency", "trauma_centre", "obstetrics", "paediatrics"}),
            0.50,
        ),
        ("South Community", (0, 2), "community", 10, 0, frozenset({"emergency"}), 0.45),
        (
            "West Community",
            (3, 0),
            "community",
            10,
            4,
            frozenset({"emergency", "obstetrics"}),
            0.45,
        ),
    ]
    hospitals = tuple(
        Hospital(
            id=f"T{index:02d}",
            name=name,
            lat=float(graph.lat[row * size + col]),
            lon=float(graph.lon[row * size + col]),
            node=row * size + col,
            kind=kind,
            er_bays=bays,
            icu_beds=icu_beds,
            icu_beds_available=icu_beds,
            capabilities=capabilities,
            daily_walkins=_daily_walkins(load, bays),
            icu_target_occupancy=0.75 if icu_beds else 0.0,
        )
        for index, (name, (row, col), kind, bays, icu_beds, capabilities, load) in enumerate(
            layout, start=1
        )
    )
    centre_lat, centre_lon = graph.centre
    return City("Grid City", centre_lat, centre_lon, 2000.0, graph, hospitals)
