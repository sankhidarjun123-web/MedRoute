"""Writes the experiment results as Markdown tables, ready to paste into the paper."""

from __future__ import annotations

import math
from pathlib import Path

TABLE_METRICS = (
    "mean_time_to_care",
    "p95_time_to_care",
    "critical_within_target",
    "transferred",
    "arrived_full",
    "mean_transport",
)
SHORT = {
    "mean_time_to_care": "Time to care, mean (min)",
    "p95_time_to_care": "Time to care, 95th pct (min)",
    "critical_within_target": "Critical in care ≤30 min (%)",
    "transferred": "Needed a transfer (%)",
    "arrived_full": "Arrived at a full ED (%)",
    "mean_transport": "Transport time (min)",
    "reroutes_per_100": "Reroutes per 100",
    "load_imbalance": "Load imbalance",
}


def cell(value: dict[str, float | None]) -> str:
    """'12.3 ± 0.4', or just the mean when there is no interval."""
    mean, interval = value["mean"], value["ci95"]
    if mean is None or math.isnan(mean):
        return "n/a"
    if interval is None or math.isnan(interval):
        return f"{mean:.1f}"
    return f"{mean:.1f} ± {interval:.1f}"


def _table(header: list[str], rows: list[list[str]]) -> str:
    lines = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    lines += ["| " + " | ".join(row) + " |" for row in rows]
    return "\n".join(lines)


def main_tables(document: dict) -> str:
    labels = {p["name"]: p["label"] for p in document["meta"]["policies"]}
    parts = []
    for scenario in document["meta"]["scenarios"]:
        results = document["main"].get(scenario["name"])
        if not results:
            continue
        rows = [
            [labels[name]] + [cell(results[name][metric]) for metric in TABLE_METRICS]
            for name in labels
            if name in results
        ]
        parts.append(
            f"### {scenario['label']}\n\n"
            + _table(["Policy"] + [SHORT[m] for m in TABLE_METRICS], rows)
        )
    return "\n\n".join(parts)


def difference_table(document: dict) -> str:
    """Seed-by-seed change in mean time to care compared with the nearest-hospital policy."""
    labels = {p["name"]: p["label"] for p in document["meta"]["policies"]}
    scenarios = [
        s for s in document["meta"]["scenarios"] if s["name"] in document["versus_nearest"]
    ]
    rows = [
        [labels[name]]
        + [
            cell(document["versus_nearest"][s["name"]][name]["mean_time_to_care"])
            for s in scenarios
        ]
        for name in labels
        if name != "nearest"
    ]
    return _table(["Policy"] + [s["label"] for s in scenarios], rows)


def sweep_tables(document: dict) -> str:
    labels = {p["name"]: p["label"] for p in document["meta"]["policies"]}
    scenario_labels = {s["name"]: s["label"] for s in document["meta"]["scenarios"]}
    parts = []
    for sweep in document["sweeps"].values():
        for scenario in sweep["scenarios"]:
            rows = [
                [labels[policy]]
                + [
                    cell(sweep["results"][scenario][v][policy]["mean_time_to_care"])
                    for v in sweep["variants"]
                ]
                for policy in sweep["policies"]
            ]
            parts.append(
                f"### {sweep['title']}: {scenario_labels[scenario]}\n\n"
                "Mean time to care (min).\n\n" + _table(["Policy"] + sweep["variants"], rows)
            )
    return "\n\n".join(parts)


def write_markdown(document: dict, path: Path) -> None:
    meta = document["meta"]
    text = "\n\n".join(
        [
            "# MedRoute AI: experiment results",
            f"Generated {meta['generated_at']}. City: {meta['city']}, "
            f"{meta['hospitals']} hospitals. {meta['seeds']} seeds per policy and scenario; "
            f"each run simulates {meta['days_simulated']} days and measures the last "
            f"{meta['days_measured']}. Values are the mean across seeds "
            "± the half-width of the 95% confidence interval. All data is simulated.",
            "## Main comparison",
            main_tables(document),
            "## Change in mean time to care versus the nearest-hospital policy",
            "Paired by seed: every policy faced the same emergencies. Negative is faster.",
            difference_table(document),
            "## Sensitivity to assumptions" if document["sweeps"] else "",
            sweep_tables(document),
        ]
    )
    path.write_text(text.strip() + "\n", encoding="utf-8")
