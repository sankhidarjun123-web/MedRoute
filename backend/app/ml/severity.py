"""Estimating how urgent a patient is.

Two interchangeable estimators:

    rules   NEWS2 plus red-flag rules (app/domain/triage.py). No training needed.
    model   An XGBoost classifier trained on real emergency-department triage records.

Either way, the red-flag rules are applied on top: they can only make a patient more
urgent, never less. The model can therefore never talk the system out of treating an
unresponsive patient or a suspected stroke as urgent.
"""

from __future__ import annotations

import json
import logging
import math
from pathlib import Path
from typing import Protocol

import numpy as np

from app.core.params import MODELS_DIR
from app.domain.models import Assessment, Category, Factor, Patient
from app.domain.triage import apply_red_flags, early_warning_score, red_flags, rule_assessment
from app.ml.severity_decide import decide_acuity

log = logging.getLogger(__name__)

MODEL_FILE = "severity_xgb.json"
META_FILE = "severity_meta.json"

FEATURE_LABELS = {
    "age": "Age",
    "sex_male": "Sex",
    "heart_rate": "Heart rate",
    "resp_rate": "Breathing rate",
    "systolic_bp": "Blood pressure (upper)",
    "diastolic_bp": "Blood pressure (lower)",
    "spo2": "Oxygen saturation",
    "temperature_c": "Temperature",
    "pain": "Pain score",
    "arrived_by_ambulance": "Arrived by ambulance",
}
CATEGORY_LABEL = "Type of emergency"


class SeverityModel(Protocol):
    name: str

    def assess(self, patient: Patient) -> Assessment: ...


class RuleSeverity:
    name = "rules"

    def assess(self, patient: Patient) -> Assessment:
        return rule_assessment(patient)


def feature_value(name: str, patient: Patient) -> float:
    """The value of one named model input for this patient."""
    vitals = patient.vitals
    direct = {
        "age": patient.age,
        "sex_male": 1.0 if patient.sex == "M" else 0.0,
        "heart_rate": vitals.heart_rate,
        "resp_rate": vitals.resp_rate,
        "systolic_bp": vitals.systolic_bp,
        "diastolic_bp": vitals.diastolic_bp,
        "spo2": vitals.spo2,
        "temperature_c": vitals.temperature_c,
        "pain": vitals.pain,
        "arrived_by_ambulance": 1.0,
    }
    if name in direct:
        return float(direct[name])
    if name.startswith("cat_"):
        return 1.0 if Category(name.removeprefix("cat_")) is patient.category else 0.0
    raise KeyError(f"the severity model expects an input this system cannot provide: {name}")


class XgbSeverity:
    name = "model"

    def __init__(self, model_path: Path, meta_path: Path) -> None:
        import xgboost

        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        self._features: list[str] = list(meta["features"])
        self._threshold: float | None = meta.get("critical_threshold")
        self._xgboost = xgboost
        self._booster = xgboost.Booster()
        self._booster.load_model(str(model_path))
        self._booster.set_param({"nthread": 1})  # one patient at a time: one thread is fastest
        # Fail now, not mid-emergency, if the model wants an input we cannot supply.
        probe = Patient(40, "F", Category.GENERAL, rule_probe_vitals())
        for name in self._features:
            feature_value(name, probe)

    def _row(self, patient: Patient) -> np.ndarray:
        return np.array(
            [[feature_value(name, patient) for name in self._features]], dtype=np.float32
        )

    def _factors(self, row: np.ndarray, level: int, top: int = 4) -> tuple[Factor, ...]:
        """Which inputs pushed the model towards the level it chose (exact SHAP for trees)."""
        data = self._xgboost.DMatrix(row, feature_names=self._features)
        contributions = self._booster.predict(data, pred_contribs=True)[0][level - 1][:-1]
        merged: dict[str, float] = {}
        for name, value in zip(self._features, contributions, strict=True):
            label = CATEGORY_LABEL if name.startswith("cat_") else FEATURE_LABELS.get(name, name)
            merged[label] = merged.get(label, 0.0) + float(value)
        ranked = sorted(merged.items(), key=lambda pair: abs(pair[1]), reverse=True)[:top]
        return tuple(Factor(name=label, label=label, impact=impact) for label, impact in ranked)

    def assess(self, patient: Patient) -> Assessment:
        row = self._row(patient)
        probabilities = [float(p) for p in self._booster.inplace_predict(row)[0]]
        if len(probabilities) != 5 or any(math.isnan(p) for p in probabilities):
            raise ValueError("the severity model returned an unusable prediction")
        predicted = decide_acuity(probabilities, self._threshold)
        acuity, applied = apply_red_flags(predicted, red_flags(patient))
        return Assessment(
            acuity=acuity,
            news2=early_warning_score(patient),
            source="model",
            red_flags=applied,
            probabilities=tuple(probabilities),
            factors=self._factors(row, predicted),
        )


def rule_probe_vitals():  # noqa: ANN201 - tiny helper, avoids a circular import at module load
    from app.domain.models import Vitals

    return Vitals(heart_rate=75, resp_rate=16, systolic_bp=120, spo2=98, temperature_c=37.0)


class SafeSeverity:
    """Uses the model, and quietly falls back to the rules if the model ever fails."""

    def __init__(self, model: SeverityModel) -> None:
        self._model = model
        self._rules = RuleSeverity()
        self.name = model.name

    def assess(self, patient: Patient) -> Assessment:
        try:
            return self._model.assess(patient)
        except Exception:
            log.exception("Severity model failed; using the rule-based estimate for this patient.")
            return self._rules.assess(patient)


def load_severity_model(models_dir: Path = MODELS_DIR) -> SeverityModel:
    """The trained model if its files are present and loadable, otherwise the rules."""
    model_path, meta_path = models_dir / MODEL_FILE, models_dir / META_FILE
    if not (model_path.exists() and meta_path.exists()):
        log.warning("No severity model in %s; using the rule-based estimate.", models_dir)
        return RuleSeverity()
    try:
        return SafeSeverity(XgbSeverity(model_path, meta_path))
    except Exception:
        log.exception("Could not load the severity model; using the rule-based estimate.")
        return RuleSeverity()
