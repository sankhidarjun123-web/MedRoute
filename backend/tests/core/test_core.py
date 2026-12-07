from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.city import City, grid_test_city, load_city_from
from app.core.params import WorldParams, load_world_params, read_yaml
from app.core.settings import Settings
from app.db.log import DecisionLog, make_engine
from app.routing.graph import ROAD_CLASSES, grid_city
from app.routing.roads import major_road_lines

# ---------------------------------------------------------------- settings


def test_settings_have_safe_defaults() -> None:
    settings = Settings(_env_file=None)  # type: ignore[call-arg]
    assert settings.gemini_api_key is None
    assert settings.database_url.startswith("sqlite:///")
    assert settings.forecaster == "xgb"


def test_gemini_key_is_read_from_the_usual_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    assert Settings(_env_file=None).gemini_api_key == "test-key-not-real"  # type: ignore[call-arg]


def test_speed_must_be_sensible() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, speed=0)  # type: ignore[call-arg]


# -------------------------------------------------------------- parameters


def test_world_parameters_load_and_validate(params: WorldParams) -> None:
    assert len(params.arrivals.hourly_profile) == 24
    assert sum(params.arrivals.category_mix.values()) == pytest.approx(1.0)
    assert (
        params.treatment.mean_minutes((1, 0, 0, 0, 0)) == params.treatment.mean_minutes_by_acuity[0]
    )


def test_overriding_a_decision_setting_leaves_the_original_alone(params: WorldParams) -> None:
    changed = params.with_decision(info_delay_minutes=0)
    assert changed.decision.info_delay_minutes == 0
    assert params.decision.info_delay_minutes != 0
    assert changed.traffic is params.traffic


def _raw() -> dict:
    return json.loads(load_world_params().model_dump_json())


def test_shares_must_add_up_to_one() -> None:
    raw = _raw()
    raw["arrivals"]["walkin_acuity_mix"] = [0.5, 0.5, 0.5, 0.0, 0.0]
    with pytest.raises(ValidationError, match="add up to 1"):
        WorldParams.model_validate(raw)


def test_every_traffic_period_must_be_defined() -> None:
    raw = _raw()
    del raw["traffic"]["slowdown"]["peak"]
    with pytest.raises(ValidationError, match="missing periods"):
        WorldParams.model_validate(raw)


def test_unknown_settings_are_rejected() -> None:
    raw = _raw()
    raw["decision"]["telepathy"] = True
    with pytest.raises(ValidationError):
        WorldParams.model_validate(raw)


def test_missing_config_file_is_named(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="Missing configuration file"):
        read_yaml(tmp_path / "nope.yaml")


# -------------------------------------------------------------------- city


def hospital_record(**changes: object) -> dict:
    record = {
        "id": "H01",
        "name": "Test Hospital",
        "kind": "general",
        "lat": 28.6,
        "lon": 77.2,
        "node": 3,
        "er_bays": 20,
        "icu_beds": 8,
        "capabilities": ["emergency", "cath_lab"],
        "daily_walkins": 150.0,
        "icu_target_occupancy": 0.7,
    }
    return {**record, **changes}


def write_city(folder: Path, hospitals: list[dict]) -> tuple[Path, Path]:
    roads, listing = folder / "roads.npz", folder / "hospitals.json"
    grid_city(size=4).save(roads)
    document = {
        "city": {"name": "Tiny", "lat": 28.6, "lon": 77.2, "radius_m": 500},
        "hospitals": hospitals,
    }
    listing.write_text(json.dumps(document), encoding="utf-8")
    return roads, listing


def test_city_loads_from_files(tmp_path: Path) -> None:
    paths = write_city(tmp_path, [hospital_record(), hospital_record(id="H02", node=9)])
    city = load_city_from(*paths)
    assert city.name == "Tiny" and len(city.hospitals) == 2
    assert city.hospitals[0].capabilities == frozenset({"emergency", "cath_lab"})
    assert city.hospital_index("H02") == 1
    with pytest.raises(KeyError, match="unknown hospital"):
        city.hospital_index("H99")


def test_city_rejects_bad_hospital_lists(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="must be unique"):
        load_city_from(*write_city(tmp_path, [hospital_record(), hospital_record()]))
    with pytest.raises(ValueError, match="not in the road graph"):
        load_city_from(
            *write_city(tmp_path, [hospital_record(), hospital_record(id="H02", node=999)])
        )
    with pytest.raises(ValidationError):
        load_city_from(
            *write_city(tmp_path, [hospital_record(), hospital_record(id="H02", er_bays=0)])
        )
    with pytest.raises(ValidationError):
        load_city_from(*write_city(tmp_path, [hospital_record()]))  # a city needs at least two


def test_missing_hospital_file_says_how_to_build_it(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="tools.build_city"):
        load_city_from(tmp_path / "roads.npz", tmp_path / "hospitals.json")


def test_grid_test_city_is_usable() -> None:
    city: City = grid_test_city()
    assert len(city.hospitals) == 5
    assert all(h.node < city.graph.node_count for h in city.hospitals)
    assert any("cath_lab" not in h.capabilities for h in city.hospitals)


# ------------------------------------------------------------------- roads


def test_main_roads_are_joined_into_long_lines() -> None:
    graph = grid_city(size=9)  # main roads on rows and columns 0, 4 and 8
    lines = major_road_lines(graph, classes=("primary",))
    main = graph.edge_class == ROAD_CLASSES.index("primary")
    segments = main.sum() // 2  # each two-way street is stored as two edges
    assert sum(len(line) - 1 for line in lines) == segments
    assert len(lines) < segments / 2, "segments should be chained, not returned one by one"
    assert all(len(line) >= 2 for line in lines)


def test_no_main_roads_gives_no_lines() -> None:
    assert major_road_lines(grid_city(size=5), classes=("motorway",)) == []


# ---------------------------------------------------------------- database


def test_a_broken_database_never_stops_the_system(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Point the log at a path that cannot be a database: every call still returns."""
    log = DecisionLog(make_engine(f"sqlite:///{tmp_path.as_posix()}"))  # a folder, not a file
    assert log.recent() == []
    assert log.count() == 0
    assert "decision log" in caplog.text.lower()


def test_database_file_is_created_with_its_folder(tmp_path: Path) -> None:
    path = tmp_path / "nested" / "log.sqlite3"
    log = DecisionLog(make_engine(f"sqlite:///{path.as_posix()}"))
    assert path.parent.is_dir() and log.count() == 0
