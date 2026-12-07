"""The pure cleaning functions of the severity data preparation. No dataset needed."""

from __future__ import annotations

import math

import pandas as pd
import pytest

from app.domain.models import Category
from training.severity.prepare import (
    AMBULANCE,
    CATEGORY_FEATURES,
    FEATURES,
    LABEL,
    NOT_A_READING,
    SEX_MALE,
    YES_NO,
    assign_categories,
    blank_to_nan,
    build_features,
    category_for,
    category_of_row,
    class_share,
    clean_pain,
    coded_flag,
    fahrenheit_tenths_to_celsius,
    has_triage_level,
    one_hot_categories,
    rfv_category,
    whole_codes,
)

NO_INJURY = 4
INJURY = 1
OVERDOSE = 2
ADULT = 40
BLANK = -9
UNKNOWN = -8


def raw_visit(**changes: int) -> dict[str, int]:
    """One raw NHAMCS row: a 40-year-old woman with normal vital signs, triage level 3."""
    visit = {
        "AGE": ADULT,
        "SEX": 1,
        "ARREMS": 2,
        "TEMPF": 986,
        "PULSE": 80,
        "RESPR": 16,
        "BPSYS": 120,
        "BPDIAS": 80,
        "POPCT": 98,
        "PAINSCALE": 4,
        "IMMEDR": 3,
        "RFV1": 15450,
        "INJPOISAD": NO_INJURY,
    }
    return {**visit, **changes}


def raw_frame(*visits: dict[str, int]) -> pd.DataFrame:
    return pd.DataFrame(list(visits))


# --- missing-value handling ---------------------------------------------------------


def test_negative_codes_become_missing() -> None:
    cleaned = blank_to_nan(pd.Series([72, BLANK, UNKNOWN, 0]))

    assert cleaned.tolist()[0] == 72.0
    assert cleaned.isna().tolist() == [False, True, True, False]


def test_zero_is_kept_as_a_reported_reading() -> None:
    assert blank_to_nan(pd.Series([0])).tolist() == [0.0]


def test_doppler_code_is_missing_only_when_asked_for() -> None:
    values = pd.Series([NOT_A_READING, 120])

    assert blank_to_nan(values, NOT_A_READING).isna().tolist() == [True, False]
    assert blank_to_nan(values).tolist() == [float(NOT_A_READING), 120.0]


def test_blank_to_nan_does_not_change_its_input() -> None:
    values = pd.Series([BLANK, 60])

    blank_to_nan(values)

    assert values.tolist() == [BLANK, 60]


@pytest.mark.parametrize(
    ("code", "expected"),
    [(0, 0.0), (7, 7.0), (10, 10.0)],
)
def test_pain_score_is_kept_inside_its_range(code: int, expected: float) -> None:
    assert clean_pain(pd.Series([code])).tolist() == [expected]


@pytest.mark.parametrize("code", [BLANK, UNKNOWN, 11, 99])
def test_pain_score_outside_its_range_is_missing(code: int) -> None:
    assert clean_pain(pd.Series([code])).isna().all()


def test_coded_flags_follow_the_codebook() -> None:
    assert coded_flag(pd.Series([1, 2]), SEX_MALE).tolist() == [0.0, 1.0]
    assert coded_flag(pd.Series([1, 2]), YES_NO).tolist() == [1.0, 0.0]


@pytest.mark.parametrize("code", [BLANK, UNKNOWN, 0, 3])
def test_undocumented_flag_codes_are_missing(code: int) -> None:
    assert coded_flag(pd.Series([code]), YES_NO).isna().all()


# --- unit conversion ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("tenths_fahrenheit", "celsius"),
    [(986, 37.0), (320, 0.0), (1040, 40.0), (950, 35.0), (1004, 38.0)],
)
def test_temperature_is_converted_from_tenths_of_fahrenheit(
    tenths_fahrenheit: int, celsius: float
) -> None:
    converted = fahrenheit_tenths_to_celsius(pd.Series([tenths_fahrenheit]))

    assert converted.tolist() == [pytest.approx(celsius)]


def test_blank_temperature_stays_missing() -> None:
    assert fahrenheit_tenths_to_celsius(pd.Series([BLANK])).isna().all()


# --- triage label -------------------------------------------------------------------


def test_only_the_five_triage_levels_count_as_a_label() -> None:
    codes = pd.Series([BLANK, UNKNOWN, 0, 1, 2, 3, 4, 5, 7])

    assert has_triage_level(codes).tolist() == [
        False,
        False,
        False,
        True,
        True,
        True,
        True,
        True,
        False,
    ]


def test_class_share_lists_levels_most_urgent_first() -> None:
    assert class_share(pd.Series([1, 3, 3, 5])) == [0.25, 0.0, 0.5, 0.0, 0.25]


# --- category mapping ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("rfv1", "expected"),
    [
        (10500, Category.CARDIAC),  # chest pain and related symptoms
        (10501, Category.CARDIAC),  # chest pain
        (12603, Category.CARDIAC),  # irregular heartbeat
        (25150, Category.CARDIAC),  # ischemic heart disease
        (58370, Category.CARDIAC),  # cardiac arrest
        (12300, Category.STROKE),  # weakness (neurologic)
        (12352, Category.STROKE),  # slurring
        (25250, Category.STROKE),  # cerebrovascular disease
        (14150, Category.RESPIRATORY),  # shortness of breath
        (14400, Category.RESPIRATORY),  # cough
        (14851, Category.RESPIRATORY),  # lung pain
        (26250, Category.RESPIRATORY),  # asthma
        (58360, Category.RESPIRATORY),  # respiratory arrest
        (17903, Category.OBSTETRIC),  # symptoms of onset of labour
        (27350, Category.OBSTETRIC),  # diagnosed complications of pregnancy
        (57050, Category.BURN),  # burn of head, neck and face
        (57200, Category.BURN),  # burn, site unspecified
        (50050, Category.TRAUMA),  # fracture of head and face
        (52100, Category.TRAUMA),  # cut of facial area
        (55750, Category.TRAUMA),  # injury, multiple or unspecified
        (58050, Category.TRAUMA),  # motor vehicle accident
        (58154, Category.TRAUMA),  # gunshot wound
    ],
)
def test_reason_for_visit_points_to_its_category(rfv1: int, expected: Category) -> None:
    assert rfv_category(rfv1) is expected


@pytest.mark.parametrize(
    "rfv1",
    [
        15450,  # stomach and abdominal pain
        14551,  # throat soreness (upper respiratory: not a breathing emergency)
        26310,  # COVID-19
        12351,  # stuttering (left out of the speech group)
        14850,  # other respiratory symptoms (left out)
        57500,  # sunburn
        56000,  # foreign body in eye
        59000,  # accidental poisoning
        58400,  # unconscious on arrival
        89990,  # illegible entry
        BLANK,
    ],
)
def test_other_reasons_are_not_specific(rfv1: int) -> None:
    assert rfv_category(rfv1) is None


def test_children_are_paediatric_whatever_the_reason() -> None:
    assert category_for(15, 10501, INJURY) is Category.PAEDIATRIC
    assert category_for(0, 57050, NO_INJURY) is Category.PAEDIATRIC


def test_sixteen_year_olds_are_not_paediatric() -> None:
    assert category_for(16, 10501, NO_INJURY) is Category.CARDIAC


def test_injury_flag_makes_an_unspecific_reason_trauma() -> None:
    assert category_for(ADULT, 19251, INJURY) is Category.TRAUMA  # knee pain after an injury


def test_reason_for_visit_wins_over_the_injury_flag() -> None:
    assert category_for(ADULT, 10501, INJURY) is Category.CARDIAC


@pytest.mark.parametrize("injury_code", [NO_INJURY, OVERDOSE, 3, 5, BLANK, UNKNOWN])
def test_only_the_injury_code_means_trauma(injury_code: int) -> None:
    assert category_for(ADULT, 15450, injury_code) is Category.GENERAL


def test_categories_are_assigned_row_by_row() -> None:
    names = assign_categories(
        age=pd.Series([8, 50, 50, 50]),
        rfv1=pd.Series([10501, 10501, 19251, 19251]),
        injury=pd.Series([NO_INJURY, NO_INJURY, INJURY, NO_INJURY]),
    )

    assert names.tolist() == ["paediatric", "cardiac", "trauma", "general"]


def test_codes_the_file_left_empty_count_as_blank() -> None:
    assert whole_codes(pd.Series([10501.0, float("nan")])).tolist() == [10501, BLANK]


def test_an_empty_reason_or_injury_flag_does_not_stop_the_mapping() -> None:
    names = assign_categories(
        age=pd.Series([50, 50]),
        rfv1=pd.Series([float("nan"), 10501.0]),
        injury=pd.Series([float(INJURY), float("nan")]),
    )

    assert names.tolist() == ["trauma", "cardiac"]


def test_one_hot_has_exactly_one_category_per_row() -> None:
    encoded = one_hot_categories(pd.Series(["burn", "general", "stroke"]))

    assert tuple(encoded.columns) == CATEGORY_FEATURES
    assert encoded.sum(axis=1).tolist() == [1.0, 1.0, 1.0]
    assert encoded["cat_burn"].tolist() == [1.0, 0.0, 0.0]


# --- the whole table ----------------------------------------------------------------


def test_feature_table_has_the_contract_columns_in_order() -> None:
    table = build_features(raw_frame(raw_visit()))

    assert tuple(table.columns) == (*FEATURES, LABEL)
    assert set(FEATURES) == {
        "age",
        "sex_male",
        "heart_rate",
        "resp_rate",
        "systolic_bp",
        "diastolic_bp",
        "spo2",
        "temperature_c",
        "pain",
        "cat_cardiac",
        "cat_stroke",
        "cat_trauma",
        "cat_respiratory",
        "cat_obstetric",
        "cat_paediatric",
        "cat_burn",
        "cat_general",
        "arrived_by_ambulance",
    }


def test_a_complete_visit_is_converted_value_by_value() -> None:
    row = build_features(raw_frame(raw_visit(SEX=2, ARREMS=1, RFV1=10501))).iloc[0]

    assert row["age"] == ADULT
    assert row["sex_male"] == 1.0
    assert row["heart_rate"] == 80.0
    assert row["resp_rate"] == 16.0
    assert row["systolic_bp"] == 120.0
    assert row["diastolic_bp"] == 80.0
    assert row["spo2"] == 98.0
    assert row["temperature_c"] == pytest.approx(37.0)
    assert row["pain"] == 4.0
    assert row["cat_cardiac"] == 1.0
    assert row[AMBULANCE] == 1.0
    assert row[LABEL] == 3


def test_visits_without_a_triage_level_are_dropped() -> None:
    raw = raw_frame(*(raw_visit(IMMEDR=code) for code in (BLANK, UNKNOWN, 0, 1, 5, 7)))

    assert build_features(raw)[LABEL].tolist() == [1, 5]


def test_blank_and_special_readings_become_missing_in_the_table() -> None:
    raw = raw_frame(
        raw_visit(
            TEMPF=BLANK,
            PULSE=NOT_A_READING,
            RESPR=BLANK,
            BPSYS=BLANK,
            BPDIAS=NOT_A_READING,
            POPCT=BLANK,
            PAINSCALE=UNKNOWN,
            ARREMS=UNKNOWN,
        )
    )

    row = build_features(raw).iloc[0]

    for name in (
        "temperature_c",
        "heart_rate",
        "resp_rate",
        "systolic_bp",
        "diastolic_bp",
        "spo2",
        "pain",
        AMBULANCE,
    ):
        assert math.isnan(row[name]), name


def test_building_features_leaves_the_raw_frame_alone() -> None:
    raw = raw_frame(raw_visit(PULSE=BLANK), raw_visit(IMMEDR=7))
    before = raw.copy()

    build_features(raw)

    pd.testing.assert_frame_equal(raw, before)


def test_category_can_be_read_back_from_the_table() -> None:
    raw = raw_frame(raw_visit(AGE=3), raw_visit(RFV1=25250), raw_visit(INJPOISAD=INJURY))

    assert category_of_row(build_features(raw)).tolist() == ["paediatric", "stroke", "trauma"]
