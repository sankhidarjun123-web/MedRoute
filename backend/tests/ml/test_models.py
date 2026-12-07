"""The forecasting and severity wrappers, using tiny models trained inside the tests."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
import xgboost

from app.domain.models import Category, Consciousness, Patient, Vitals
from app.ml.forecast import (
    FORECAST_FEATURES,
    MODEL_FILE,
    PROFILE_FILE,
    ForecastInput,
    LoadProfile,
    PersistenceForecaster,
    SeasonalForecaster,
    XgbForecaster,
    feature_row,
    load_forecaster,
)
from app.ml.severity import (
    META_FILE,
    RuleSeverity,
    SafeSeverity,
    XgbSeverity,
    feature_value,
    load_severity_model,
)
from app.ml.severity import MODEL_FILE as SEVERITY_MODEL_FILE
from app.ml.severity_decide import decide_acuity
from tests.conftest import make_hospital

HOSPITAL = make_hospital("A", bays=20)
WEEK_HOURS = 168

# ------------------------------------------------------------- forecasting


def rising_profile() -> LoadProfile:
    """Usual load climbs by 0.01 every hour through the week."""
    return LoadProfile({"A": tuple(0.5 + 0.01 * hour for hour in range(WEEK_HOURS))})


def moment(
    load: float = 0.8, observed: int = 600, ahead: int = 60, unseen: int = 0
) -> ForecastInput:
    return ForecastInput(HOSPITAL, observed, (load, load, load, load), observed + ahead, unseen)


def test_usual_load_blends_between_hours() -> None:
    profile = rising_profile()
    assert profile.usual("A", 30) == pytest.approx(0.50)  # the middle of hour 0
    assert profile.usual("A", 90) == pytest.approx(0.51)  # the middle of hour 1
    assert profile.usual("A", 60) == pytest.approx(0.505)  # halfway between
    assert profile.usual("A", 30 + 7 * 1440) == pytest.approx(0.50)  # wraps round the week


def test_profile_is_the_average_of_the_histories() -> None:
    low, high = np.full(7 * 1440, 0.4), np.full(7 * 1440, 0.8)
    profile = LoadProfile.from_history({"A": [low, high]})
    assert profile.by_hospital["A"] == pytest.approx([0.6] * WEEK_HOURS)


def test_profile_needs_a_full_week() -> None:
    with pytest.raises(ValueError, match="every hour of the week"):
        LoadProfile.from_history({"A": [np.full(1440, 0.5)]})


def test_profile_round_trip(tmp_path: Path) -> None:
    path = tmp_path / "models" / PROFILE_FILE
    rising_profile().save(path)
    assert LoadProfile.load(path) == rising_profile()


def test_persistence_repeats_the_last_report() -> None:
    assert PersistenceForecaster().predict([moment(0.8), moment(1.4)]) == [0.8, 1.4]


def test_seasonal_adds_the_usual_change() -> None:
    forecaster = SeasonalForecaster(rising_profile())
    assert forecaster.predict([moment(0.8, ahead=60)])[0] == pytest.approx(0.81)
    assert forecaster.predict([moment(0.8, ahead=0)])[0] == pytest.approx(0.8)
    falling = LoadProfile({"A": tuple(2.0 - 0.01 * hour for hour in range(WEEK_HOURS))})
    assert SeasonalForecaster(falling).predict([moment(0.0, ahead=120)])[0] == 0.0  # never negative


def test_feature_row_matches_the_feature_list() -> None:
    row = feature_row(moment(0.8, unseen=4), rising_profile())
    named = dict(zip(FORECAST_FEATURES, row, strict=True))
    assert named["load_now"] == 0.8 and named["trend_30"] == 0.0
    assert named["horizon_min"] == 60 and named["bays"] == 20
    assert named["unseen_per_bay"] == pytest.approx(0.2)
    assert named["usual_change"] == pytest.approx(0.01)


def tiny_forecast_model(folder: Path) -> None:
    """A model that has learned 'load rises by the number of ambulances per bay'."""
    rng = np.random.default_rng(0)
    rows = rng.uniform(0, 2, size=(400, len(FORECAST_FEATURES))).astype(np.float32)
    target = rows[:, FORECAST_FEATURES.index("unseen_per_bay")]
    data = xgboost.DMatrix(rows, label=target, feature_names=list(FORECAST_FEATURES))
    booster = xgboost.train({"max_depth": 3, "eta": 0.3}, data, num_boost_round=30)
    folder.mkdir(parents=True, exist_ok=True)
    booster.save_model(str(folder / MODEL_FILE))
    rising_profile().save(folder / PROFILE_FILE)


def test_trained_forecaster_predicts_and_explains(tmp_path: Path) -> None:
    tiny_forecast_model(tmp_path)
    forecaster = load_forecaster("xgb", tmp_path, hospital_ids=["A"])
    assert isinstance(forecaster, XgbForecaster)
    quiet, busy = forecaster.predict([moment(0.8, unseen=0), moment(0.8, unseen=30)])
    assert busy > quiet >= 0
    assert forecaster.predict([]) == []

    factors = forecaster.factors(moment(0.8, unseen=30))
    assert len(factors) == 3
    assert factors[0].label == "Ambulances already heading there" and factors[0].impact > 0


def test_forecaster_falls_back_step_by_step(tmp_path: Path) -> None:
    assert load_forecaster("persistence", tmp_path).name == "persistence"
    assert load_forecaster("xgb", tmp_path).name == "persistence"  # nothing trained yet

    rising_profile().save(tmp_path / PROFILE_FILE)
    assert load_forecaster("seasonal", tmp_path).name == "seasonal"
    assert load_forecaster("xgb", tmp_path).name == "seasonal"  # profile but no model

    (tmp_path / MODEL_FILE).write_text("this is not a model", encoding="utf-8")
    assert load_forecaster("xgb", tmp_path).name == "seasonal"  # a corrupt model file

    assert (
        load_forecaster("xgb", tmp_path, hospital_ids=["A", "Z"]).name == "persistence"
    )  # wrong city


# ---------------------------------------------------------------- severity

SEVERITY_FEATURES = [
    "age",
    "sex_male",
    "heart_rate",
    "spo2",
    "pain",
    "cat_cardiac",
    "cat_general",
    "arrived_by_ambulance",
]


def patient(category: Category = Category.GENERAL, **vitals: object) -> Patient:
    normal = {
        "heart_rate": 75,
        "resp_rate": 16,
        "systolic_bp": 120,
        "spo2": 98,
        "temperature_c": 37.0,
    }
    return Patient(40, "M", category, Vitals(**{**normal, **vitals}))  # type: ignore[arg-type]


def tiny_severity_model(folder: Path, threshold: float | None = None) -> None:
    """A model that has learned 'low oxygen means urgent': acuity 1 below 90%, else 4."""
    rng = np.random.default_rng(0)
    rows = rng.uniform(0, 1, size=(600, len(SEVERITY_FEATURES))).astype(np.float32)
    spo2 = rng.uniform(80, 100, size=600).astype(np.float32)
    rows[:, SEVERITY_FEATURES.index("spo2")] = spo2
    labels = np.where(spo2 < 90, 0, 3)  # class index = acuity - 1
    labels[:5] = [0, 1, 2, 3, 4]  # make sure all five classes exist
    data = xgboost.DMatrix(rows, label=labels, feature_names=SEVERITY_FEATURES)
    booster = xgboost.train(
        {"objective": "multi:softprob", "num_class": 5, "max_depth": 3, "eta": 0.3},
        data,
        num_boost_round=40,
    )
    folder.mkdir(parents=True, exist_ok=True)
    booster.save_model(str(folder / SEVERITY_MODEL_FILE))
    meta = {"features": SEVERITY_FEATURES, "critical_threshold": threshold}
    (folder / META_FILE).write_text(json.dumps(meta), encoding="utf-8")


@pytest.mark.parametrize(
    ("probabilities", "threshold", "expected"),
    [
        ([0.1, 0.1, 0.6, 0.1, 0.1], None, 3),
        ([0.2, 0.2, 0.5, 0.05, 0.05], 0.35, 2),  # critical chance 0.4 clears the threshold
        ([0.1, 0.1, 0.6, 0.1, 0.1], 0.35, 3),  # critical chance 0.2 does not
        ([0.6, 0.1, 0.1, 0.1, 0.1], 0.35, 1),  # already critical: left alone
        ([0.0, 0.0, 0.0, 0.0, 1.0], 0.0, 2),
    ],
)
def test_decide_acuity(probabilities: list[float], threshold: float | None, expected: int) -> None:
    assert decide_acuity(probabilities, threshold) == expected


def test_decide_acuity_needs_five_probabilities() -> None:
    with pytest.raises(ValueError, match="5 acuity levels"):
        decide_acuity([0.5, 0.5])


def test_feature_values() -> None:
    someone = patient(Category.CARDIAC, heart_rate=110, pain=7)
    assert feature_value("heart_rate", someone) == 110
    assert feature_value("sex_male", someone) == 1.0
    assert feature_value("cat_cardiac", someone) == 1.0
    assert feature_value("cat_stroke", someone) == 0.0
    assert feature_value("arrived_by_ambulance", someone) == 1.0
    with pytest.raises(KeyError, match="cannot provide"):
        feature_value("blood_sugar", someone)


def test_rule_severity_matches_the_triage_rules() -> None:
    assert RuleSeverity().assess(patient()).acuity == 5
    assert RuleSeverity().assess(patient(Category.STROKE)).acuity == 2


def test_trained_severity_model_predicts_and_explains(tmp_path: Path) -> None:
    tiny_severity_model(tmp_path)
    model = load_severity_model(tmp_path)
    assert model.name == "model"

    sick = model.assess(patient(spo2=84))
    well = model.assess(patient(spo2=98))
    assert sick.acuity == 1 and well.acuity == 4
    assert sick.source == "model" and sick.news2 == 3
    assert sick.probabilities is not None and sum(sick.probabilities) == pytest.approx(
        1.0, abs=1e-3
    )
    assert sick.factors and sick.factors[0].label == "Oxygen saturation"


def test_red_flags_override_a_relaxed_model(tmp_path: Path) -> None:
    """The model says 'acuity 4' for normal oxygen. A suspected stroke or an unresponsive
    patient is still treated as urgent, because the rules sit on top of the model."""
    tiny_severity_model(tmp_path)
    model = load_severity_model(tmp_path)
    stroke = model.assess(patient(Category.STROKE, spo2=98))
    assert stroke.acuity == 2 and stroke.red_flags == ("Suspected stroke is time-critical",)
    unresponsive = model.assess(patient(spo2=98, consciousness=Consciousness.UNRESPONSIVE))
    assert unresponsive.acuity == 1
    crashing = model.assess(patient(spo2=98, heart_rate=135, resp_rate=28, systolic_bp=85))
    assert crashing.acuity == 1
    assert crashing.red_flags == ("Early-warning score of 9 (7 or more is an emergency)",)


def test_severity_falls_back_to_rules(tmp_path: Path) -> None:
    assert load_severity_model(tmp_path).name == "rules"  # no files

    tiny_severity_model(tmp_path)
    (tmp_path / SEVERITY_MODEL_FILE).write_text("not a model", encoding="utf-8")
    assert load_severity_model(tmp_path).name == "rules"  # corrupt model

    tiny_severity_model(tmp_path)
    bad_meta = {"features": ["age", "blood_sugar"], "critical_threshold": None}
    (tmp_path / META_FILE).write_text(json.dumps(bad_meta), encoding="utf-8")
    assert load_severity_model(tmp_path).name == "rules"  # wants an input we do not have


def test_a_model_that_fails_mid_use_falls_back_for_that_patient() -> None:
    class Broken:
        name = "model"

        def assess(self, _: Patient) -> None:
            raise RuntimeError("model exploded")

    result = SafeSeverity(Broken()).assess(patient(Category.CARDIAC))  # type: ignore[arg-type]
    assert result.source == "rules" and result.acuity == 2


def test_model_rejects_a_wrong_number_of_classes(tmp_path: Path) -> None:
    rows = np.random.default_rng(0).uniform(size=(50, len(SEVERITY_FEATURES))).astype(np.float32)
    data = xgboost.DMatrix(rows, label=np.arange(50) % 3, feature_names=SEVERITY_FEATURES)
    booster = xgboost.train(
        {"objective": "multi:softprob", "num_class": 3}, data, num_boost_round=3
    )
    booster.save_model(str(tmp_path / SEVERITY_MODEL_FILE))
    (tmp_path / META_FILE).write_text(json.dumps({"features": SEVERITY_FEATURES}), encoding="utf-8")
    with pytest.raises(ValueError, match="unusable prediction"):
        XgbSeverity(tmp_path / SEVERITY_MODEL_FILE, tmp_path / META_FILE).assess(patient())
