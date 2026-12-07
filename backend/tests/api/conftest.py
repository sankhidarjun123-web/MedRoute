"""A running API on the small grid city, with no network and no real database file."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.api.services import Services, build_services
from app.core.city import City
from app.core.settings import Settings
from app.main import create_app

HEART_ATTACK = {
    "age": 58,
    "sex": "M",
    "category": "cardiac",
    "vitals": {
        "heart_rate": 118,
        "resp_rate": 24,
        "systolic_bp": 92,
        "diastolic_bp": 58,
        "spo2": 91,
        "temperature_c": 36.8,
        "pain": 9,
    },
}
MINOR = {
    "age": 24,
    "sex": "M",
    "category": "trauma",
    "vitals": {
        "heart_rate": 82,
        "resp_rate": 16,
        "systolic_bp": 124,
        "spo2": 99,
        "temperature_c": 36.8,
    },
}


def settings_for_tests() -> Settings:
    return Settings(
        _env_file=None,  # type: ignore[call-arg]
        database_url="sqlite:///:memory:",
        gemini_api_key=None,
        background_ambulances=True,
        severity="rules",  # the tests must not depend on whichever model file happens to exist
    )


@pytest.fixture
def services(city: City) -> Services:
    return build_services(settings_for_tests(), city=city)


@pytest.fixture
def client(services: Services) -> Iterator[TestClient]:
    with TestClient(create_app(settings_for_tests(), services)) as test_client:
        services.runner.running = False  # tests move time by hand
        yield test_client


def corner(city: City) -> dict[str, float]:
    """A spot in the far corner of the grid, a few minutes from every hospital."""
    node = city.graph.node_count - 1
    return {"lat": float(city.graph.lat[node]), "lon": float(city.graph.lon[node])}


def new_case(client: TestClient, city: City, patient: dict | None = None) -> dict:
    response = client.post("/api/cases", json={"patient": patient or HEART_ATTACK, **corner(city)})
    assert response.status_code == 201, response.text
    return response.json()["data"]
