"""
Configuration and constants for the optional XMUM Student Portal module.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Dict

PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent

XMUM_PORTAL_BASE_URL: str = "https://ac.xmu.edu.my/student/"
XMUM_PORTAL_INFO_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Default&a=inf"
XMUM_TIMETABLE_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Default&a=Kb"
XMUM_COURSE_LIST_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Default&a=Wdkc"
XMUM_EXAM_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Search&a=Ksap"
XMUM_EXAM_RESULT_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Search&a=Cj"
XMUM_EVALUATION_URL: str = "https://ac.xmu.edu.my/student/index.php?c=Pj&a=index"

XMUM_COOKIE_PATH: Path = PROJECT_ROOT / "xmum_cookies.json"
XMUM_DB_PATH: Path = PROJECT_ROOT / "xmum_portal.db"
XMUM_SNAPSHOT_DIR: Path = PROJECT_ROOT / "xmum_portal" / "snapshots"

# Standard XMUM 4.0 grading scale (adjust if your programme uses different cutoffs)
XMUM_GRADE_POINTS: Dict[str, float] = {
    "A": 4.00,
    "A-": 3.70,
    "B+": 3.30,
    "B": 3.00,
    "B-": 2.70,
    "C+": 2.30,
    "C": 2.00,
    "C-": 1.70,
    "D": 1.00,
    "F": 0.00,
}


def _read_dotenv_flag(key: str) -> str:
    """Read a key from the project `.env` file if not present in os.environ."""
    env_path = PROJECT_ROOT / ".env"
    if not env_path.exists():
        return ""
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == key:
                return v.strip().strip('"').strip("'")
    except Exception:
        return ""
    return ""


def is_xmum_portal_enabled() -> bool:
    """Return True when the personal XMUM portal feature flag is enabled."""
    val = os.getenv("ENABLE_XMUM_PORTAL")
    if val is None:
        val = _read_dotenv_flag("ENABLE_XMUM_PORTAL")
    return val.strip().lower() in {"1", "true", "yes", "on"}
