"""Forecasting how busy a hospital will be when the ambulance arrives.

Three interchangeable forecasters, from simplest to smartest:

    persistence  "It will be as busy as the last report said."
    seasonal     "As busy as the last report, shifted by the usual change for this
                 time of day."
    xgb          A gradient-boosted model that also looks at the recent trend and at
                 ambulances already on their way there.

The first two need no machine learning. They are the baselines the model must beat,
and what the system falls back to if the model file is missing.
"""

from __future__ import annotations

import json
import logging
import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from app.core.params import MINUTES_PER_DAY, MINUTES_PER_WEEK, MODELS_DIR
from app.domain.models import Factor, Hospital

log = logging.getLogger(__name__)

HOURS_PER_WEEK = 168
PROFILE_FILE = "load_profile.json"
MODEL_FILE = "forecast_xgb.json"

FORECAST_FEATURES = (
    "load_now",
    "load_15",
    "load_30",
    "load_60",
    "trend_30",
    "horizon_min",
    "hour_sin",
    "hour_cos",
    "is_weekend",
    "usual_now",
    "usual_target",
    "usual_change",
    "unseen_per_bay",
    "bays",
)

FEATURE_LABELS = {
    "load_now": "Load at the last report",
    "load_15": "Load 15 minutes earlier",
    "load_30": "Load 30 minutes earlier",
    "load_60": "Load an hour earlier",
    "trend_30": "Trend over the last half hour",
    "horizon_min": "How far ahead the forecast looks",
    "hour_sin": "Time of day",
    "hour_cos": "Time of day",
    "is_weekend": "Weekend",
    "usual_now": "Usual load at this hour",
    "usual_target": "Usual load at arrival time",
    "usual_change": "Usual change by arrival time",
    "unseen_per_bay": "Ambulances already heading there",
    "bays": "Size of the emergency department",
}


@dataclass(frozen=True)
class ForecastInput:
    hospital: Hospital
    observed_minute: int  # when the last status report was true
    loads: tuple[float, float, float, float]  # at the report, and 15, 30, 60 minutes before
    target_minute: int  # when the ambulance would arrive
    unseen_ambulances: int = 0  # ambulance patients the report does not include yet


class Forecaster(Protocol):
    name: str

    def predict(self, inputs: Sequence[ForecastInput]) -> list[float]:
        """Forecast emergency-department load at each input's target minute."""
        ...


@dataclass(frozen=True)
class LoadProfile:
    """The usual load of each hospital for each hour of the week (Monday 00:00 first)."""

    by_hospital: dict[str, tuple[float, ...]]

    def usual(self, hospital_id: str, minute: int) -> float:
        """Usual load at a simulation minute, blended smoothly between hours."""
        hours = self.by_hospital[hospital_id]
        position = (minute % MINUTES_PER_WEEK) / 60.0 - 0.5  # hour values sit mid-hour
        lower = math.floor(position)
        share = position - lower
        return (
            hours[lower % HOURS_PER_WEEK] * (1 - share)
            + hours[(lower + 1) % HOURS_PER_WEEK] * share
        )

    @classmethod
    def from_history(cls, histories: dict[str, list[np.ndarray]]) -> LoadProfile:
        """Average several simulated load histories (one value per minute) by hour of week."""
        profile: dict[str, tuple[float, ...]] = {}
        for hospital_id, runs in histories.items():
            totals = np.zeros(HOURS_PER_WEEK)
            counts = np.zeros(HOURS_PER_WEEK)
            for run in runs:
                hour = (np.arange(len(run)) % MINUTES_PER_WEEK) // 60
                np.add.at(totals, hour, run)
                np.add.at(counts, hour, 1)
            if (counts == 0).any():
                raise ValueError("load histories must cover every hour of the week")
            profile[hospital_id] = tuple(float(v) for v in totals / counts)
        return cls(profile)

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.by_hospital), encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> LoadProfile:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return cls({key: tuple(values) for key, values in raw.items()})


def feature_row(item: ForecastInput, profile: LoadProfile) -> list[float]:
    now, back15, back30, back60 = item.loads
    hospital = item.hospital
    usual_now = profile.usual(hospital.id, item.observed_minute)
    usual_target = profile.usual(hospital.id, item.target_minute)
    day_angle = 2 * math.pi * (item.target_minute % MINUTES_PER_DAY) / MINUTES_PER_DAY
    weekday = (item.target_minute // MINUTES_PER_DAY) % 7
    return [
        now,
        back15,
        back30,
        back60,
        now - back30,
        float(item.target_minute - item.observed_minute),
        math.sin(day_angle),
        math.cos(day_angle),
        1.0 if weekday >= 5 else 0.0,
        usual_now,
        usual_target,
        usual_target - usual_now,
        item.unseen_ambulances / hospital.er_bays,
        float(hospital.er_bays),
    ]


class PersistenceForecaster:
    name = "persistence"

    def predict(self, inputs: Sequence[ForecastInput]) -> list[float]:
        return [item.loads[0] for item in inputs]


class SeasonalForecaster:
    name = "seasonal"

    def __init__(self, profile: LoadProfile) -> None:
        self._profile = profile

    def predict(self, inputs: Sequence[ForecastInput]) -> list[float]:
        return [
            max(
                0.0,
                item.loads[0]
                + self._profile.usual(item.hospital.id, item.target_minute)
                - self._profile.usual(item.hospital.id, item.observed_minute),
            )
            for item in inputs
        ]


class XgbForecaster:
    """Predicts the *change* in load between the last report and arrival."""

    name = "xgb"

    def __init__(self, model_path: Path, profile: LoadProfile) -> None:
        import xgboost

        self._xgboost = xgboost
        self._booster = xgboost.Booster()
        self._booster.load_model(str(model_path))
        # Forecasts are made a dozen rows at a time, where one thread is fastest. Letting
        # XGBoost start a thread per core for each call is slower, and disastrous when
        # several simulations run side by side.
        self._booster.set_param({"nthread": 1})
        self._profile = profile

    def _matrix(self, inputs: Sequence[ForecastInput]) -> np.ndarray:
        return np.array([feature_row(item, self._profile) for item in inputs], dtype=np.float32)

    def predict(self, inputs: Sequence[ForecastInput]) -> list[float]:
        if not inputs:
            return []
        change = self._booster.inplace_predict(self._matrix(inputs))
        return [
            max(0.0, item.loads[0] + float(delta))
            for item, delta in zip(inputs, change, strict=True)
        ]

    def factors(self, item: ForecastInput, top: int = 3) -> tuple[Factor, ...]:
        """The inputs that moved this forecast the most (exact SHAP values for trees)."""
        data = self._xgboost.DMatrix(self._matrix([item]), feature_names=list(FORECAST_FEATURES))
        contributions = self._booster.predict(data, pred_contribs=True)[0][:-1]
        merged: dict[str, float] = {}
        for name, value in zip(FORECAST_FEATURES, contributions, strict=True):
            label = FEATURE_LABELS[name]
            merged[label] = merged.get(label, 0.0) + float(value)
        ranked = sorted(merged.items(), key=lambda pair: abs(pair[1]), reverse=True)[:top]
        return tuple(Factor(name=label, label=label, impact=impact) for label, impact in ranked)


def load_forecaster(
    name: str = "xgb", models_dir: Path = MODELS_DIR, hospital_ids: Iterable[str] | None = None
) -> Forecaster:
    """The requested forecaster, or the best simpler one if its files are missing.

    Pass `hospital_ids` to check the trained files match the city: a forecaster trained
    for one set of hospitals must not be used on another.
    """
    if name == "persistence":
        return PersistenceForecaster()
    profile_path = models_dir / PROFILE_FILE
    if not profile_path.exists():
        log.warning("No load profile at %s; using the persistence forecaster.", profile_path)
        return PersistenceForecaster()
    profile = LoadProfile.load(profile_path)
    if hospital_ids is not None and not set(hospital_ids) <= set(profile.by_hospital):
        log.warning(
            "The forecaster was trained for a different set of hospitals; using the persistence "
            "forecaster. Retrain with: python -m training.forecast.train"
        )
        return PersistenceForecaster()
    if name == "seasonal":
        return SeasonalForecaster(profile)
    model_path = models_dir / MODEL_FILE
    if name == "xgb" and model_path.exists():
        try:
            return XgbForecaster(model_path, profile)
        except Exception:  # a corrupt model file must not stop the system
            log.exception("Could not load the forecast model; using the seasonal forecaster.")
    else:
        log.warning("No forecast model at %s; using the seasonal forecaster.", model_path)
    return SeasonalForecaster(profile)
