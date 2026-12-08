# Moodle Copilot / AcademiaOS

The React interface connects to a local Python daemon for Moodle sync, SQLite storage, and Socratic queries.

## Run locally

Install Python and Node.js with npm. From the project root, install the Python dependencies and start the daemon.

```powershell
python -m pip install -r requirements.txt
python start_daemon.py
```

For Gemini-powered responses, set `GEMINI_API_KEY` in the project root's `.env` file before starting the daemon. If you use the Playwright-based Moodle sign-in helper, first install its Chromium browser with `python -m playwright install chromium`.

Keep the daemon running on port 8765. In a second terminal, start the interface.

```powershell
cd academiaos
npm ci
npm run dev
```

Open [AcademiaOS](http://localhost:3000). To use the Tauri desktop app during development, run `npm run tauri -- dev` from `academiaos` in place of `npm run dev`, with the Python daemon still running.

## Moodle scraping

The daemon checks monitored courses every day at 10:00 p.m. in the computer's local time. Keep the daemon running at that time. If you miss a run, use **Scrape Now** on the course card to sync it immediately. Successful scrapes save new and changed files to SQLite and leave unchanged records in place. Both modes use the Moodle Mobile WebService connection.
