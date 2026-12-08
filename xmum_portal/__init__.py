"""
Optional personal XMUM Student Portal module (ac.xmu.edu.my).

Completely decoupled from core Moodle Copilot functionality:
- Guarded by `ENABLE_XMUM_PORTAL=true` in `.env`
- Uses its own SQLite database (`xmum_portal.db`) and cookie store (`xmum_cookies.json`)
- Provides timetable/finals storage, notification queries, `.ics` export,
  lecturer evaluation reminder status, and a future GPA/CGPA calculator.
"""

from .config import is_xmum_portal_enabled

__all__ = ["is_xmum_portal_enabled"]
