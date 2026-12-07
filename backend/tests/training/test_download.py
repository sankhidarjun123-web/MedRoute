"""The offline parts of the NHAMCS downloader: address checks and safe zip extraction.

Nothing here touches the network.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest

from training.severity.download import (
    NCHS_BASE,
    YEARS,
    check_url,
    copy_limited,
    download,
    dta_path,
    extract_dta,
    single_dta_member,
)


def make_zip(path: Path, members: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        for name, content in members.items():
            archive.writestr(name, content)
    return path


def test_the_five_most_recent_survey_years_are_listed() -> None:
    assert [files.year for files in YEARS] == [2018, 2019, 2020, 2021, 2022]
    assert all(files.stata_url.startswith(f"{NCHS_BASE}/stata/") for files in YEARS)
    assert all(files.documentation_url.endswith(".pdf") for files in YEARS)


def test_every_listed_address_passes_the_address_check() -> None:
    for files in YEARS:
        assert check_url(files.stata_url) == files.stata_url
        assert check_url(files.documentation_url) == files.documentation_url


@pytest.mark.parametrize(
    "url",
    [
        "http://ftp.cdc.gov/pub/file.zip",  # not https
        "ftp://ftp.cdc.gov/pub/file.zip",
        "https://example.com/file.zip",  # another server
        "https://ftp.cdc.gov.example.com/file.zip",
        "file:///C:/Windows/win.ini",
    ],
)
def test_other_addresses_are_refused(url: str) -> None:
    with pytest.raises(ValueError, match="unexpected address"):
        check_url(url)


def test_a_refused_address_is_never_requested(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        download("https://example.com/file.zip", tmp_path / "file.zip")

    assert list(tmp_path.iterdir()) == []


def test_an_existing_file_is_not_downloaded_again(tmp_path: Path) -> None:
    target = tmp_path / "already-here.zip"
    target.write_bytes(b"kept")

    assert download(f"{NCHS_BASE}/stata/anything.zip", target) == target
    assert target.read_bytes() == b"kept"


def test_extracted_files_are_named_by_year() -> None:
    assert dta_path(2022).name == "ed2022.dta"


def test_copy_stops_at_the_size_limit() -> None:
    with pytest.raises(OSError, match="larger than"):
        copy_limited(io.BytesIO(b"x" * 11), io.BytesIO(), limit=10, label="big file")


def test_copy_reports_how_much_was_written() -> None:
    target = io.BytesIO()

    assert copy_limited(io.BytesIO(b"abc"), target, limit=10, label="small file") == 3
    assert target.getvalue() == b"abc"


def test_the_data_member_is_written_under_our_own_name(tmp_path: Path) -> None:
    archive = make_zip(tmp_path / "year.zip", {"../../evil/ED2022-stata.dta": b"stata bytes"})

    extracted = extract_dta(archive, tmp_path / "ed.dta")

    assert extracted == tmp_path / "ed.dta"
    assert extracted.read_bytes() == b"stata bytes"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["ed.dta", "year.zip"]


def test_other_members_of_the_zip_are_ignored(tmp_path: Path) -> None:
    archive = make_zip(tmp_path / "year.zip", {"run_me.py": b"print(1)", "data.DTA": b"d"})

    extract_dta(archive, tmp_path / "ed.dta")

    assert sorted(p.name for p in tmp_path.iterdir()) == ["ed.dta", "year.zip"]


@pytest.mark.parametrize(
    "members",
    [{}, {"readme.txt": b"no data"}, {"a.dta": b"1", "b.dta": b"2"}],
)
def test_a_zip_without_exactly_one_data_file_is_rejected(members: dict[str, bytes]) -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in members.items():
            archive.writestr(name, content)

    with zipfile.ZipFile(buffer) as archive, pytest.raises(ValueError, match="exactly one"):
        single_dta_member(archive)


def test_a_broken_zip_is_removed_with_a_clear_message(tmp_path: Path) -> None:
    broken = tmp_path / "year.zip"
    broken.write_bytes(b"this is not a zip file")

    with pytest.raises(RuntimeError, match="run the download again"):
        extract_dta(broken, tmp_path / "ed.dta")

    assert list(tmp_path.iterdir()) == []


def test_an_existing_extract_is_left_alone(tmp_path: Path) -> None:
    target = tmp_path / "ed.dta"
    target.write_bytes(b"already extracted")

    assert extract_dta(tmp_path / "no-such.zip", target) == target
    assert target.read_bytes() == b"already extracted"
