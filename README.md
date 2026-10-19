# Aceternal

A multi-agent AI software team (Analyst, Architect, Developer, Tester, Reviewer) that builds and tests small
projects under two SDLC process models (**Waterfall** and **Agile**) and measures which produces better software.
Shown as a live 3D office. Full spec: [ACETERNAL_SPEC.md](ACETERNAL_SPEC.md).

> Status: **Build Mode H2**: a team of Claude Code agents runs missions: per-agent briefs, Ace plans the tasks, agents hand work to each other through the team MCP server, a live task board, shell commands with your approval, and streamed replies.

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

## Fake runs, Race and Replay (no LLM calls)

| Endpoint | What it does |
|---|---|
| `POST /api/fake/runs` `{mode, speed, seed?, task?}` | Scripted run (`waterfall` or `agile`) played live |
| `POST /api/fake/race` `{speed, seed?, task?}` | Waterfall + Agile on the same task, started together (shared `race_id`) |
| `POST /api/runs/{id}/replay` `{speed}` | Replays a finished run from SQLite as a new run (`replay_of`) |

`speed` is a multiplier (0 < speed ≤ 20). At 1x a Waterfall fake run lasts about 2¼ minutes and an Agile run about
4 minutes. Fake runs and replays use the same player (`app/replay.py`) and the same broadcaster as live runs, so the
WebSocket stream looks identical. Replays restore the original 1x timing (pauses capped at 8 s) and then apply
the chosen speed.

> Database schema changes during development: if the backend fails on startup after an update,
> delete `backend/aceternal.db` (it is recreated automatically).

## Build Mode

Open http://localhost:5173. On first launch, choose your engine (Claude Code or Ollama) and pass the setup checks. Then create a project (new folder + `git init`) or open an existing folder, hire **Ace**,
and chat. Each agent is one long-lived Claude Code session: we choose its session UUID, the first turn runs with
`--session-id`, every later turn (also after a backend restart) with `--resume`. All CLI calls go through
`backend/app/claude_runner.py`.

**Missions (H2):** hire a team (Ace plus e.g. a Developer, Tester and Reviewer), click **New mission**, write the
goal, adjust each agent's instructions and pick Free / Agile / Waterfall. Ace turns the goal into tasks with owners and
dependencies; agents coordinate through the team MCP server served by the backend (`/mcp/team/<token>`): messages,
the board, reviews, memory. At most 3 agents run at once. The mission ends when every task is done and the Reviewer
approves (or the turn budget runs out); Ace then posts a final report.

**Images:** paste, drop or attach screenshots and mockups in any message or mission brief; agents see them
directly (image blocks via `--input-format stream-json`) and can forward them to each other. Agents on an Ollama
model without vision get a clear warning instead of a silently dropped image.

**Safety:** agents run with `--restricted --strict-mcp-config --tools Read,Edit,Write,Glob,Grep,Bash`: file tools
confined to the project folder. Tests, linters, builds and read-only git run straight away
(`backend/app/build/safety.py`); every other command waits for you (Approve / Deny / Always allow for this project);
a deny list (disk formatting, recursive deletes outside the project, `~/.ssh`, force-push, ...) is always refused.
Requires `claude` installed and logged in once (`/api/health` reports it).
