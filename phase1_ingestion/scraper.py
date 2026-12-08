"""
Scraper module for Moodle Copilot (Phase 1: Hybrid Ingestion Engine).

Uses HTTPX and BeautifulSoup to traverse Moodle course pages headlessly
using authenticated session cookies, locate lecture/resource PDFs, and download them.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Dict, Optional
from urllib.parse import parse_qs, unquote, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)

DEFAULT_COOKIE_PATH: Path = Path("cookies.json")
DEFAULT_DOWNLOAD_DIR: Path = Path("./downloads")

STANDARD_HEADERS: Dict[str, str] = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": (
        "text/html,application/xhtml+xml,application/xml;q=0.9,"
        "application/pdf,*/*;q=0.8"
    ),
    "Accept-Language": "en-US,en;q=0.9",
    "Connection": "keep-alive",
}


def get_client(cookie_path: Path = DEFAULT_COOKIE_PATH) -> httpx.Client:
    """
    Load session cookies from JSON and initialize an authenticated HTTPX client.

    Args:
        cookie_path: Path to the JSON file containing cookie key-value pairs.

    Returns:
        Configured httpx.Client instance with browser headers and session cookies.

    Raises:
        FileNotFoundError: If the cookie file does not exist.
        ValueError: If cookies could not be parsed.
    """
    cookie_file = Path(cookie_path)
    if not cookie_file.exists():
        raise FileNotFoundError(
            f"Cookie file not found at '{cookie_file.resolve()}'. "
            "Please run auth.py first to capture your Moodle session."
        )

    try:
        with open(cookie_file, "r", encoding="utf-8") as f:
            cookies: Dict[str, str] = json.load(f)

        if not isinstance(cookies, dict):
            raise ValueError(f"Expected cookie JSON to be a dictionary, got {type(cookies).__name__}")

        client = httpx.Client(
            headers=STANDARD_HEADERS,
            cookies=cookies,
            follow_redirects=True,
            timeout=httpx.Timeout(30.0, connect=10.0)
        )
        logger.info(f"Initialized HTTPX client with {len(cookies)} cookies.")
        return client

    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON format in cookie file '{cookie_file}': {exc}") from exc
    except Exception as exc:
        logger.error(f"Failed to create HTTPX client: {exc}")
        raise


def _extract_filename_from_response(response: httpx.Response, fallback_url: str) -> str:
    """
    Determine a suitable filename from Content-Disposition header or URL path.
    """
    # 1. Try Content-Disposition header
    cd = response.headers.get("content-disposition", "")
    if cd:
        match = re.search(r'filename\*?=(?:UTF-8\'\')?["\']?([^"\';]+)["\']?', cd, re.IGNORECASE)
        if match:
            extracted = unquote(match.group(1)).strip()
            if extracted:
                return extracted

    # 2. Try URL path from final response URL
    parsed_url = urlparse(str(response.url))
    url_path = unquote(parsed_url.path)
    base_name = Path(url_path).name

    if base_name and (base_name.lower().endswith(".pdf") or "." in base_name):
        return base_name

    # 3. Check query parameters (e.g., ?file=chapter1.pdf or ?id=123)
    qs = parse_qs(parsed_url.query)
    for key, values in qs.items():
        for val in values:
            if val.lower().endswith(".pdf"):
                return Path(val).name

    # 4. Fallback default
    resource_id = qs.get("id", ["unknown"])[0]
    return f"moodle_resource_{resource_id}.pdf"


def find_and_download_pdf(
    course_url: str,
    output_dir: Path = DEFAULT_DOWNLOAD_DIR,
    cookie_path: Path = DEFAULT_COOKIE_PATH,
) -> Path:
    """
    Fetch course page HTML, locate the first PDF or Moodle resource link,
    download the file, and save it locally.

    Args:
        course_url: URL to the target Moodle course page.
        output_dir: Directory where the downloaded PDF should be saved.
        cookie_path: Path to the stored cookies JSON file.

    Returns:
        Path to the downloaded PDF file.

    Raises:
        httpx.HTTPStatusError: If HTTP request fails.
        ValueError: If no PDF or resource link could be found on the page.
        RuntimeError: If download fails or response is not a valid PDF/resource.
    """
    output_path = Path(output_dir)
    output_path.mkdir(parents=True, exist_ok=True)

    with get_client(cookie_path=cookie_path) as client:
        logger.info(f"Fetching Moodle course page: {course_url}")
        try:
            response = client.get(course_url)
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            logger.error(f"HTTP error {exc.response.status_code} while fetching course URL: {course_url}")
            raise
        except httpx.RequestError as exc:
            logger.error(f"Network error while fetching course URL: {exc}")
            raise

        soup = BeautifulSoup(response.text, "html.parser")

        # Find all candidate links
        candidate_links: list[str] = []
        for a_tag in soup.find_all("a", href=True):
            href = a_tag["href"].strip()
            if not href or href.startswith("#") or href.startswith("javascript:"):
                continue

            absolute_url = urljoin(str(response.url), href)
            lower_url = absolute_url.lower()

            # Check for direct PDF links or Moodle resource markers
            if (
                lower_url.endswith(".pdf")
                or ".pdf?" in lower_url
                or "mod/resource/view.php" in lower_url
                or "pluginfile.php" in lower_url
            ):
                candidate_links.append(absolute_url)

        if not candidate_links:
            raise ValueError(
                f"No PDF or Moodle resource links found on course page: {course_url}"
            )

        logger.info(f"Found {len(candidate_links)} resource candidate(s). Proceeding with the first link.")
        target_link = candidate_links[0]
        logger.info(f"Target download link: {target_link}")

        try:
            download_resp = client.get(target_link)
            download_resp.raise_for_status()
        except httpx.HTTPStatusError as exc:
            logger.error(f"HTTP error {exc.response.status_code} downloading resource: {target_link}")
            raise
        except httpx.RequestError as exc:
            logger.error(f"Network error downloading resource: {exc}")
            raise

        filename = _extract_filename_from_response(download_resp, target_link)
        if not filename.lower().endswith(".pdf"):
            filename = f"{filename}.pdf"

        file_dest = output_path / filename

        with open(file_dest, "wb") as f:
            f.write(download_resp.content)

        logger.info(f"Successfully downloaded {len(download_resp.content)} bytes to '{file_dest.resolve()}'.")
        return file_dest


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python scraper.py <COURSE_URL>")
        sys.exit(1)

    course_arg = sys.argv[1]
    downloaded_pdf = find_and_download_pdf(course_arg)
    print(f"Downloaded: {downloaded_pdf}")
