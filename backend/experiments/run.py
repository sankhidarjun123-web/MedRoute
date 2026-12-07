"""Runs the policy comparison and writes the results the paper is built on.

From the backend folder:

    python -m experiments.run              the full study (about five minutes)
    python -m experiments.run --quick      a small run to check everything works

Output: backend/results/experiments.json and backend/results/experiments.md

Design of the study:
  * every policy faces the identical stream of emergencies for a given seed
  * day 0 is a warm-up and is not measured; days 1 and 2 are
  * results are averaged over many seeds, with 95% confidence intervals
"""

from __future__ import annotations

import os

# Each simulation runs in its own process. Stop the numerical libraries from also
# starting a thread per core inside every one of them, which makes everything crawl.
# This must happen before those libraries are imported.
for _variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_variable, "1")

import argparse
import json
import logging
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path

from app.core.city import City, load_city
from app.core.params import REPO_ROOT, WorldParams, load_world_params
from app.domain.requirements import load_requirements
from app.ml.forecast import Forecaster, load_forecaster
from app.routing.travel import TravelTimes
from experiments.metrics import (
    LOWER_IS_BETTER,
    METRIC_LABELS,
    RunMetrics,
    aggregate,
    json_safe,
    paired_difference,
    summarise,
)
from experiments.policies import POLICIES, policy_named
from experiments.report import write_markdown
from experiments.scenarios import standard_scenarios
from experiments.simulate import simulate

log = logging.getLogger("experiments")

RESULTS_DIR = REPO_ROOT / "backend" / "results"
DAYS = 3
MEDROUTE_POLICIES = ("medroute_current", "medroute_seasonal", "medroute_xgb")
CORE_POLICIES = ("nearest", "nearest_capable", "medroute_xgb")

# Each sweep varies one assumption and re-runs a few policies.
# (title, policies, scenarios, list of (label, parameter overrides, demand factor))
SWEEPS = {
    "info_delay": (
        "How old the hospital status reports are (minutes)",
        MEDROUTE_POLICIES + ("nearest_capable",),
        ("normal", "surge"),
        [(str(d), {"decision.info_delay_minutes": d}, 1.0) for d in (0, 5, 10, 15, 30)],
    ),
    "reroute_rule": (
        "Rule for changing destination mid-journey",
        ("medroute_xgb",),
        ("surge", "outage"),
        [
            ("Never switch", {"decision.reroute_min_gain_minutes": 1e9}, 1.0),
            (
                "Switch for any gain",
                {
                    "decision.reroute_min_gain_minutes": 0.0,
                    "decision.reroute_gain_fraction": 0.0,
                    "decision.no_switch_zone_minutes": 0.0,
                },
                1.0,
            ),
            ("Threshold (default)", {}, 1.0),
        ],
    ),
    "transfer_delay": (
        "Minutes lost arranging a transfer",
        CORE_POLICIES,
        ("normal",),
        [(str(d), {"transfer.delay_minutes": float(d)}, 1.0) for d in (15, 30, 60)],
    ),
    "demand": (
        "Overall demand compared with normal",
        CORE_POLICIES,
        ("normal",),
        [(f"{int(f * 100)}%", {}, f) for f in (0.8, 1.0, 1.2)],
    ),
}


@dataclass(frozen=True)
class Job:
    group: str  # "main" or a sweep name
    variant: str
    policy: str
    scenario: str
    seed: int
    overrides: tuple[tuple[str, float], ...] = ()
    demand_factor: float = 1.0


def apply_overrides(params: WorldParams, overrides: tuple[tuple[str, float], ...]) -> WorldParams:
    """A copy of the parameters with dotted settings such as 'transfer.delay_minutes' replaced."""
    by_section: dict[str, dict[str, float]] = defaultdict(dict)
    for path, value in overrides:
        section, _, field = path.partition(".")
        if not hasattr(params, section) or not hasattr(getattr(params, section), field):
            raise KeyError(f"unknown parameter: {path}")
        by_section[section][field] = value
    updates = {
        section: getattr(params, section).model_copy(update=changes)
        for section, changes in by_section.items()
    }
    return params.model_copy(update=updates)


@lru_cache(maxsize=1)
def _city_and_travel() -> tuple[City, TravelTimes]:
    city, params = load_city(), load_world_params()
    return city, TravelTimes(city.graph, [h.node for h in city.hospitals], params.traffic)


@lru_cache(maxsize=4)
def _forecaster(name: str) -> Forecaster:
    return load_forecaster(name)


def run_job(job: Job) -> tuple[Job, RunMetrics]:
    """Run one simulation. Executed inside a worker process."""
    city, travel = _city_and_travel()
    params = apply_overrides(load_world_params(), job.overrides)
    policy = policy_named(job.policy)
    scenario = standard_scenarios(city)[job.scenario]
    if job.demand_factor != 1.0:
        scenario = type(scenario)(
            scenario.name,
            scenario.label,
            job.demand_factor,
            scenario.closures,
            scenario.mass_casualty,
        )
    simulation = simulate(
        city,
        params,
        load_requirements(),
        travel,
        policy,
        _forecaster(policy.forecaster),
        scenario,
        job.seed,
        DAYS,
    )
    return job, summarise(simulation)


def build_jobs(seeds: int, sweep_seeds: int, with_sweeps: bool) -> list[Job]:
    scenarios = ("normal", "surge", "outage")
    jobs = [
        Job("main", "default", policy.name, scenario, seed)
        for policy in POLICIES
        for scenario in scenarios
        for seed in range(seeds)
    ]
    if with_sweeps:
        for sweep, (_, policies, sweep_scenarios, variants) in SWEEPS.items():
            for label, overrides, demand in variants:
                jobs += [
                    Job(
                        sweep,
                        label,
                        policy,
                        scenario,
                        seed,
                        tuple(sorted(overrides.items())),
                        demand,
                    )
                    for policy in policies
                    for scenario in sweep_scenarios
                    for seed in range(sweep_seeds)
                ]
    return jobs


def run_all(jobs: list[Job], workers: int) -> dict[tuple[str, str, str, str], list[RunMetrics]]:
    """Run every job and group the results by (group, variant, scenario, policy), in seed order."""
    collected: dict[tuple[str, str, str, str], dict[int, RunMetrics]] = defaultdict(dict)
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for done, (job, metrics) in enumerate(pool.map(run_job, jobs, chunksize=4), start=1):
            collected[(job.group, job.variant, job.scenario, job.policy)][job.seed] = metrics
            if done % 100 == 0 or done == len(jobs):
                log.info("  %d / %d simulations finished", done, len(jobs))
    return {key: [runs[s] for s in sorted(runs)] for key, runs in collected.items()}


def assemble(results: dict, seeds: int, sweep_seeds: int) -> dict:
    """Shape the raw results into the document the report and the dashboard read."""
    city = load_city()
    scenarios = standard_scenarios(city)
    main: dict = defaultdict(dict)
    versus_nearest: dict = defaultdict(dict)
    cases: dict = {}
    for (group, _, scenario, policy), runs in results.items():
        if group != "main":
            continue
        main[scenario][policy] = aggregate(runs)
        versus_nearest[scenario][policy] = paired_difference(
            runs, results[("main", "default", scenario, "nearest")]
        )
        cases[scenario] = round(sum(r.cases for r in runs) / len(runs))

    sweeps: dict = {}
    for sweep, (title, policies, sweep_scenarios, variants) in SWEEPS.items():
        if not any(key[0] == sweep for key in results):
            continue
        sweeps[sweep] = {
            "title": title,
            "policies": list(policies),
            "scenarios": list(sweep_scenarios),
            "variants": [label for label, _, _ in variants],
            "results": {
                scenario: {
                    label: {p: aggregate(results[(sweep, label, scenario, p)]) for p in policies}
                    for label, _, _ in variants
                }
                for scenario in sweep_scenarios
            },
        }

    return {
        "meta": {
            "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "city": city.name,
            "hospitals": len(city.hospitals),
            "days_simulated": DAYS,
            "days_measured": DAYS - 1,
            "seeds": seeds,
            "sweep_seeds": sweep_seeds,
            "cases_per_run": cases,
            "policies": [{"name": p.name, "label": p.label} for p in POLICIES],
            "scenarios": [{"name": s.name, "label": s.label} for s in scenarios.values()],
            "metrics": METRIC_LABELS,
            "lower_is_better": LOWER_IS_BETTER,
        },
        "main": main,
        "versus_nearest": versus_nearest,
        "sweeps": sweeps,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--seeds", type=int, default=30)
    parser.add_argument("--sweep-seeds", type=int, default=15)
    parser.add_argument("--quick", action="store_true", help="3 seeds, no sweeps")
    parser.add_argument("--workers", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    parser.add_argument("--out", type=Path, default=RESULTS_DIR)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    seeds = 3 if args.quick else args.seeds
    jobs = build_jobs(seeds, args.sweep_seeds, with_sweeps=not args.quick)
    log.info("Running %d simulations on %d workers...", len(jobs), args.workers)
    document = assemble(run_all(jobs, args.workers), seeds, args.sweep_seeds)

    args.out.mkdir(parents=True, exist_ok=True)
    document = json_safe(document)
    (args.out / "experiments.json").write_text(
        json.dumps(document, indent=1, allow_nan=False), encoding="utf-8"
    )
    write_markdown(document, args.out / "experiments.md")
    log.info("Wrote %s and experiments.md", args.out / "experiments.json")


if __name__ == "__main__":
    main()
