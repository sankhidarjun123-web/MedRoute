"""Downloads the NHAMCS emergency-department public-use files (US CDC / NCHS).

NHAMCS is the National Hospital Ambulatory Medical Care Survey. Each year's file is a
sample of real emergency visits with the triage level a nurse assigned. We fetch the
Stata version of the five most recent years (the survey ended in 2022) and the official
documentation PDF for each year.

Run from the backend folder:  python -m training.severity.download

The downloads are untrusted data. Only the single .dta member of each zip is written,
under a file name chosen here, and nothing downloaded is ever executed.
"""

from __future__ import annotations

import http.client
import logging
import urllib.request
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO
from urllib.parse import urlparse

from app.core.params import DATA_DIR

logger = logging.getLogger(__name__)

RAW_DIR = DATA_DIR / "raw" / "nhamcs"
DOCS_DIR = RAW_DIR / "docs"

ALLOWED_HOST = "ftp.cdc.gov"
NCHS_BASE = f"https://{ALLOWED_HOST}/pub/Health_Statistics/NCHS/Dataset_Documentation/NHAMCS"
USER_AGENT = "nhamcs-research-download/1.0"
TIMEOUT_SECONDS = 120
MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024
MAX_EXTRACTED_BYTES = 400 * 1024 * 1024
CHUNK_BYTES = 1024 * 1024


@dataclass(frozen=True)
class YearFiles:
    """Where one survey year lives on the NCHS server (names copied from its listing)."""

    year: int
    stata_zip: str
    documentation: str

    @property
    def stata_url(self) -> str:
        return f"{NCHS_BASE}/stata/{self.stata_zip}"

    @property
    def documentation_url(self) -> str:
        return f"{NCHS_BASE}/{self.documentation}"


YEARS: tuple[YearFiles, ...] = (
    YearFiles(2018, "ED2018-stata.zip", "doc18-ed-508.pdf"),
    YearFiles(2019, "ED2019-stata.zip", "doc19-ed-508.pdf"),
    YearFiles(2020, "ed2020-stata.zip", "doc20-ed-508.pdf"),
    YearFiles(2021, "ed2021-stata.zip", "doc21-ed-508.pdf"),
    YearFiles(2022, "ed2022-stata.zip", "doc22-ed-508.pdf"),
)


def dta_path(year: int) -> Path:
    """The extracted Stata file for one year."""
    return RAW_DIR / f"ed{year}.dta"


def check_url(url: str) -> str:
    """Refuse anything that is not an https address on the NCHS server."""
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != ALLOWED_HOST:
        raise ValueError(f"Refusing to download from an unexpected address: {url}")
    return url


class SameServerRedirects(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only when it stays on the NCHS server over https."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: object,
        code: int,
        msg: str,
        headers: http.client.HTTPMessage,
        newurl: str,
    ) -> urllib.request.Request | None:
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url: str, target: Path, expect_zip: bool = False) -> Path:
    """Fetch `url` into `target`, skipping the download when the file already exists."""
    if target.exists() and target.stat().st_size > 0:
        logger.info("Already present, skipping: %s", target.name)
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    request = urllib.request.Request(check_url(url), headers={"User-Agent": USER_AGENT})
    opener = urllib.request.build_opener(SameServerRedirects)
    logger.info("Downloading %s", url)
    try:
        with (
            opener.open(request, timeout=TIMEOUT_SECONDS) as response,
            partial.open("wb") as handle,
        ):
            copy_limited(response, handle, MAX_DOWNLOAD_BYTES, url)
        if expect_zip and not zipfile.is_zipfile(partial):
            raise ValueError("the server did not return a zip file")
    except (OSError, ValueError, http.client.HTTPException) as error:
        partial.unlink(missing_ok=True)
        raise RuntimeError(f"Could not download {url}: {error}") from error
    partial.replace(target)
    logger.info("Saved %s (%d bytes)", target.name, target.stat().st_size)
    return target


def copy_limited(source: BinaryIO, handle: BinaryIO, limit: int, label: str) -> int:
    """Copy a stream in chunks, stopping with an error if it is larger than `limit`."""
    written = 0
    while chunk := source.read(CHUNK_BYTES):
        written += len(chunk)
        if written > limit:
            raise OSError(f"{label} is larger than the {limit} byte limit")
        handle.write(chunk)
    return written


def single_dta_member(archive: zipfile.ZipFile) -> zipfile.ZipInfo:
    """The one Stata data file inside a year's zip."""
    members = [m for m in archive.infolist() if m.filename.lower().endswith(".dta")]
    if len(members) != 1:
        names = [m.filename for m in archive.infolist()]
        raise ValueError(f"Expected exactly one .dta file in the zip, found: {names}")
    if members[0].file_size > MAX_EXTRACTED_BYTES:
        raise ValueError(f"{members[0].filename} is unexpectedly large; refusing to extract")
    return members[0]


def extract_dta(zip_path: Path, target: Path) -> Path:
    """Write the zip's .dta member to `target`. The name inside the zip is never used."""
    if target.exists() and target.stat().st_size > 0:
        logger.info("Already extracted, skipping: %s", target.name)
        return target
    partial = target.with_name(target.name + ".part")
    try:
        with zipfile.ZipFile(zip_path) as archive:
            member = single_dta_member(archive)
            with archive.open(member) as source, partial.open("wb") as handle:
                copy_limited(source, handle, MAX_EXTRACTED_BYTES, zip_path.name)
    except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError, ValueError, OSError) as error:
        partial.unlink(missing_ok=True)
        zip_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"Could not extract {zip_path.name} ({error}). The zip was removed; "
            "run the download again."
        ) from error
    partial.replace(target)
    logger.info("Extracted %s (%d bytes)", target.name, target.stat().st_size)
    return target


def fetch_year(files: YearFiles) -> Path:
    """Download one year's data and documentation; returns the extracted .dta path."""
    zip_path = download(files.stata_url, RAW_DIR / f"ed{files.year}-stata.zip", expect_zip=True)
    extracted = extract_dta(zip_path, dta_path(files.year))
    try:
        download(files.documentation_url, DOCS_DIR / f"doc{files.year}-ed.pdf")
    except RuntimeError as error:  # the codebook is for readers; training does not need it
        logger.warning("The %d documentation was not downloaded: %s", files.year, error)
    return extracted


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    for files in YEARS:
        fetch_year(files)
    logger.info("NHAMCS files are in %s", RAW_DIR)


if __name__ == "__main__":
    main()
