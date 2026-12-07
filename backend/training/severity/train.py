"""Trains the severity classifier and compares it with the rule-based baseline.

The model is a small XGBoost classifier that predicts the triage level a nurse assigned
(1 = most urgent ... 5 = least urgent). Two versions are tried, one trained on every
visit and one trained on ambulance arrivals only; the one with the better
quadratic-weighted kappa on the ambulance arrivals of the validation set is kept.
The safety threshold of the decision rule is tuned on those same validation visits.
The test set is used once, at the end, for the kept model and for the rules.

Run from the backend folder:  python -m training.severity.train
(after `python -m training.severity.download` and `python -m training.severity.prepare`)

The safety threshold is a trade-off between missed critical patients and false alarms.
To set it by hand instead of letting the validation set choose:
    python -m training.severity.train --critical-threshold 0.35
"""

from __future__ import annotations

import argparse
import json
import logging
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.metrics import (
    accuracy_score,
    cohen_kappa_score,
    confusion_matrix,
    f1_score,
    fbeta_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split

from app.core.params import ACUITY_LEVELS, MODELS_DIR
from app.domain.models import CRITICAL_ACUITY, Category, Patient, Vitals
from app.domain.triage import apply_red_flags, red_flags, rule_assessment
from app.ml.severity_decide import decide_acuity
from training.severity.download import RAW_DIR, YEARS
from training.severity.prepare import (
    AMBULANCE,
    CATEGORY_FEATURES,
    CATEGORY_MAPPING_NOTE,
    DATASET_NAME,
    FEATURES,
    LABEL,
    VISITS_CSV,
    class_share,
)

logger = logging.getLogger(__name__)

MODEL_PATH = MODELS_DIR / "severity_xgb.json"
META_PATH = MODELS_DIR / "severity_meta.json"
REPORT_PATH = RAW_DIR / "severity_training_report.json"

SEED = 42
VALIDATION_SHARE = 0.15
TEST_SHARE = 0.15
LEVELS = list(range(1, ACUITY_LEVELS + 1))

# One boosting round grows one tree per class, so 80 rounds is the 400-tree limit.
MAX_TREES = 400
MAX_ROUNDS = MAX_TREES // ACUITY_LEVELS
EARLY_STOPPING_ROUNDS = 15
DEPTHS_TRIED = (3, 4, 5, 6)
BOOSTER_PARAMS: dict[str, object] = {
    "objective": "multi:softprob",
    "num_class": ACUITY_LEVELS,
    "eval_metric": "mlogloss",
    "tree_method": "hist",
    "learning_rate": 0.1,
    "subsample": 0.8,
    "colsample_bytree": 0.8,
    "min_child_weight": 5,
    "seed": SEED,
}

F_BETA = 2.0
# At 1.0 the safety margin never fires, so the decision is simply the most likely level.
NO_MARGIN = 1.0
THRESHOLD_GRID = tuple(round(0.05 + 0.01 * step, 2) for step in range(96))
THRESHOLD_RULE = (
    "Chosen on the ambulance arrivals of the validation set: the threshold with the largest "
    "F2 for critical (level 1-2) vs not, among thresholds whose quadratic-weighted kappa is "
    "at least that of the plain most-likely-level decision. Without that guard, F2 alone "
    "picks a threshold that calls most ambulance patients critical."
)
SELECTION_RULE = (
    "Kept the version with the higher quadratic-weighted kappa of the most likely level on "
    "the ambulance arrivals of the validation set. The comparison is made before the safety "
    "threshold because the threshold is tuned to hold kappa at exactly that level."
)

# The rules need every vital sign. Where one was not recorded they get a normal value.
RULE_DEFAULTS: dict[str, float] = {
    "heart_rate": 75,
    "resp_rate": 16,
    "systolic_bp": 120,
    "diastolic_bp": 80,
    "spo2": 98,
    "temperature_c": 37.0,
    "pain": 0,
}


@dataclass(frozen=True)
class Split:
    train: pd.DataFrame
    validation: pd.DataFrame
    test: pd.DataFrame


@dataclass(frozen=True)
class Candidate:
    """One trained model and how it did on the ambulance arrivals of the validation set."""

    name: str
    ambulance_only: bool
    features: tuple[str, ...]
    booster: xgb.Booster
    max_depth: int
    train_rows: int
    validation_logloss: float
    critical_threshold: float
    threshold_curve: tuple[dict[str, float], ...]

    def at_threshold(self, threshold: float) -> dict[str, float]:
        return next(row for row in self.threshold_curve if row["threshold"] == threshold)

    @property
    def ambulance_validation_kappa(self) -> float:
        """Kappa of the most likely level, before the safety threshold is applied."""
        return self.at_threshold(NO_MARGIN)["quadratic_kappa"]


def load_visits(path: Path = VISITS_CSV) -> pd.DataFrame:
    if not path.exists():
        raise FileNotFoundError(f"Missing {path}. Run `python -m training.severity.prepare` first.")
    visits = pd.read_csv(path)
    missing = {*FEATURES, LABEL} - set(visits.columns)
    if missing:
        raise ValueError(f"{path.name} is missing columns: {sorted(missing)}")
    if visits[["age", LABEL, *CATEGORY_FEATURES]].isna().any().any():
        raise ValueError(
            f"{path.name} has gaps in age, {LABEL} or the category columns, which must be "
            "complete. Run `python -m training.severity.prepare` again."
        )
    return visits


def split_visits(visits: pd.DataFrame, seed: int = SEED) -> Split:
    """Train, validation and test parts, each with the same mix of triage levels."""
    held_out = VALIDATION_SHARE + TEST_SHARE
    train, rest = train_test_split(
        visits, test_size=held_out, stratify=visits[LABEL], random_state=seed
    )
    validation, test = train_test_split(
        rest, test_size=TEST_SHARE / held_out, stratify=rest[LABEL], random_state=seed
    )
    return Split(train=train, validation=validation, test=test)


def ambulance_arrivals(table: pd.DataFrame) -> pd.DataFrame:
    return table[table[AMBULANCE] == 1.0]


def to_matrix(table: pd.DataFrame, features: tuple[str, ...]) -> xgb.DMatrix:
    """XGBoost's input format. Levels 1 to 5 become classes 0 to 4; NaN means missing."""
    return xgb.DMatrix(
        table[list(features)].to_numpy(dtype=np.float32),
        label=table[LABEL].to_numpy() - 1,
        feature_names=list(features),
        missing=np.nan,
    )


def fit_booster(
    train: pd.DataFrame, validation: pd.DataFrame, features: tuple[str, ...], max_depth: int
) -> tuple[xgb.Booster, float]:
    """Train with early stopping; returns the model cut back to its best round, and its loss."""
    booster = xgb.train(
        {**BOOSTER_PARAMS, "max_depth": max_depth},
        to_matrix(train, features),
        num_boost_round=MAX_ROUNDS,
        evals=[(to_matrix(validation, features), "validation")],
        early_stopping_rounds=EARLY_STOPPING_ROUNDS,
        verbose_eval=False,
    )
    return booster[: booster.best_iteration + 1], float(booster.best_score)


def fit_best_depth(
    train: pd.DataFrame, validation: pd.DataFrame, features: tuple[str, ...]
) -> tuple[xgb.Booster, int, float]:
    """Try each tree depth and keep the one with the lowest validation loss."""
    fits = {depth: fit_booster(train, validation, features, depth) for depth in DEPTHS_TRIED}
    best_depth = min(fits, key=lambda depth: fits[depth][1])
    booster, loss = fits[best_depth]
    return booster, best_depth, loss


def predict_probabilities(
    booster: xgb.Booster, table: pd.DataFrame, features: tuple[str, ...]
) -> np.ndarray:
    """One row of five probabilities (levels 1 to 5) per visit."""
    return booster.predict(to_matrix(table, features))


def decide_all(probabilities: np.ndarray, critical_threshold: float | None) -> np.ndarray:
    """The live system's decision rule applied to every row."""
    rows = probabilities.tolist()
    return np.array([decide_acuity(row, critical_threshold) for row in rows], dtype=np.int64)


def quadratic_kappa(acuity: np.ndarray, predicted: np.ndarray) -> float:
    return float(cohen_kappa_score(acuity, predicted, weights="quadratic", labels=LEVELS))


def threshold_curve(probabilities: np.ndarray, acuity: np.ndarray) -> tuple[dict[str, float], ...]:
    """What each candidate threshold would do: F2, agreement, and how many are called critical."""
    truly_critical = acuity <= CRITICAL_ACUITY
    rows = []
    for threshold in THRESHOLD_GRID:
        decided = decide_all(probabilities, threshold)
        called_critical = decided <= CRITICAL_ACUITY
        rows.append(
            {
                "threshold": threshold,
                "f2": float(
                    fbeta_score(truly_critical, called_critical, beta=F_BETA, zero_division=0)
                ),
                "quadratic_kappa": quadratic_kappa(acuity, decided),
                "critical_recall": float(np.mean(called_critical[truly_critical])),
                "called_critical_share": float(np.mean(called_critical)),
            }
        )
    return tuple(rows)


def best_f2_threshold(curve: tuple[dict[str, float], ...], kappa_floor: float | None) -> float:
    """The threshold with the largest F2, optionally only among those that keep agreement up.

    Ties go to the higher threshold, which calls fewer patients critical.
    """
    allowed = [row for row in curve if kappa_floor is None or row["quadratic_kappa"] >= kappa_floor]
    if not allowed:  # kappa could not be computed, for example with one level only
        return NO_MARGIN
    best = max(row["f2"] for row in allowed)
    return max(row["threshold"] for row in allowed if row["f2"] == best)


def choose_critical_threshold(curve: tuple[dict[str, float], ...]) -> float:
    """Favour catching critical patients, but never at the cost of overall agreement.

    The floor is the kappa of the plain most-likely-level decision (threshold 1.0).
    """
    floor = next(row["quadratic_kappa"] for row in curve if row["threshold"] == NO_MARGIN)
    return best_f2_threshold(curve, kappa_floor=floor)


def build_candidate(
    name: str, split: Split, ambulance_only: bool, fixed_threshold: float | None = None
) -> Candidate:
    """Train one version and tune its threshold on the validation ambulance arrivals."""
    train = ambulance_arrivals(split.train) if ambulance_only else split.train
    validation = ambulance_arrivals(split.validation) if ambulance_only else split.validation
    features = tuple(f for f in FEATURES if not (ambulance_only and f == AMBULANCE))
    booster, depth, loss = fit_best_depth(train, validation, features)

    arrivals = ambulance_arrivals(split.validation)
    probabilities = predict_probabilities(booster, arrivals, features)
    curve = threshold_curve(probabilities, arrivals[LABEL].to_numpy())
    return Candidate(
        name=name,
        ambulance_only=ambulance_only,
        features=features,
        booster=booster,
        max_depth=depth,
        train_rows=len(train),
        validation_logloss=loss,
        critical_threshold=(
            choose_critical_threshold(curve) if fixed_threshold is None else fixed_threshold
        ),
        threshold_curve=curve,
    )


def patient_from_row(row: dict[str, float]) -> Patient:
    """A visit as the rules expect it: alert, not on oxygen, normal values where missing."""

    def reading(name: str) -> float:
        return RULE_DEFAULTS[name] if np.isnan(row[name]) else row[name]

    category = next(c for c in Category if row[f"cat_{c.value}"] == 1.0)
    vitals = Vitals(
        heart_rate=int(reading("heart_rate")),
        resp_rate=int(reading("resp_rate")),
        systolic_bp=int(reading("systolic_bp")),
        diastolic_bp=int(reading("diastolic_bp")),
        spo2=int(reading("spo2")),
        temperature_c=float(reading("temperature_c")),
        pain=int(reading("pain")),
    )
    return Patient(
        age=int(row["age"]),
        sex="M" if row["sex_male"] == 1.0 else "F",
        category=category,
        vitals=vitals,
    )


def patients(table: pd.DataFrame) -> list[Patient]:
    columns = ["age", "sex_male", *RULE_DEFAULTS, *CATEGORY_FEATURES]
    return [patient_from_row(row) for row in table[columns].to_dict("records")]


def rule_acuity(table: pd.DataFrame) -> np.ndarray:
    """The rule-based baseline (NEWS2 plus red flags) for every visit."""
    return np.array([rule_assessment(p).acuity for p in patients(table)], dtype=np.int64)


def with_red_flags(table: pd.DataFrame, from_model: np.ndarray) -> np.ndarray:
    """The model's level after the live system's red-flag rules, which only raise urgency."""
    levels = [
        apply_red_flags(int(level), red_flags(patient))[0]
        for level, patient in zip(from_model, patients(table), strict=True)
    ]
    return np.array(levels, dtype=np.int64)


def score(
    acuity: np.ndarray, predicted: np.ndarray, critical_probability: np.ndarray | None = None
) -> dict[str, float]:
    """The headline numbers for one set of predictions."""
    truly_critical = acuity <= CRITICAL_ACUITY
    called_critical = predicted <= CRITICAL_ACUITY
    numbers = {
        "accuracy": accuracy_score(acuity, predicted),
        "macro_f1": f1_score(acuity, predicted, labels=LEVELS, average="macro", zero_division=0),
        "quadratic_kappa": quadratic_kappa(acuity, predicted),
        "under_triage_rate": np.mean(predicted > acuity),
        "over_triage_rate": np.mean(predicted < acuity),
        "critical_recall": np.mean(called_critical[truly_critical]),
        "critical_precision": np.mean(truly_critical[called_critical])
        if called_critical.any()
        else 0.0,
        "called_critical_share": np.mean(called_critical),
    }
    if critical_probability is not None:
        numbers["critical_roc_auc"] = roc_auc_score(truly_critical, critical_probability)
    return {name: round(float(value), 4) for name, value in numbers.items()}


def confusion(acuity: np.ndarray, predicted: np.ndarray) -> list[list[int]]:
    """5x5 counts: row = level the nurse gave, column = level predicted."""
    return confusion_matrix(acuity, predicted, labels=LEVELS).tolist()


def evaluate(table: pd.DataFrame, model: Candidate) -> dict[str, object]:
    """The model and the rules on the same visits."""
    acuity = table[LABEL].to_numpy()
    probabilities = predict_probabilities(model.booster, table, model.features)
    from_model = decide_all(probabilities, model.critical_threshold)
    from_rules = rule_acuity(table)
    return {
        "rows": len(table),
        "model": score(acuity, from_model, probabilities[:, :CRITICAL_ACUITY].sum(axis=1)),
        "rules": score(acuity, from_rules),
        "confusion_model": confusion(acuity, from_model),
        "confusion_rules": confusion(acuity, from_rules),
    }


def score_as_deployed(table: pd.DataFrame, model: Candidate) -> dict[str, float]:
    """The model followed by the red-flag rules, as the live system combines them."""
    probabilities = predict_probabilities(model.booster, table, model.features)
    from_model = decide_all(probabilities, model.critical_threshold)
    return score(table[LABEL].to_numpy(), with_red_flags(table, from_model))


def feature_importance(model: Candidate) -> list[dict[str, object]]:
    """Average gain of the splits on each feature, largest first (0 when never used)."""
    gains = model.booster.get_score(importance_type="gain")
    ranked = sorted(model.features, key=lambda name: gains.get(name, 0.0), reverse=True)
    return [{"feature": name, "gain": round(float(gains.get(name, 0.0)), 4)} for name in ranked]


def build_meta(model: Candidate, split: Split) -> dict[str, object]:
    """Everything the live system needs to know about the saved model. Uses the test set."""
    return {
        "features": list(model.features),
        "critical_threshold": model.critical_threshold,
        "trained_on": {
            "dataset": DATASET_NAME,
            "years": [files.year for files in YEARS],
            "rows": model.train_rows,
            "ambulance_only": model.ambulance_only,
        },
        "category_mapping": CATEGORY_MAPPING_NOTE,
        "metrics": {
            "overall": evaluate(split.test, model),
            "ambulance": evaluate(ambulance_arrivals(split.test), model),
            "class_share": class_share(split.test[LABEL]),
        },
        "feature_importance": feature_importance(model),
    }


def rounded(row: dict[str, float]) -> dict[str, float]:
    return {name: round(value, 4) for name, value in row.items()}


def describe_candidate(candidate: Candidate) -> dict[str, object]:
    """How one version did on the validation set (ambulance arrivals for the thresholds)."""
    rounds = candidate.booster.num_boosted_rounds()
    f2_only = best_f2_threshold(candidate.threshold_curve, kappa_floor=None)
    return {
        "name": candidate.name,
        "ambulance_only": candidate.ambulance_only,
        "train_rows": candidate.train_rows,
        "max_depth": candidate.max_depth,
        "boosting_rounds": rounds,
        "trees": rounds * ACUITY_LEVELS,
        "validation_logloss": round(candidate.validation_logloss, 4),
        "chosen": rounded(candidate.at_threshold(candidate.critical_threshold)),
        "most_likely_level_only": rounded(candidate.at_threshold(NO_MARGIN)),
        "f2_without_guard": rounded(candidate.at_threshold(f2_only)),
    }


def build_report(
    candidates: list[Candidate], kept: Candidate, split: Split, threshold_rule: str
) -> dict[str, object]:
    """How the kept model was chosen, plus its test result with the red flags on top."""
    parts = {"train": split.train, "validation": split.validation, "test": split.test}
    return {
        "seed": SEED,
        "split_rows": {name: len(part) for name, part in parts.items()},
        "split_ambulance_rows": {name: len(ambulance_arrivals(p)) for name, p in parts.items()},
        "booster_params": BOOSTER_PARAMS,
        "depths_tried": list(DEPTHS_TRIED),
        "threshold_rule": threshold_rule,
        "selection_rule": SELECTION_RULE,
        "candidates": [describe_candidate(candidate) for candidate in candidates],
        "kept": kept.name,
        "test_model_with_red_flags": {
            "overall": score_as_deployed(split.test, kept),
            "ambulance": score_as_deployed(ambulance_arrivals(split.test), kept),
        },
        "kept_threshold_curve": [rounded(row) for row in kept.threshold_curve],
        "rule_defaults_for_missing_values": RULE_DEFAULTS,
    }


def check_saved_model(path: Path, model: Candidate, sample: pd.DataFrame) -> None:
    """Reload a saved file and make sure it predicts exactly what was evaluated."""
    reloaded = xgb.Booster()
    reloaded.load_model(path)
    expected = predict_probabilities(model.booster, sample, model.features)
    rows = sample[list(model.features)].to_numpy(dtype=np.float32)
    if not np.allclose(reloaded.inplace_predict(rows), expected, atol=1e-6):
        raise RuntimeError(f"{path.name} does not reproduce the trained model's predictions")


def save_checked_model(model: Candidate, sample: pd.DataFrame) -> None:
    """Save beside the final file, check the copy, and only then replace the final file."""
    staged = MODEL_PATH.with_name(f"staged_{MODEL_PATH.name}")
    try:
        model.booster.save_model(staged)
        check_saved_model(staged, model, sample)
        staged.replace(MODEL_PATH)
    finally:
        staged.unlink(missing_ok=True)


def write_json(path: Path, content: dict[str, object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(content, indent=2), encoding="utf-8")


def threshold_on_grid(text: str) -> float:
    """Command-line check: the hand-set threshold must be one the curve was computed for."""
    value = round(float(text), 2)
    if value not in THRESHOLD_GRID:
        raise argparse.ArgumentTypeError(
            f"choose a threshold between {THRESHOLD_GRID[0]} and {THRESHOLD_GRID[-1]}"
        )
    return value


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--critical-threshold",
        type=threshold_on_grid,
        default=None,
        help="set the safety threshold by hand instead of choosing it on the validation set",
    )
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    fixed = parse_arguments().critical_threshold
    threshold_rule = THRESHOLD_RULE if fixed is None else f"Set by hand to {fixed}."
    split = split_visits(load_visits())
    candidates = [
        build_candidate("all visits", split, ambulance_only=False, fixed_threshold=fixed),
        build_candidate(
            "ambulance arrivals only", split, ambulance_only=True, fixed_threshold=fixed
        ),
    ]
    for candidate in candidates:
        logger.info("Candidate: %s", describe_candidate(candidate))
    kept = max(candidates, key=lambda candidate: candidate.ambulance_validation_kappa)
    logger.info("Kept: %s", kept.name)

    # Everything is computed before anything is written, so a failure cannot leave a new
    # model next to an old description of it.
    meta = build_meta(kept, split)
    report = build_report(candidates, kept, split, threshold_rule)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    save_checked_model(kept, split.validation.head(200))
    write_json(META_PATH, meta)
    write_json(REPORT_PATH, report)
    for part in ("overall", "ambulance"):
        logger.info("Test, %s, model: %s", part, meta["metrics"][part]["model"])
        logger.info("Test, %s, rules: %s", part, meta["metrics"][part]["rules"])
    logger.info("Wrote %s, %s and %s", MODEL_PATH.name, META_PATH.name, REPORT_PATH.name)


if __name__ == "__main__":
    main()
