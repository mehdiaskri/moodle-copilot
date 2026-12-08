"""
AcademiaOS / Moodle Copilot Local Daemon Launcher.
Runs the FastAPI + WebSocket bridge on http://127.0.0.1:8765 and ws://127.0.0.1:8765.
"""

import sys
from pathlib import Path
import uvicorn

# Ensure current working directory is project root
ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

if __name__ == "__main__":
    print("=" * 72)
    print("  >> Starting AcademiaOS Local Daemon Bridge (FastAPI & WebSockets)")
    print("  >> REST API & IPC Socket: http://127.0.0.1:8765 / ws://127.0.0.1:8765")
    print("  >> SQLite Database:     moodle_copilot.db")
    print("  >> LangGraph Agent:       Phase 3 Extraction Pipeline Active")
    print("  >> Deduplication:        Phase 2 SHA-256 Hash Guard Active")
    print("=" * 72)
    uvicorn.run("local_api:app", host="127.0.0.1", port=8765, reload=False, log_level="info")
