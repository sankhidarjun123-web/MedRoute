"""Turns the raw NHAMCS files into the table the severity model is trained on.

Only what an ambulance crew would know is kept: age, sex, the first set of vital signs,
the pain score, a coarse emergency category and whether the patient came by ambulance.
The label is the triage level the nurse assigned (IMMEDR, 1 = immediate ... 5 = nonurgent).

Every code handled here was checked against the NCHS documentation for 2018 to 2022
(the "ED micro-data file documentation" PDFs and the value labels inside the Stata files):

- Negative codes (-9 blank, -8 unknown) are missing. Missing stays NaN.
- PULSE 998 means "Doppler" and BPDIAS 998 means "palpated or Doppler": no number was
  recorded, so both become NaN.
- TEMPF is in tenths of a degree Fahrenheit (986 is 98.6).
- IMMEDR 0 (no triage done) and 7 (department does not triage) are not triage levels,
  so those visits are dropped together with blank and unknown.
- A reading of 0 is inside the documented "reported range", so it is kept as reported.

Run from the backend folder:  python -m training.severity.prepare
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import pandas as pd

from app.domain.models import LEAST_URGENT, MOST_URGENT, Category
from training.severity.download import RAW_DIR, YEARS, dta_path

logger = logging.getLogger(__name__)

VISITS_CSV = RAW_DIR / "severity_visits.csv"
SUMMARY_JSON = RAW_DIR / "severity_prepare_summary.json"
DATASET_NAME = "NHAMCS Emergency Department public-use files (US CDC / NCHS)"

RAW_COLUMNS: tuple[str, ...] = (
    "AGE",
    "SEX",
    "ARREMS",
    "TEMPF",
    "PULSE",
    "RESPR",
    "BPSYS",
    "BPDIAS",
    "POPCT",
    "PAINSCALE",
    "IMMEDR",
    "RFV1",
    "INJPOISAD",
)

LABEL = "acuity"
AMBULANCE = "arrived_by_ambulance"
VITAL_FEATURES: tuple[str, ...] = (
    "heart_rate",
    "resp_rate",
    "systolic_bp",
    "diastolic_bp",
    "spo2",
    "temperature_c",
    "pain",
)
CATEGORY_FEATURES: tuple[str, ...] = tuple(f"cat_{category.value}" for category in Category)
FEATURES: tuple[str, ...] = ("age", "sex_male", *VITAL_FEATURES, *CATEGORY_FEATURES, AMBULANCE)

# Documented codes.
BLANK = -9
NOT_A_READING = 998  # PULSE: Doppler. BPDIAS: palpated or Doppler.
SEX_MALE = {1: 0.0, 2: 1.0}  # SEX: 1 = female, 2 = male
YES_NO = {1: 1.0, 2: 0.0}  # ARREMS: 1 = yes, 2 = no
INJURY_TRAUMA = 1  # INJPOISAD: 1 = "Yes, injury/trauma"
PAEDIATRIC_BELOW_AGE = 16
PAIN_RANGE = (0, 10)

# NCHS Reason for Visit Classification. RFV1 holds the four-digit code followed by its
# decimal digit (10501 is 1050.1 "Chest pain"), so the group is RFV1 // 10.
RFV_GROUPS: dict[Category, tuple[int, ...]] = {
    # 1050 chest pain and related symptoms; 1260 palpitations; 1265 heart pain; 1270 other
    # symptoms of the heart; 2515 ischemic heart disease; 2520 other heart disease;
    # 4401 cardiopulmonary resuscitation; 5837 cardiac arrest; 5839 cardiopulmonary arrest.
    Category.CARDIAC: (1050, 1260, 1265, 1270, 2515, 2520, 4401, 5837, 5839),
    # 1230 weakness (neurologic), which covers facial droop and one-sided weakness;
    # 1235 disorders of speech; 2525 cerebrovascular disease (stroke, TIA).
    Category.STROKE: (1230, 1235, 2525),
    # 1415 shortness of breath; 1420 laboured breathing; 1425 wheezing; 1430 breathing
    # problems; 1440 cough; 1470 abnormal sputum (coughing up blood); 1475 congestion in
    # chest; 1485 lung pain or infection; 2610 bronchitis; 2620 emphysema; 2625 asthma;
    # 2630 pneumonia; 2640 other respiratory diseases (COPD, respiratory failure);
    # 5836 respiratory arrest.
    Category.RESPIRATORY: (
        1415,
        1420,
        1425,
        1430,
        1440,
        1470,
        1475,
        1485,
        2610,
        2620,
        2625,
        2630,
        2640,
        5836,
    ),
    # 1790 problems of pregnancy (pain, bleeding, onset of labour); 1791 postpartum
    # problems; 2735 diagnosed complications of pregnancy; 3205 prenatal examination;
    # 3215 postpartum examination.
    Category.OBSTETRIC: (1790, 1791, 2735, 3205, 3215),
    # 5705 to 5720: burn, all degrees, by body area.
    Category.BURN: (5705, 5710, 5715, 5720),
    # 5805 motor vehicle accident; 5810 accident; 5815 violence (includes gunshot wound).
    Category.TRAUMA: (5805, 5810, 5815),
}
# 5005 to 5575: fractures, sprains, cuts, puncture wounds, bruises and other injuries.
TRAUMA_GROUP_RANGE = (5005, 5575)
# Detail codes left out of their group: 1235.1 stuttering, and 1485.0 "other respiratory
# symptoms", which is mostly drainage in the throat.
RFV_LEFT_OUT: frozenset[int] = frozenset({12351, 14850})

GROUP_TO_CATEGORY: dict[int, Category] = {
    group: category for category, groups in RFV_GROUPS.items() for group in groups
}

CATEGORY_MAPPING_NOTE: dict[str, str] = {
    "source": (
        "RFV1 (first reason for visit, NCHS Reason for Visit Classification) and "
        "INJPOISAD (injury flag). Four-digit RFV groups, checked against Appendix II of "
        "the 2018-2022 NHAMCS ED documentation."
    ),
    "order": (
        "paediatric first (age under 16); then the RFV1 group; then trauma when "
        "INJPOISAD = 1 (injury/trauma); otherwise general"
    ),
    "paediatric": "AGE under 16, whatever the reason for visit",
    "cardiac": "RFV 1050 chest pain, 1260 palpitations, 1265 heart pain, 1270 other heart "
    "symptoms, 2515 ischemic heart disease, 2520 other heart disease, 4401 CPR, "
    "5837 cardiac arrest, 5839 cardiopulmonary arrest",
    "stroke": "RFV 1230 neurologic weakness (facial droop, one-sided weakness), "
    "1235.0 and 1235.2 speech disturbance and slurring, 2525 cerebrovascular disease",
    "respiratory": "RFV 1415 shortness of breath, 1420 laboured breathing, 1425 wheezing, "
    "1430 breathing problems, 1440 cough, 1470 abnormal sputum, 1475 chest congestion, "
    "1485.1-1485.2 lung pain or infection, 2610 bronchitis, 2620 emphysema, 2625 asthma, "
    "2630 pneumonia, 2640 other respiratory diseases, 5836 respiratory arrest",
    "obstetric": "RFV 1790 problems of pregnancy, 1791 postpartum problems, 2735 diagnosed "
    "complications of pregnancy, 3205 prenatal examination, 3215 postpartum examination",
    "burn": "RFV 5705-5720 burns of any degree (sunburn 5750 is not included)",
    "trauma": "RFV 5005-5575 fractures, sprains, cuts, puncture wounds, bruises and other "
    "injuries, 5805 motor vehicle accident, 5810 accident, 5815 violence; or any other "
    "reason for visit when INJPOISAD = 1",
    "general": "everything else, including upper respiratory complaints, COVID-19 codes, "
    "poisoning, psychiatric and abdominal complaints, and blank reasons",
}


def blank_to_nan(values: pd.Series, not_a_reading: int | None = None) -> pd.Series:
    """Readings as floats, with NaN for negative codes and for `not_a_reading`."""
    numbers = values.astype("float64")
    missing = numbers < 0
    if not_a_reading is not None:
        missing = missing | (numbers == not_a_reading)
    return numbers.mask(missing)


def fahrenheit_tenths_to_celsius(tempf: pd.Series) -> pd.Series:
    """TEMPF (tenths of a degree Fahrenheit) to degrees Celsius, one decimal place."""
    fahrenheit = blank_to_nan(tempf) / 10.0
    return ((fahrenheit - 32.0) * 5.0 / 9.0).round(1)


def clean_pain(painscale: pd.Series) -> pd.Series:
    """The 0 to 10 pain score; blank, unknown and out-of-range values become NaN."""
    pain = blank_to_nan(painscale)
    return pain.where(pain.between(*PAIN_RANGE))


def coded_flag(values: pd.Series, codes: dict[int, float]) -> pd.Series:
    """Map documented codes to 1.0 or 0.0; any other code becomes NaN."""
    return values.map(codes).astype("float64")


def has_triage_level(immedr: pd.Series) -> pd.Series:
    """True where the nurse assigned one of the five triage levels."""
    return immedr.between(MOST_URGENT, LEAST_URGENT)


def rfv_category(rfv1: int) -> Category | None:
    """The category a reason-for-visit code points to, or None when it is not specific."""
    if rfv1 in RFV_LEFT_OUT:
        return None
    group = rfv1 // 10
    if group in GROUP_TO_CATEGORY:
        return GROUP_TO_CATEGORY[group]
    if TRAUMA_GROUP_RANGE[0] <= group <= TRAUMA_GROUP_RANGE[1]:
        return Category.TRAUMA
    return None


def category_for(age: float, rfv1: int, injury_code: int) -> Category:
    """The coarse emergency category for one visit."""
    if age < PAEDIATRIC_BELOW_AGE:
        return Category.PAEDIATRIC
    from_reason = rfv_category(rfv1)
    if from_reason is not None:
        return from_reason
    if injury_code == INJURY_TRAUMA:
        return Category.TRAUMA
    return Category.GENERAL


def whole_codes(values: pd.Series) -> pd.Series:
    """Codes as integers; a value the file left empty counts as the documented blank."""
    return pd.to_numeric(values, errors="coerce").fillna(BLANK).astype("int64")


def assign_categories(age: pd.Series, rfv1: pd.Series, injury: pd.Series) -> pd.Series:
    """`category_for` applied to every visit; returns the category names."""
    rows = zip(age, whole_codes(rfv1), whole_codes(injury), strict=True)
    names = [category_for(a, reason, flag).value for a, reason, flag in rows]
    return pd.Series(names, index=age.index, dtype="object")


def one_hot_categories(names: pd.Series) -> pd.DataFrame:
    """One 1.0/0.0 column per category, in the order of the Category enum."""
    return pd.DataFrame(
        {
            f"cat_{category.value}": (names == category.value).astype("float64")
            for category in Category
        },
        index=names.index,
    )


def build_features(raw: pd.DataFrame) -> pd.DataFrame:
    """The model table for the visits in `raw` that have a triage level. `raw` is not changed."""
    kept = raw.loc[has_triage_level(raw["IMMEDR"])]
    names = assign_categories(kept["AGE"], kept["RFV1"], kept["INJPOISAD"])
    basics = pd.DataFrame(
        {
            "age": blank_to_nan(kept["AGE"]),
            "sex_male": coded_flag(kept["SEX"], SEX_MALE),
            "heart_rate": blank_to_nan(kept["PULSE"], NOT_A_READING),
            "resp_rate": blank_to_nan(kept["RESPR"]),
            "systolic_bp": blank_to_nan(kept["BPSYS"]),
            "diastolic_bp": blank_to_nan(kept["BPDIAS"], NOT_A_READING),
            "spo2": blank_to_nan(kept["POPCT"]),
            "temperature_c": fahrenheit_tenths_to_celsius(kept["TEMPF"]),
            "pain": clean_pain(kept["PAINSCALE"]),
        }
    )
    extras = pd.DataFrame(
        {
            AMBULANCE: coded_flag(kept["ARREMS"], YES_NO),
            LABEL: kept["IMMEDR"].astype("int64"),
        }
    )
    table = pd.concat([basics, one_hot_categories(names), extras], axis=1)
    return table[[*FEATURES, LABEL]].reset_index(drop=True)


def load_year(path: Path) -> pd.DataFrame:
    """Read the columns we need from one year's Stata file, as raw numeric codes."""
    if not path.exists():
        raise FileNotFoundError(
            f"Missing {path}. Run `python -m training.severity.download` first."
        )
    try:
        return pd.read_stata(path, columns=list(RAW_COLUMNS), convert_categoricals=False)
    except ValueError as error:
        raise ValueError(
            f"{path.name} does not have the expected NHAMCS columns: {error}"
        ) from error


def category_of_row(table: pd.DataFrame) -> pd.Series:
    """The category name of each row, read back from the one-hot columns."""
    return table[list(CATEGORY_FEATURES)].idxmax(axis=1).str.removeprefix("cat_")


def summarise(table: pd.DataFrame, raw_rows: dict[int, int]) -> dict[str, object]:
    """Counts worth quoting in the paper: rows, categories, class shares, missing values."""
    ambulance = table[table[AMBULANCE] == 1.0]
    measured = ["age", "sex_male", *VITAL_FEATURES, AMBULANCE]
    return {
        "raw_rows_by_year": raw_rows,
        "kept_rows_by_year": {int(y): int(n) for y, n in table.groupby("year").size().items()},
        "kept_rows": len(table),
        "ambulance_rows": len(ambulance),
        "rows_by_category": category_of_row(table).value_counts().to_dict(),
        "ambulance_rows_by_category": category_of_row(ambulance).value_counts().to_dict(),
        "class_share": class_share(table[LABEL]),
        "ambulance_class_share": class_share(ambulance[LABEL]),
        "missing_share": table[measured].isna().mean().round(4).to_dict(),
        "value_range": {
            name: [float(table[name].min()), float(table[name].max())]
            for name in ("age", *VITAL_FEATURES)
        },
        "ambulance_missing_share": ambulance[measured].isna().mean().round(4).to_dict(),
    }


def class_share(acuity: pd.Series) -> list[float]:
    """Share of visits at each triage level, most urgent first."""
    counts = acuity.value_counts()
    return [round(float(counts.get(level, 0)) / len(acuity), 4) for level in range(1, 6)]


def prepare_all_years() -> tuple[pd.DataFrame, dict[int, int]]:
    """Feature tables for every survey year joined together, and the raw row counts."""
    tables: list[pd.DataFrame] = []
    raw_rows: dict[int, int] = {}
    for files in YEARS:
        raw = load_year(dta_path(files.year))
        raw_rows[files.year] = len(raw)
        table = build_features(raw).assign(year=files.year)
        logger.info("%d: %d visits, %d with a triage level", files.year, len(raw), len(table))
        tables.append(table)
    return pd.concat(tables, ignore_index=True), raw_rows


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    table, raw_rows = prepare_all_years()
    summary = summarise(table, raw_rows)
    table.to_csv(VISITS_CSV, index=False)
    SUMMARY_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    logger.info("Kept %d of %d visits", summary["kept_rows"], sum(raw_rows.values()))
    logger.info("Rows by category: %s", summary["rows_by_category"])
    logger.info("Missing share: %s", summary["missing_share"])
    logger.info("Wrote %s and %s", VISITS_CSV, SUMMARY_JSON.name)


if __name__ == "__main__":
    main()
