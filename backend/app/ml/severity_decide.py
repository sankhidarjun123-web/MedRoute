"""Turns the severity model's five probabilities into one acuity level.

Kept in its own tiny module so training and the live system use exactly the same rule.
"""

from __future__ import annotations

from collections.abc import Sequence

CRITICAL_LEVEL = 2


def decide_acuity(probabilities: Sequence[float], critical_threshold: float | None = None) -> int:
    """The most likely acuity level (1 to 5), with a safety margin for critical cases.

    Calling a critical patient "not urgent" is the dangerous mistake. So when the model's
    combined probability of level 1 or 2 reaches `critical_threshold`, the answer is
    raised to level 2 even if a less urgent level is individually more likely.
    """
    if len(probabilities) != 5:
        raise ValueError("expected one probability for each of the 5 acuity levels")
    most_likely = max(range(5), key=lambda i: probabilities[i]) + 1
    critical_chance = probabilities[0] + probabilities[1]
    if (
        critical_threshold is not None
        and most_likely > CRITICAL_LEVEL
        and critical_chance >= critical_threshold
    ):
        return CRITICAL_LEVEL
    return most_likely
