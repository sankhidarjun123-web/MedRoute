from __future__ import annotations

import math
from pathlib import Path

import pytest

from app.core.city import City
from app.core.params import WorldParams
from app.domain.requirements import RequirementTable
from app.ml.forecast import PersistenceForecaster
from app.routing.travel import TravelTimes
from app.sim.streams import Scenario
from experiments.metrics import (
    METRIC_LABELS,
    RunMetrics,
    aggregate,
    mean_and_interval,
    paired_difference,
    summarise,
)
from experiments.policies import POLICIES, policy_named
from experiments.report import cell, write_markdown
from experiments.run import SWEEPS, Job, apply_overrides, assemble, build_jobs
from experiments.scenarios import standard_scenarios
from experiments.simulate import simulate


def metrics(time_to_care: float, cases: int = 100) -> RunMetrics:
    return RunMetrics(cases, time_to_care, time_to_care * 3, 90.0, 5.0, 30.0, 7.0, 2.0, 0.2, 0)


# ------------------------------------------------------------------ metrics


def test_mean_and_interval() -> None:
    result = mean_and_interval([10.0, 12.0, 14.0])
    assert result["mean"] == 12.0 and result["n"] == 3
    assert result["ci95"] == pytest.approx(4.968, abs=0.01)  # t(0.975, 2) x 2 / sqrt(3)
    assert math.isnan(mean_and_interval([5.0])["ci95"])
    assert mean_and_interval([float("nan")])["n"] == 0
    assert mean_and_interval([4.0, float("nan"), 6.0])["mean"] == 5.0


def test_aggregate_covers_every_reported_metric() -> None:
    result = aggregate([metrics(10), metrics(14)])
    assert set(result) == set(METRIC_LABELS)
    assert result["mean_time_to_care"]["mean"] == 12.0


def test_paired_difference_is_seed_by_seed() -> None:
    faster = [metrics(10), metrics(20), metrics(30)]
    baseline = [metrics(15), metrics(25), metrics(35)]
    result = paired_difference(faster, baseline)["mean_time_to_care"]
    assert result["mean"] == -5.0
    assert result["ci95"] == pytest.approx(0.0, abs=1e-9)  # the same gap on every seed
    with pytest.raises(ValueError, match="same seeds"):
        paired_difference(faster, baseline[:2])


def test_summarise_a_real_run(
    city: City, params: WorldParams, table: RequirementTable, travel: TravelTimes
) -> None:
    simulation = simulate(
        city,
        params,
        table,
        travel,
        policy_named("medroute_current"),
        PersistenceForecaster(),
        Scenario("normal", "Normal"),
        seed=5,
        days=2,
    )
    result = summarise(simulation)
    assert result.cases > 50
    assert 0 < result.mean_time_to_care <= result.p95_time_to_care
    assert 0 <= result.transferred <= 100 and 0 <= result.arrived_full <= 100
    assert result.load_imbalance >= 0
    assert set(result.as_dict()) >= set(METRIC_LABELS)
    with pytest.raises(ValueError, match="no measured outcomes"):
        summarise(simulation, warmup_days=5)


# ------------------------------------------------------------------ set-up


def test_standard_scenarios(city: City) -> None:
    scenarios = standard_scenarios(city)
    assert set(scenarios) == {"normal", "surge", "outage"}
    assert scenarios["surge"].mass_casualty is not None
    largest = max(city.hospitals, key=lambda h: h.er_bays)
    assert scenarios["outage"].closures[0].hospital_id == largest.id


def test_parameter_overrides(params: WorldParams) -> None:
    changed = apply_overrides(
        params, (("decision.info_delay_minutes", 0), ("transfer.delay_minutes", 60.0))
    )
    assert changed.decision.info_delay_minutes == 0 and changed.transfer.delay_minutes == 60.0
    assert params.transfer.delay_minutes != 60.0
    assert apply_overrides(params, ()) == params
    with pytest.raises(KeyError, match="unknown parameter"):
        apply_overrides(params, (("decision.telepathy", 1),))


def test_job_list_covers_every_combination() -> None:
    main_only = build_jobs(seeds=2, sweep_seeds=1, with_sweeps=False)
    assert len(main_only) == len(POLICIES) * 3 * 2
    assert {job.group for job in main_only} == {"main"}

    everything = build_jobs(seeds=2, sweep_seeds=1, with_sweeps=True)
    extra = sum(len(p) * len(s) * len(v) for _, p, s, v in SWEEPS.values())
    assert len(everything) == len(main_only) + extra
    assert len(set(everything)) == len(everything)


def test_unknown_policy() -> None:
    with pytest.raises(KeyError, match="unknown policy"):
        policy_named("teleport")


# ------------------------------------------------------------------- report


def test_cell_formatting() -> None:
    assert cell({"mean": 12.34, "ci95": 0.56}) == "12.3 ± 0.6"
    assert cell({"mean": 12.34, "ci95": float("nan")}) == "12.3"
    assert cell({"mean": float("nan"), "ci95": float("nan")}) == "n/a"
    assert cell({"mean": None, "ci95": None}) == "n/a"
    assert cell({"mean": 12.34, "ci95": None}) == "12.3"


def test_nan_never_reaches_a_json_file() -> None:
    import json

    from experiments.metrics import json_safe

    document = {
        "a": float("nan"),
        "b": [1.5, float("nan"), {"c": float("nan")}],
        "d": "text",
        "e": (2, float("nan")),
    }
    cleaned = json_safe(document)
    assert cleaned == {"a": None, "b": [1.5, None, {"c": None}], "d": "text", "e": [2, None]}
    json.dumps(cleaned, allow_nan=False)  # would raise if a NaN had survived


def test_results_document_and_markdown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, city: City
) -> None:
    """Assemble a results document from hand-made numbers and render it."""
    monkeypatch.setattr("experiments.run.load_city", lambda: city)
    results = {}
    for scenario in ("normal", "surge", "outage"):
        for offset, policy in enumerate(POLICIES):
            results[("main", "default", scenario, policy.name)] = [
                metrics(30 - offset * 3),
                metrics(32 - offset * 3),
            ]
    _, policies, scenarios, variants = SWEEPS["transfer_delay"]
    for label, _, _ in variants:
        for policy in policies:
            results[("transfer_delay", label, scenarios[0], policy)] = [metrics(20), metrics(22)]

    document = assemble(results, seeds=2, sweep_seeds=2)
    assert document["meta"]["seeds"] == 2 and document["meta"]["cases_per_run"]["normal"] == 100
    assert document["main"]["normal"]["nearest"]["mean_time_to_care"]["mean"] == 31.0
    assert document["versus_nearest"]["normal"]["nearest"]["mean_time_to_care"]["mean"] == 0.0
    assert document["versus_nearest"]["normal"]["oracle"]["mean_time_to_care"]["mean"] == -15.0
    assert list(document["sweeps"]) == ["transfer_delay"]

    path = tmp_path / "experiments.md"
    write_markdown(document, path)
    text = path.read_text(encoding="utf-8")
    assert "| Nearest hospital | 31.0 ± 12.7 |" in text
    assert "## Sensitivity to assumptions" in text and "Minutes lost arranging a transfer" in text
    assert "All data is simulated." in text


def test_a_job_is_hashable_and_comparable() -> None:
    assert Job("main", "default", "nearest", "normal", 1) == Job(
        "main", "default", "nearest", "normal", 1
    )
