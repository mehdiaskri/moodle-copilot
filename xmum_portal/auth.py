"""
Playwright headful authentication helper for the optional XMUM Student Portal.

Launches a visible browser window so you can complete login / CAPTCHA manually,
then saves session cookies to `xmum_cookies.json` and optionally captures an
initial HTML snapshot of `ac.xmu.edu.my` for parser development.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Dict, Optional

from playwright.sync_api import sync_playwright

from .config import XMUM_COOKIE_PATH, XMUM_PORTAL_INFO_URL, XMUM_SNAPSHOT_DIR

logger = logging.getLogger(__name__)


def capture_xmum_session(
    portal_url: str = XMUM_PORTAL_INFO_URL,
    cookie_path: Path = XMUM_COOKIE_PATH,
    save_initial_html: bool = True,
) -> Dict[str, str]:
    """Open headful Chromium for manual XMUM portal login and persist cookies."""
    cookie_path = Path(cookie_path)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False, args=["--start-maximized"])
        context = browser.new_context(no_viewport=True)
        page = context.new_page()

        logger.info("Navigating to XMUM Student Portal: %s", portal_url)
        page.goto(portal_url, wait_until="domcontentloaded")

        print("\n" + "=" * 72)
        print(" [XMUM PORTAL LOGIN] Complete login in the browser window.")
        print(" Once you see your student dashboard/timetable, return here.")
        print("=" * 72 + "\n")
        input("Press [ENTER] after you are logged in... ")

        raw_cookies = context.cookies()
        cookie_dict: Dict[str, str] = {c["name"]: c["value"] for c in raw_cookies}

        cookie_path.parent.mkdir(parents=True, exist_ok=True)
        cookie_path.write_text(json.dumps(cookie_dict, indent=2), encoding="utf-8")
        logger.info("Saved %d XMUM portal cookies to '%s'.", len(cookie_dict), cookie_path)

        if save_initial_html:
            XMUM_SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
            main_html = page.content()
            snapshot_file = XMUM_SNAPSHOT_DIR / "default_inf.html"
            snapshot_file.write_text(main_html, encoding="utf-8")
            logger.info("Saved HTML snapshot to '%s'.", snapshot_file)

            # Also snapshot menu sub-pages (Timetable, Course List, Exam, Evaluation, etc.)
            # while the authenticated browser session is open (skipping Logout).
            links = page.eval_on_selector_all(
                "a[href]",
                """els => els.map(el => ({
                    text: (el.innerText || el.textContent || '').trim(),
                    href: el.href || ''
                }))""",
            )
            seen_urls = {page.url}
            for item in links:
                href = item.get("href", "")
                label = item.get("text", "")
                lower_href = href.lower()
                lower_label = label.lower()
                if (
                    not href
                    or "ac.xmu.edu.my" not in lower_href
                    or "logout" in lower_href
                    or "logout" in lower_label
                    or href.endswith("#")
                    or href in seen_urls
                ):
                    continue
                seen_urls.add(href)
                try:
                    sub_page = context.new_page()
                    sub_page.goto(href, wait_until="domcontentloaded", timeout=15000)
                    safe_name = "".join(
                        ch if ch.isalnum() else "_" for ch in (label or "page")
                    ).strip("_").lower()[:40] or "subpage"
                    out_path = XMUM_SNAPSHOT_DIR / f"{safe_name}.html"
                    out_path.write_text(sub_page.content(), encoding="utf-8")
                    logger.info("Captured sub-page '%s' (%s) -> %s", label, href, out_path.name)
                    sub_page.close()
                except Exception as exc:
                    logger.warning("Skipped sub-page '%s' (%s): %s", label, href, exc)

        browser.close()
        return cookie_dict


def load_xmum_cookies(cookie_path: Path = XMUM_COOKIE_PATH) -> Optional[Dict[str, str]]:
    """Load saved XMUM portal cookies if present."""
    path = Path(cookie_path)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) and data else None
    except Exception as exc:
        logger.warning("Failed to read XMUM cookies from '%s': %s", path, exc)
        return None


if __name__ == "__main__":
    capture_xmum_session()
