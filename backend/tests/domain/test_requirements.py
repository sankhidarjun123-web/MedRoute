from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.domain.models import Category
from app.domain.requirements import ICU_BED, RequirementTable


def test_every_category_has_a_rule(table: RequirementTable) -> None:
    for category in Category:
        for acuity in range(1, 6):
            needs = table.needs_for(category, acuity)
            assert all(0 < chance < 1 for _, chance in needs.possible)
        assert table.category_label(category)


@pytest.mark.parametrize(
    ("category", "capability"),
    [
        (Category.CARDIAC, "cath_lab"),
        (Category.STROKE, "stroke_unit"),
        (Category.TRAUMA, "trauma_centre"),
        (Category.RESPIRATORY, ICU_BED),
        (Category.OBSTETRIC, "obstetrics"),
        (Category.PAEDIATRIC, "paediatrics"),
        (Category.BURN, "burn_unit"),
    ],
)
def test_critical_patients_require_the_right_capability(
    table: RequirementTable, category: Category, capability: str
) -> None:
    assert capability in table.needs_for(category, 1).required
    assert capability in table.needs_for(category, 2).required


def test_critical_and_standard_levels_differ(table: RequirementTable) -> None:
    assert table.needs_for(Category.CARDIAC, 2).required == {"cath_lab"}
    assert table.needs_for(Category.CARDIAC, 3).required == frozenset()
    assert dict(table.needs_for(Category.CARDIAC, 3).possible) == {"cath_lab": 0.15}


def test_capability_labels(table: RequirementTable) -> None:
    assert table.capability_label("cath_lab") == "Cardiac cath lab"
    assert table.capability_label("made_up") == "made_up"


def _document(**category_changes: object) -> dict:
    level = {"required": [], "possible": {}}
    rule = {"label": "x", "critical": level, "standard": level}
    categories = {c.value: dict(rule) for c in Category}
    categories.update(category_changes)
    return {"capabilities": {"cath_lab": "Cath lab"}, "categories": categories}


def test_unknown_capability_is_rejected() -> None:
    bad = {"label": "x", "critical": {"required": ["teleporter"]}, "standard": {}}
    with pytest.raises(ValidationError, match="unknown capabilities"):
        RequirementTable.model_validate(_document(cardiac=bad))


def test_missing_category_is_rejected() -> None:
    document = _document()
    del document["categories"]["burn"]
    with pytest.raises(ValidationError, match="no rule for categories"):
        RequirementTable.model_validate(document)


def test_chance_must_be_a_probability() -> None:
    bad = {"label": "x", "critical": {"possible": {"cath_lab": 1.5}}, "standard": {}}
    with pytest.raises(ValidationError, match="between 0 and 1"):
        RequirementTable.model_validate(_document(cardiac=bad))


def test_capability_cannot_be_required_and_possible() -> None:
    bad = {
        "label": "x",
        "critical": {"required": ["cath_lab"], "possible": {"cath_lab": 0.5}},
        "standard": {},
    }
    with pytest.raises(ValidationError, match="both required and possible"):
        RequirementTable.model_validate(_document(cardiac=bad))
