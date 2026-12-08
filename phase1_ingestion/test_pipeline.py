"""
End-to-End Test Pipeline for Moodle Copilot (Phase 1: Hybrid Ingestion Engine).

Sequentially executes:
1. Moodle course traversal & PDF downloading via HTTPX/BeautifulSoup
2. Text & metadata extraction via PyMuPDF (fitz)
3. Outputs metadata and a 350-character sample of extracted document text.
"""

from __future__ import annotations

import logging
import sys
from pathlib import Path
from typing import Optional

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = CURRENT_DIR.parent
for p in (str(CURRENT_DIR), str(PROJECT_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from phase1_ingestion.parser import extract_pdf_content
    from phase1_ingestion.scraper import find_and_download_pdf
except (ImportError, ModuleNotFoundError):
    from parser import extract_pdf_content
    from scraper import find_and_download_pdf

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)

# Placeholder URL - Replace with an actual Moodle course page URL
TEST_COURSE_URL: str = "https://moodle.university.edu/course/view.php?id=101"


def run_test(
    course_url: str = TEST_COURSE_URL,
    download_dir: Path = Path("./downloads"),
    cookie_path: Path = Path("cookies.json")
) -> None:
    """
    Execute the Phase 1 hybrid ingestion pipeline end-to-end.

    Args:
        course_url: URL to the target Moodle course.
        download_dir: Directory to save downloaded files.
        cookie_path: Path to session cookies JSON.
    """
    print("\n" + "=" * 80)
    print("🚀 Starting Phase 1 Ingestion Pipeline Test")
    print("=" * 80)
    print(f"Target Course URL : {course_url}")
    print(f"Cookie Storage    : {cookie_path.resolve()}")
    print(f"Download Directory: {download_dir.resolve()}\n")

    # Step 1: Scrape and Download
    logger.info("Step 1: Locating and downloading PDF from Moodle course...")
    try:
        downloaded_pdf_path = find_and_download_pdf(
            course_url=course_url,
            output_dir=download_dir,
            cookie_path=cookie_path
        )
        print(f"\n✅ [Scraper Success] File saved to: {downloaded_pdf_path.resolve()}")
    except Exception as exc:
        logger.error(f"❌ Scraper step failed: {exc}", exc_info=True)
        print(f"\n❌ Pipeline aborted during scraping step: {exc}")
        return

    # Step 2: Parse and Extract
    logger.info("Step 2: Parsing PDF text and extracting structural metadata...")
    try:
        parsed_data = extract_pdf_content(downloaded_pdf_path)
    except Exception as exc:
        logger.error(f"❌ Parser step failed: {exc}", exc_info=True)
        print(f"\n❌ Pipeline aborted during parsing step: {exc}")
        return

    # Step 3: Display Results
    file_name = parsed_data.get("file_name", "N/A")
    page_count = parsed_data.get("page_count", 0)
    char_count = parsed_data.get("char_count", 0)
    raw_text = parsed_data.get("raw_text", "")
    sample_text = raw_text[:350]

    print("\n" + "=" * 80)
    print("📄 INGESTION PIPELINE RESULTS & METADATA")
    print("=" * 80)
    print(f"  • File Name    : {file_name}")
    print(f"  • Total Pages  : {page_count}")
    print(f"  • Char Count   : {char_count}")
    print("-" * 80)
    print("  • 350-Character Text Sample:")
    print("-" * 80)
    print(sample_text)
    if len(raw_text) > 350:
        print("  ... [truncated for display]")
    print("=" * 80)
    print("🎉 Phase 1 Ingestion Pipeline Completed Successfully.\n")


if __name__ == "__main__":
    url_to_test = sys.argv[1] if len(sys.argv) > 1 else TEST_COURSE_URL
    run_test(course_url=url_to_test)
