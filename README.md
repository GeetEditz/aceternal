# Aceternal

A multi-agent AI software team (Analyst, Architect, Developer, Tester, Reviewer) that builds and tests small
projects under two SDLC process models (**Waterfall** and **Agile**) and measures which produces better software.
Shown as a live 3D office. Full spec: [ACETERNAL_SPEC.md](ACETERNAL_SPEC.md).

> Status: **Milestone 1 (skeleton)**: FastAPI + WebSocket event stream, SQLite models, React app.

## Setup

Requirements: Python 3.11+, Node 20+.

```bash
cp .env.example .env

# backend
cd backend
python -m venv .venv
.venv/Scripts/activate        # Windows (Git Bash: source .venv/Scripts/activate; macOS/Linux: source .venv/bin/activate)
pip install -e ".[dev]"
pytest                        # backend tests
uvicorn app.main:app --reload --port 8000

# frontend (second terminal)
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

## Architecture (so far)

```
React (Vite) ──REST /api──►  FastAPI ──► SQLite (runs, events, metrics)
     ▲                          │
     └──── WebSocket /ws/runs/{id} ◄── EventBroadcaster (persist → fan-out)
```

Every event is validated by `backend/app/events.py` (Pydantic, discriminated on `type`), stored in SQLite and
pushed to subscribers. `frontend/src/types/events.ts` mirrors that schema exactly.
