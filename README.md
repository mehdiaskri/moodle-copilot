# AcademiaOS (Moodle Co-Pilot)

A local-first academic workspace and AI study assistant that syncs your Moodle courses, materials, and assignment deadlines into a local SQLite database and powers a desktop/web dashboard (`academiaos/`) with a LangGraph extraction pipeline and Socratic study chat.

## Project Structure

- `phase1_ingestion/` — Moodle API / scraper client and PDF parser for course materials and assignments.
- `phase2_db/` — Local SQLite schema and query layer (`moodle_copilot.db`, gitignored).
- `phase3_agent/` — LangGraph agent for structured assignment extraction and study planning.
- `xmum_portal/` — Optional university portal integration module (disabled by default via `ENABLE_XMUM_PORTAL=false`).
- `local_api.py` & `start_daemon.py` — FastAPI backend and background sync daemon.
- `academiaos/` — React + TypeScript + Vite (and Tauri desktop) frontend.

## Prerequisites

- **Python 3.11+**
- **Node.js 18+** & **npm**
- *(Optional, for desktop app)* **Rust toolchain** for Tauri

## Setup

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd moodlcopilot
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Open `.env` and fill in your LLM API key (`GEMINI_API_KEY` or `GOOGLE_API_KEY`) and Moodle credentials (`MOODLE_URL`, `MOODLE_USERNAME`, `MOODLE_TOKEN`). Never commit `.env`, `cookies.json`, or `*.db` files.

3. **Install Python dependencies & start the local API**
   ```bash
   python -m venv .venv
   # Windows PowerShell:
   .venv\Scripts\Activate.ps1
   # macOS / Linux:
   # source .venv/bin/activate

   pip install -r requirements.txt
   python local_api.py
   ```

4. **Install frontend dependencies & start the UI**
   ```bash
   cd academiaos
   npm install
   npm run dev
   ```
   For the Tauri desktop shell, run `npm run tauri dev` inside `academiaos/`.

## Acceptable-Use & Privacy Notice

This project is designed to run **locally on your own machine** using your own account credentials. Please:
- Respect your institution's IT acceptable-use policy and Moodle/portal terms of service when syncing course data.
- Avoid aggressive scraping or sharing copyrighted course materials downloaded to `downloads/`.
- Keep `.env`, session cookies, local SQLite databases, and portal snapshots out of version control (already excluded by `.gitignore`).

## License

MIT — see [LICENSE](LICENSE).
