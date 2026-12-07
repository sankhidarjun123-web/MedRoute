"""The rule table that says what each kind of emergency needs from a hospital.

It is a table, not a model, on purpose: "a stroke needs a stroke unit" is a rule that
can be read, checked and explained.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.params import CONFIG_DIR, read_yaml
from app.domain.models import CRITICAL_ACUITY, Category

ICU_BED = "icu_bed"


@dataclass(frozen=True)
class Needs:
    """What one patient needs.

    required: capabilities the hospital must have.
    possible: (capability, chance the patient turns out to need it).
    """

    required: frozenset[str]
    possible: tuple[tuple[str, float], ...]


class _Level(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    required: tuple[str, ...] = ()
    possible: dict[str, float] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _chances_valid(self) -> _Level:
        for capability, chance in self.possible.items():
            if not 0 < chance < 1:
                raise ValueError(f"chance for '{capability}' must be between 0 and 1")
            if capability in self.required:
                raise ValueError(f"'{capability}' cannot be both required and possible")
        return self


class _CategoryRule(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    label: str
    critical: _Level
    standard: _Level


class RequirementTable(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    capabilities: dict[str, str]
    categories: dict[Category, _CategoryRule]

    @model_validator(mode="after")
    def _complete_and_known(self) -> RequirementTable:
        missing = set(Category) - set(self.categories)
        if missing:
            raise ValueError(f"no rule for categories: {sorted(c.value for c in missing)}")
        for category, rule in self.categories.items():
            for level in (rule.critical, rule.standard):
                unknown = (set(level.required) | set(level.possible)) - set(self.capabilities)
                if unknown:
                    raise ValueError(f"{category.value}: unknown capabilities {sorted(unknown)}")
        return self

    def needs_for(self, category: Category, acuity: int) -> Needs:
        rule = self.categories[category]
        level = rule.critical if acuity <= CRITICAL_ACUITY else rule.standard
        return Needs(
            required=frozenset(level.required),
            possible=tuple(sorted(level.possible.items())),
        )

    def capability_label(self, capability: str) -> str:
        return self.capabilities.get(capability, capability)

    def category_label(self, category: Category) -> str:
        return self.categories[category].label


@lru_cache(maxsize=4)
def load_requirements(path: Path | None = None) -> RequirementTable:
    return RequirementTable.model_validate(read_yaml(path or CONFIG_DIR / "requirements.yaml"))
