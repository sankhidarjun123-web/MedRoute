"""The pure helpers of severity training: split, threshold choice, scores, the baseline.

No dataset and no trained model needed.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from app.domain.models import Category
from training.severity.prepare import AMBULANCE, CATEGORY_FEATURES, FEATURES, LABEL
from training.severity.train import (
    NO_MARGIN,
    RULE_DEFAULTS,
    THRESHOLD_GRID,
    ambulance_arrivals,
    best_f2_threshold,
    choose_critical_threshold,
    confusion,
    decide_all,
    load_visits,
    patient_from_row,
    rule_acuity,
    score,
    split_visits,
    threshold_curve,
    with_red_flags,
)

NAN = float("nan")


def visit(category: Category = Category.GENERAL, **changes: float) -> dict[str, float]:
    """One prepared row: a 40-year-old woman, normal vital signs, no pain, by ambulance."""
    row = {
        "age": 40.0,
        "sex_male": 0.0,
        "heart_rate": 75.0,
        "resp_rate": 16.0,
        "systolic_bp": 120.0,
        "diastolic_bp": 80.0,
        "spo2": 98.0,
        "temperature_c": 37.0,
        "pain": 0.0,
        **{name: 0.0 for name in CATEGORY_FEATURES},
        AMBULANCE: 1.0,
        LABEL: 3,
    }
    return {**row, f"cat_{category.value}": 1.0, **changes}


def synthetic_visits(rows_per_level: int = 40) -> pd.DataFrame:
    rows = [visit(**{LABEL: level}) for level in range(1, 6) for _ in range(rows_per_level)]
    return pd.DataFrame(rows)


# --- loading ------------------------------------------------------------------------


def test_loading_explains_how_to_create_a_missing_table(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="training.severity.prepare"):
        load_visits(tmp_path / "absent.csv")


def test_loading_rejects_a_table_without_the_contract_columns(tmp_path: Path) -> None:
    path = tmp_path / "visits.csv"
    synthetic_visits(1).drop(columns=["spo2"]).to_csv(path, index=False)

    with pytest.raises(ValueError, match="spo2"):
        load_visits(path)


def test_loading_rejects_a_missing_age(tmp_path: Path) -> None:
    path = tmp_path / "visits.csv"
    pd.DataFrame([visit(age=NAN)]).to_csv(path, index=False)

    with pytest.raises(ValueError, match="age"):
        load_visits(path)


def test_loading_keeps_missing_vital_signs(tmp_path: Path) -> None:
    path = tmp_path / "visits.csv"
    pd.DataFrame([visit(spo2=NAN, pain=NAN)]).to_csv(path, index=False)

    loaded = load_visits(path)

    assert math.isnan(loaded.loc[0, "spo2"]) and math.isnan(loaded.loc[0, "pain"])


# --- split --------------------------------------------------------------------------


def test_split_is_70_15_15_and_uses_every_visit_once() -> None:
    visits = synthetic_visits()

    split = split_visits(visits)

    assert (len(split.train), len(split.validation), len(split.test)) == (140, 30, 30)
    used = sorted([*split.train.index, *split.validation.index, *split.test.index])
    assert used == list(visits.index)


def test_split_keeps_the_mix_of_triage_levels() -> None:
    split = split_visits(synthetic_visits())

    for part in (split.train, split.validation, split.test):
        assert part[LABEL].value_counts(normalize=True).round(2).tolist() == [0.2] * 5


def test_split_is_repeatable() -> None:
    visits = synthetic_visits()

    assert list(split_visits(visits).test.index) == list(split_visits(visits).test.index)


def test_ambulance_arrivals_leave_out_walk_ins_and_unknowns() -> None:
    table = pd.DataFrame([visit(), visit(**{AMBULANCE: 0.0}), visit(**{AMBULANCE: NAN})])

    assert len(ambulance_arrivals(table)) == 1


# --- decision rule and threshold ----------------------------------------------------

LIKELY_URGENT = [0.05, 0.25, 0.60, 0.08, 0.02]  # most likely level 3, 30% chance of critical
CLEARLY_MINOR = [0.01, 0.02, 0.17, 0.70, 0.10]


def test_decisions_use_the_live_decision_rule() -> None:
    probabilities = np.array([LIKELY_URGENT, CLEARLY_MINOR])

    assert decide_all(probabilities, None).tolist() == [3, 4]
    assert decide_all(probabilities, 0.30).tolist() == [2, 4]
    assert decide_all(probabilities, NO_MARGIN).tolist() == [3, 4]


def test_threshold_grid_ends_with_the_no_margin_setting() -> None:
    assert THRESHOLD_GRID[-1] == NO_MARGIN
    assert all(0 < threshold <= 1 for threshold in THRESHOLD_GRID)


def curve_row(threshold: float, f2: float, kappa: float) -> dict[str, float]:
    return {"threshold": threshold, "f2": f2, "quadratic_kappa": kappa}


def test_f2_alone_picks_the_most_sensitive_threshold() -> None:
    curve = (curve_row(0.2, 0.7, 0.1), curve_row(0.3, 0.6, 0.3), curve_row(NO_MARGIN, 0.3, 0.2))

    assert best_f2_threshold(curve, kappa_floor=None) == 0.2


def test_chosen_threshold_never_costs_agreement() -> None:
    curve = (curve_row(0.2, 0.7, 0.1), curve_row(0.3, 0.6, 0.3), curve_row(NO_MARGIN, 0.3, 0.2))

    assert choose_critical_threshold(curve) == 0.3


def test_ties_go_to_the_higher_threshold() -> None:
    curve = (curve_row(0.3, 0.6, 0.3), curve_row(0.4, 0.6, 0.3), curve_row(NO_MARGIN, 0.3, 0.2))

    assert choose_critical_threshold(curve) == 0.4


def test_no_margin_is_chosen_when_every_threshold_hurts_agreement() -> None:
    curve = (curve_row(0.2, 0.7, 0.1), curve_row(NO_MARGIN, 0.3, 0.2))

    assert choose_critical_threshold(curve) == NO_MARGIN


def test_no_margin_is_chosen_when_agreement_cannot_be_measured() -> None:
    curve = (curve_row(0.2, 0.7, NAN), curve_row(NO_MARGIN, 0.3, NAN))

    assert choose_critical_threshold(curve) == NO_MARGIN


def test_threshold_curve_reports_recall_and_volume() -> None:
    probabilities = np.array([LIKELY_URGENT, CLEARLY_MINOR])
    acuity = np.array([2, 4])

    curve = threshold_curve(probabilities, acuity)
    at_30 = next(row for row in curve if row["threshold"] == 0.30)
    plain = next(row for row in curve if row["threshold"] == NO_MARGIN)

    assert len(curve) == len(THRESHOLD_GRID)
    assert (at_30["critical_recall"], at_30["called_critical_share"]) == (1.0, 0.5)
    assert (plain["critical_recall"], plain["called_critical_share"]) == (0.0, 0.0)


# --- scores -------------------------------------------------------------------------


def test_scores_for_a_hand_checked_example() -> None:
    acuity = np.array([1, 2, 3, 4, 5, 3])
    predicted = np.array([1, 3, 3, 3, 5, 2])

    numbers = score(acuity, predicted)

    assert numbers["accuracy"] == pytest.approx(3 / 6, abs=1e-4)
    assert numbers["under_triage_rate"] == pytest.approx(1 / 6, abs=1e-4)  # level 2 called 3
    assert numbers["over_triage_rate"] == pytest.approx(2 / 6, abs=1e-4)  # 4 called 3, 3 called 2
    assert numbers["critical_recall"] == pytest.approx(1 / 2, abs=1e-4)
    assert numbers["critical_precision"] == pytest.approx(1 / 2, abs=1e-4)
    assert numbers["called_critical_share"] == pytest.approx(2 / 6, abs=1e-4)
    assert "critical_roc_auc" not in numbers


def test_perfect_predictions_score_one() -> None:
    acuity = np.array([1, 2, 3, 4, 5])

    numbers = score(acuity, acuity, critical_probability=np.array([0.9, 0.8, 0.2, 0.1, 0.0]))

    assert numbers["accuracy"] == 1.0
    assert numbers["macro_f1"] == 1.0
    assert numbers["quadratic_kappa"] == 1.0
    assert numbers["critical_roc_auc"] == 1.0


def test_confusion_has_nurse_levels_as_rows() -> None:
    table = confusion(np.array([1, 1, 5]), np.array([1, 2, 5]))

    assert len(table) == 5 and all(len(row) == 5 for row in table)
    assert table[0][:2] == [1, 1]
    assert table[4][4] == 1


# --- the rule-based baseline --------------------------------------------------------


def test_missing_readings_get_normal_values_for_the_rules() -> None:
    row = visit(heart_rate=NAN, resp_rate=NAN, systolic_bp=NAN, diastolic_bp=NAN, spo2=NAN)
    patient = patient_from_row({**row, "temperature_c": NAN, "pain": NAN})

    vitals = patient.vitals
    assert (vitals.heart_rate, vitals.resp_rate) == (75, 16)
    assert (vitals.systolic_bp, vitals.diastolic_bp) == (120, 80)
    assert (vitals.spo2, vitals.temperature_c, vitals.pain) == (98, 37.0, 0)
    assert not vitals.on_oxygen
    assert vitals.consciousness.value == "alert"
    assert not any(math.isnan(value) for value in RULE_DEFAULTS.values())


def test_patient_keeps_recorded_values_sex_and_category() -> None:
    patient = patient_from_row(visit(Category.STROKE, sex_male=1.0, heart_rate=130.0, pain=9.0))

    assert (patient.age, patient.sex, patient.category) == (40, "M", Category.STROKE)
    assert (patient.vitals.heart_rate, patient.vitals.pain) == (130, 9)


def test_rules_run_on_a_prepared_table() -> None:
    table = pd.DataFrame([visit(), visit(Category.CARDIAC), visit(spo2=85.0, heart_rate=140.0)])

    levels = rule_acuity(table)

    assert levels[0] == 5  # nothing abnormal
    assert levels[1] == 2  # suspected heart attack is a red flag
    assert levels[2] <= 2  # very low oxygen and a racing heart


def test_red_flags_only_raise_the_models_level() -> None:
    table = pd.DataFrame([visit(Category.CARDIAC), visit(Category.CARDIAC), visit()])

    assert with_red_flags(table, np.array([4, 1, 4])).tolist() == [2, 1, 4]


def test_feature_contract_matches_what_the_tests_build() -> None:
    assert set(FEATURES) <= set(visit())
