"""
Authentication module for Moodle Copilot (Phase 1: Hybrid Ingestion Engine).

Uses Playwright in headful mode strictly for SSO/MFA authentication,
extracts session cookies, and saves them to a local JSON file for headless scraping.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Dict

from playwright.sync_api import sync_playwright

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)

DEFAULT_MOODLE_URL: str = "https://moodle.university.edu"
DEFAULT_COOKIE_PATH: Path = Path("cookies.json")


def capture_session(
    moodle_url: str = DEFAULT_MOODLE_URL,
    cookie_path: Path = DEFAULT_COOKIE_PATH,
) -> Dict[str, str]:
    """
    Launch a headful Chromium browser for the user to complete SSO/MFA login.
    Once authenticated, captures session cookies and dumps them to `cookies.json`.

    Args:
        moodle_url: Target university Moodle login or landing URL.
        cookie_path: Destination file path for saving extracted cookies.

    Returns:
        A dictionary of {cookie_name: cookie_value}.

    Raises:
        RuntimeError: If cookie capture or browser execution fails.
    """
    cookie_path = Path(cookie_path)
    logger.info("Initiating headful browser session for SSO authentication...")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=False,
                args=["--start-maximized"]
            )
            context = browser.new_context(no_viewport=True)
            page = context.new_page()

            logger.info(f"Navigating to Moodle: {moodle_url}")
            page.goto(moodle_url, wait_until="domcontentloaded")

            print("\n" + "=" * 70)
            print(" [ACTION REQUIRED] Please complete SSO / MFA login in the browser window.")
            print(" Once you are fully logged in and see your Moodle Dashboard, return here.")
            print("=" * 70 + "\n")

            input("Press [ENTER] in this terminal once you have successfully logged in... ")

            raw_cookies = context.cookies()
            if not raw_cookies:
                logger.warning("No cookies were captured from the active browser context.")

            cookie_dict: Dict[str, str] = {
                cookie["name"]: cookie["value"] for cookie in raw_cookies
            }

            cookie_path.parent.mkdir(parents=True, exist_ok=True)
            with open(cookie_path, "w", encoding="utf-8") as f:
                json.dump(cookie_dict, f, indent=2)

            logger.info(f"Successfully captured {len(cookie_dict)} cookies to '{cookie_path.resolve()}'.")

            browser.close()
            logger.info("Browser closed cleanly.")
            return cookie_dict

    except Exception as exc:
        logger.error(f"Failed during session capture: {exc}", exc_info=True)
        raise RuntimeError(f"Session capture failed: {exc}") from exc


if __name__ == "__main__":
    import sys

    target_url = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_MOODLE_URL
    capture_session(moodle_url=target_url)
