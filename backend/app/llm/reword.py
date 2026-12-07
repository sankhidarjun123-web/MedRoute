"""Asks the language model to reword an explanation, and checks that it stayed truthful.

The model is given finished, factual sentences and may only rephrase them. Before its
version is shown we verify that:

  * every number in it also appears in the original,
  * it names the recommended hospital,
  * it does not mention any hospital the original did not.

If any check fails, or the model is slow or unavailable, the original wording is kept.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterable

from app.domain.explain import Explanation
from app.llm.base import ChatModel

log = logging.getLogger(__name__)

MAX_LENGTH = 600
NUMBER = re.compile(r"\d+(?:\.\d+)?")

SYSTEM = (
    "You rewrite ambulance dispatch explanations for the crew. You are given a few "
    "factual sentences. Rewrite them as one short, calm paragraph of at most three "
    "sentences in plain English. Use ONLY the facts given. Copy every number and every "
    "hospital name exactly as written. Do not add advice, numbers, names or reasons. "
    "Plain text only: no lists, no markdown."
)


def numbers_in(text: str) -> set[str]:
    return set(NUMBER.findall(text))


def is_faithful(
    rewrite: str, original: str, chosen_hospital: str, all_hospitals: Iterable[str]
) -> bool:
    """True if the rewrite introduces no number or hospital that was not in the original."""
    if not rewrite or len(rewrite) > MAX_LENGTH:
        return False
    if not numbers_in(rewrite) <= numbers_in(original):
        return False
    if chosen_hospital not in rewrite:
        return False
    return all(name in original for name in all_hospitals if name in rewrite)


async def reword(
    explanation: Explanation, chosen_hospital: str, all_hospitals: Iterable[str], model: ChatModel
) -> str | None:
    """The explanation in the model's words, or None if it cannot be trusted or obtained."""
    original = explanation.as_text()
    try:
        rewrite = await model.text(SYSTEM, original)
    except Exception as error:  # timeouts, quota, network: the built-in wording is always there
        log.warning("Language model unavailable for rewording (%s).", type(error).__name__)
        return None
    cleaned = " ".join(rewrite.split())
    if not is_faithful(cleaned, original, chosen_hospital, list(all_hospitals)):
        log.warning("Discarded a reworded explanation that changed the facts.")
        return None
    return cleaned
