# XMUM Personal Student Portal Module (Optional)

A self-contained, opt-in module for `https://ac.xmu.edu.my/student/index.php?c=Default&a=inf` that has **zero hard dependency** on core AcademiaOS / Moodle Copilot.

## What's Included in this MVP
- **Isolated storage** (`xmum_portal.db`) and cookies (`xmum_cookies.json`) — never touches `moodle_copilot.db`.
- **Feature-flagged FastAPI router** (`/api/xmum/*`) — only mounted when `ENABLE_XMUM_PORTAL=true`.
- **Playwright login + HTML snapshot capture** (`xmum_portal/auth.py`) so we can inspect the real DOM and write exact selectors.
- **Working Future GPA / CGPA Calculator** (`POST /api/xmum/gpa/forecast`).
- **Working Upcoming Notifications feed** (`GET /api/xmum/notifications/upcoming`) for lectures, finals, and lecturer evaluation reminders.
- **Working `.ics` Calendar Export** (`GET /api/xmum/export/ics`) for phone/calendar sync.

## Quick Start
1. Enable in your local `.env`:
   ```env
   ENABLE_XMUM_PORTAL=true
   ```
2. Capture your login cookies + initial HTML snapshot:
   ```powershell
   python -m xmum_portal.auth
   ```
   This saves `xmum_cookies.json` and `xmum_portal/snapshots/default_inf.html`.
3. Use the saved HTML snapshot to fill in the BeautifulSoup selectors in `xmum_portal/scraper.py`:
   - `parse_timetable(soup)`
   - `parse_finals(soup)`
   - `parse_gpa_and_credits(soup)`
   - `parse_evaluation_status(soup)`
4. Test locally:
   ```powershell
   pytest xmum_portal/test_xmum_portal.py
   ```
