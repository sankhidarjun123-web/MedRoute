"""Loads and validates the world parameters in config/world.yaml."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

REPO_ROOT = Path(__file__).resolve().parents[3]
CONFIG_DIR = REPO_ROOT / "config"
DATA_DIR = REPO_ROOT / "data"
MODELS_DIR = REPO_ROOT / "backend" / "models"

HOURS_PER_DAY = 24
MINUTES_PER_DAY = 1440
MINUTES_PER_WEEK = 10080
ACUITY_LEVELS = 5
TRAFFIC_PERIODS = ("night", "day", "peak")


class _Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


def _check_shares(values: tuple[float, ...], name: str) -> None:
    if any(v < 0 for v in values) or abs(sum(values) - 1.0) > 1e-6:
        raise ValueError(f"{name} must be non-negative shares that add up to 1")


class ArrivalParams(_Frozen):
    hourly_profile: tuple[float, ...] = Field(min_length=24, max_length=24)
    weekday_factor: tuple[float, ...] = Field(min_length=7, max_length=7)
    ambulance_share: float = Field(gt=0, lt=1)
    walkin_acuity_mix: tuple[float, ...] = Field(min_length=5, max_length=5)
    ambulance_acuity_mix: tuple[float, ...] = Field(min_length=5, max_length=5)
    category_mix: dict[str, float]

    @model_validator(mode="after")
    def _shares_add_up(self) -> ArrivalParams:
        _check_shares(self.walkin_acuity_mix, "walkin_acuity_mix")
        _check_shares(self.ambulance_acuity_mix, "ambulance_acuity_mix")
        _check_shares(tuple(self.category_mix.values()), "category_mix")
        return self


class TreatmentParams(_Frozen):
    mean_minutes_by_acuity: tuple[float, ...] = Field(min_length=5, max_length=5)
    variation: float = Field(gt=0, le=2)

    def mean_minutes(self, acuity_mix: tuple[float, ...]) -> float:
        """Average treatment time across a mix of patients."""
        return sum(m * s for m, s in zip(self.mean_minutes_by_acuity, acuity_mix, strict=True))


class IcuParams(_Frozen):
    mean_stay_minutes: float = Field(gt=0)
    own_admissions_share: float = Field(gt=0, le=1)


class Slowdown(_Frozen):
    major: float = Field(ge=1)
    minor: float = Field(ge=1)


class TrafficParams(_Frozen):
    speed_kph: dict[str, float]
    peak_hours: tuple[int, ...]
    night_hours: tuple[int, ...]
    slowdown: dict[str, Slowdown]
    ambulance_time_factor: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def _periods_complete(self) -> TrafficParams:
        missing = set(TRAFFIC_PERIODS) - set(self.slowdown)
        if missing:
            raise ValueError(f"traffic.slowdown is missing periods: {sorted(missing)}")
        return self


class TransferParams(_Frozen):
    delay_minutes: float = Field(ge=0)


class DecisionParams(_Frozen):
    info_delay_minutes: int = Field(ge=0)
    reroute_min_gain_minutes: float = Field(ge=0)
    reroute_gain_fraction: float = Field(ge=0)
    no_switch_zone_minutes: float = Field(ge=0)
    reevaluate_every_minutes: int = Field(ge=1)


class WorldParams(_Frozen):
    arrivals: ArrivalParams
    treatment: TreatmentParams
    icu: IcuParams
    traffic: TrafficParams
    transfer: TransferParams
    decision: DecisionParams

    def with_decision(self, **changes: float) -> WorldParams:
        """A copy with some decision settings replaced (used by the experiment sweeps)."""
        return self.model_copy(update={"decision": self.decision.model_copy(update=changes)})


def read_yaml(path: Path) -> dict:
    try:
        with path.open(encoding="utf-8") as handle:
            return yaml.safe_load(handle)
    except FileNotFoundError as error:
        raise FileNotFoundError(f"Missing configuration file: {path}") from error


@lru_cache(maxsize=4)
def load_world_params(path: Path | None = None) -> WorldParams:
    return WorldParams.model_validate(read_yaml(path or CONFIG_DIR / "world.yaml"))
