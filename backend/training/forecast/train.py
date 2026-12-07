"""Trains the hospital-load forecaster on simulated history and measures it honestly.

From the backend folder:

    python -m training.forecast.train

Steps:
  1. Simulate many 8-day stretches of the city (different seeds; some with a
     mass-casualty incident, some with higher demand).
  2. From the training runs, work out each hospital's usual load for every hour of the week.
  3. Draw random "decision moments" from every run: what the system knew then, and what
     the load really was when the ambulance would have arrived.
  4. Train an XGBoost model to predict the change in load.
  5. Compare it on unseen runs with two simple forecasts that use no machine learning.

Writes backend/models/load_profile.json, forecast_xgb.json and forecast_meta.json.
"""

from __future__ import annotations

import os

# Each simulation runs in its own process. Stop the numerical libraries from also
# starting a thread per core inside every one of them, which makes everything crawl.
# This must happen before those libraries are imported.
for _variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_variable, "1")

import json
import logging
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace
from datetime import UTC, datetime

import numpy as np
import xgboost

from app.core.city import City, load_city
from app.core.params import MINUTES_PER_DAY, MODELS_DIR, load_world_params
from app.domain.requirements import load_requirements
from app.ml.forecast import (
    FEATURE_LABELS,
    FORECAST_FEATURES,
    MODEL_FILE,
    PROFILE_FILE,
    ForecastInput,
    LoadProfile,
    PersistenceForecaster,
    SeasonalForecaster,
    feature_row,
)
from app.routing.travel import TravelTimes
from app.sim.dispatch import LOOK_BACK_MINUTES
from experiments.policies import policy_named
from experiments.scenarios import standard_scenarios
from experiments.simulate import simulate

log = logging.getLogger("train_forecast")

META_FILE = "forecast_meta.json"
DAYS = 8  # day 0 warms up; days 1-7 cover every hour of the week
TRAIN_SEEDS = tuple(range(1000, 1016))
VALID_SEEDS = tuple(range(1016, 1020))
TEST_SEEDS = tuple(range(1020, 1026))
SAMPLES_PER_HOSPITAL = 500
STATUS_DELAYS = (0, 5, 10, 15, 30)
TRAVEL_RANGE = (2.0, 35.0)
HORIZON_BANDS = ((0, 10), (10, 20), (20, 30), (30, 45), (45, 70))
BUSY_INBOUND = 2  # "several ambulances already on the way"


@dataclass(frozen=True)
class Run:
    seed: int
    kind: str
    loads: np.ndarray  # [hospital, minute]
    legs: np.ndarray  # [n, 3]: hospital, set-off minute, arrival minute


def _kind_for(seed: int) -> str:
    return ("surge", "busy", "normal", "normal")[seed % 4]


def simulate_run(seed: int) -> Run:
    """One 8-day simulation, dispatched by MedRoute with the last-known load."""
    city, params = load_city(), load_world_params()
    travel = TravelTimes(city.graph, [h.node for h in city.hospitals], params.traffic)
    kind = _kind_for(seed)
    scenarios = standard_scenarios(city)
    scenario = scenarios["surge"] if kind == "surge" else scenarios["normal"]
    if kind == "busy":
        scenario = replace(scenario, demand_factor=1.15)
    simulation = simulate(
        city,
        params,
        load_requirements(),
        travel,
        policy_named("medroute_current"),
        PersistenceForecaster(),
        scenario,
        seed,
        DAYS,
    )
    loads = np.stack([simulation.world.load_history(i) for i in range(len(city.hospitals))])
    return Run(seed, kind, loads.astype(np.float32), np.array(simulation.legs, dtype=np.int32))


def usual_loads(runs: list[Run], city: City) -> LoadProfile:
    """Average load by hour of the week, leaving out each run's warm-up day.

    Day 0 (a Monday) is the warm-up, so the Monday comes from day 7 instead and
    Tuesday to Sunday from days 1 to 6. Index 0 of each series is Monday 00:00.
    """
    day = MINUTES_PER_DAY
    histories = {
        hospital.id: [
            np.concatenate([run.loads[index, 7 * day : 8 * day], run.loads[index, day : 7 * day]])
            for run in runs
        ]
        for index, hospital in enumerate(city.hospitals)
    }
    return LoadProfile.from_history(histories)


def decision_moments(
    run: Run, city: City, rng: np.random.Generator
) -> tuple[list[ForecastInput], np.ndarray]:
    """Random moments from a run: what was known then, and the load that really followed."""
    inputs: list[ForecastInput] = []
    truth: list[float] = []
    last = run.loads.shape[1] - 1
    for index, hospital in enumerate(city.hospitals):
        own = (
            run.legs[run.legs[:, 0] == index] if len(run.legs) else np.empty((0, 3), dtype=np.int32)
        )
        for _ in range(SAMPLES_PER_HOSPITAL):
            now = int(rng.integers(MINUTES_PER_DAY + 60, DAYS * MINUTES_PER_DAY - 80))
            observed = now - int(rng.choice(STATUS_DELAYS))
            target = min(last, round(now + rng.uniform(*TRAVEL_RANGE)))
            # Same rule as DispatchBoard.unseen: arrivals from the report's own minute onwards.
            unseen = int(
                ((own[:, 1] <= now) & (own[:, 2] >= observed) & (own[:, 2] <= target)).sum()
            )
            inputs.append(
                ForecastInput(
                    hospital=hospital,
                    observed_minute=observed,
                    loads=tuple(
                        float(run.loads[index, observed - back]) for back in LOOK_BACK_MINUTES
                    ),
                    target_minute=target,
                    unseen_ambulances=unseen,
                )
            )
            truth.append(float(run.loads[index, target]))
    return inputs, np.array(truth)


def gather(runs: list[Run], city: City, seed: int) -> tuple[list[ForecastInput], np.ndarray]:
    rng = np.random.default_rng(seed)
    inputs: list[ForecastInput] = []
    truths = []
    for run in runs:
        run_inputs, run_truth = decision_moments(run, city, rng)
        inputs += run_inputs
        truths.append(run_truth)
    return inputs, np.concatenate(truths)


def to_matrix(inputs: list[ForecastInput], profile: LoadProfile) -> np.ndarray:
    return np.array([feature_row(item, profile) for item in inputs], dtype=np.float32)


def errors(predicted: np.ndarray, truth: np.ndarray) -> dict[str, float]:
    difference = predicted - truth
    return {
        "mae": round(float(np.abs(difference).mean()), 4),
        "rmse": round(float(np.sqrt((difference**2).mean())), 4),
    }


def evaluate(
    inputs: list[ForecastInput], truth: np.ndarray, booster: xgboost.Booster, profile: LoadProfile
) -> dict:
    """Errors of all three forecasters on the same held-out moments. Load is in bays
    (1.0 = every treatment bay in use), so an error of 0.05 is 5 percentage points."""
    now = np.array([item.loads[0] for item in inputs])
    forecasts = {
        "persistence": np.array(PersistenceForecaster().predict(inputs)),
        "seasonal": np.array(SeasonalForecaster(profile).predict(inputs)),
        "xgb": np.maximum(0.0, now + booster.inplace_predict(to_matrix(inputs, profile))),
    }
    horizon = np.array([item.target_minute - item.observed_minute for item in inputs])
    unseen = np.array([item.unseen_ambulances for item in inputs])

    def scores(mask: np.ndarray) -> dict:
        return {
            "n": int(mask.sum()),
            **{name: errors(values[mask], truth[mask]) for name, values in forecasts.items()},
        }

    return {
        "overall": scores(np.ones(len(inputs), dtype=bool)),
        "by_horizon": [
            {"label": f"{low}-{high} min", **scores((horizon >= low) & (horizon < high))}
            for low, high in HORIZON_BANDS
        ],
        "ambulances_inbound": {
            "label": f"{BUSY_INBOUND} or more ambulances already heading there",
            **scores(unseen >= BUSY_INBOUND),
        },
    }


def train(
    train_x: np.ndarray, train_y: np.ndarray, valid_x: np.ndarray, valid_y: np.ndarray
) -> xgboost.Booster:
    names = list(FORECAST_FEATURES)
    return xgboost.train(
        {
            "objective": "reg:squarederror",
            "max_depth": 6,
            "eta": 0.05,
            "subsample": 0.8,
            "colsample_bytree": 0.8,
            "min_child_weight": 5,
            "seed": 7,
        },
        xgboost.DMatrix(train_x, label=train_y, feature_names=names),
        num_boost_round=600,
        evals=[(xgboost.DMatrix(valid_x, label=valid_y, feature_names=names), "valid")],
        early_stopping_rounds=30,
        verbose_eval=False,
    )


def importance(booster: xgboost.Booster) -> list[dict]:
    gain = booster.get_score(importance_type="gain")
    total = sum(gain.values()) or 1.0
    merged: dict[str, float] = {}
    for name, value in gain.items():
        merged[FEATURE_LABELS[name]] = merged.get(FEATURE_LABELS[name], 0.0) + value / total
    ranked = sorted(merged.items(), key=lambda pair: pair[1], reverse=True)
    return [{"feature": label, "share": round(share, 4)} for label, share in ranked]


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    city = load_city()
    seeds = TRAIN_SEEDS + VALID_SEEDS + TEST_SEEDS
    log.info("Simulating %d runs of %d days...", len(seeds), DAYS)
    with ProcessPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) - 2)) as pool:
        runs = {run.seed: run for run in pool.map(simulate_run, seeds)}

    training_runs = [runs[s] for s in TRAIN_SEEDS]
    profile = usual_loads(training_runs, city)

    train_in, train_truth = gather(training_runs, city, seed=1)
    valid_in, valid_truth = gather([runs[s] for s in VALID_SEEDS], city, seed=2)
    test_in, test_truth = gather([runs[s] for s in TEST_SEEDS], city, seed=3)

    def change(inputs: list[ForecastInput], truth: np.ndarray) -> np.ndarray:
        return truth - np.array([item.loads[0] for item in inputs])

    log.info("Training on %d moments, validating on %d...", len(train_in), len(valid_in))
    booster = train(
        to_matrix(train_in, profile),
        change(train_in, train_truth),
        to_matrix(valid_in, profile),
        change(valid_in, valid_truth),
    )
    metrics = evaluate(test_in, test_truth, booster, profile)

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    profile.save(MODELS_DIR / PROFILE_FILE)
    booster.save_model(str(MODELS_DIR / MODEL_FILE))
    meta = {
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "trained_on": {
            "source": "simulated history",
            "city": city.name,
            "runs": {
                "train": len(TRAIN_SEEDS),
                "validation": len(VALID_SEEDS),
                "test": len(TEST_SEEDS),
            },
            "days_per_run": DAYS,
            "moments": {"train": len(train_in), "validation": len(valid_in), "test": len(test_in)},
            "trees": int(booster.best_iteration) + 1,
        },
        "unit": "load (1.0 = every treatment bay in use)",
        "features": list(FORECAST_FEATURES),
        "metrics": metrics,
        "feature_importance": importance(booster),
    }
    (MODELS_DIR / META_FILE).write_text(json.dumps(meta, indent=1), encoding="utf-8")

    overall = metrics["overall"]
    log.info("Held-out error (mean absolute, in load):")
    for name in ("persistence", "seasonal", "xgb"):
        log.info(
            "  %-12s overall %.4f   with ambulances inbound %.4f",
            name,
            overall[name]["mae"],
            metrics["ambulances_inbound"][name]["mae"],
        )
    for band in metrics["by_horizon"]:
        log.info(
            "  %-10s n=%-6d persistence %.4f  seasonal %.4f  xgb %.4f",
            band["label"],
            band["n"],
            band["persistence"]["mae"],
            band["seasonal"]["mae"],
            band["xgb"]["mae"],
        )


if __name__ == "__main__":
    main()
