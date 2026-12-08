"""
Forwarding launcher for start_daemon.py from inside academiaos directory.
Runs the root daemon at ../start_daemon.py.
"""
import sys
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
os.chdir(str(ROOT))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

if __name__ == "__main__":
    import uvicorn
    print("=" * 72)
    print("  >> Starting AcademiaOS Local Daemon Bridge (FastAPI & WebSockets)")
    print("  >> REST API & IPC Socket: http://127.0.0.1:8765 / ws://127.0.0.1:8765")
    print("  >> SQLite Database:     moodle_copilot.db")
    print("  >> LangGraph Agent:       Phase 3 Extraction Pipeline Active")
    print("  >> Deduplication:        Phase 2 SHA-256 Hash Guard Active")
    print("=" * 72)
    uvicorn.run("local_api:app", host="127.0.0.1", port=8765, reload=False, log_level="info")

