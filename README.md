# Aceternal

**A team of AI agents that builds software on your computer, shown as a live 3D office.**

You open a project, hire a team led by **Ace**, and give them a mission. Ace plans the tasks, the agents hand work
to each other, and you watch it happen: who is typing, who is thinking, and who is knocking on your door for
permission to run a command.

Every agent is a [Claude Code](https://code.claude.com) session, powered either by your Claude subscription or by a
free local model through [Ollama](https://ollama.com).

Aceternal is a college project for *Software Engineering and Modelling*, on the topic *"Implementing Multi-Agent
Collaboration for Software Development and Testing"*.

## Project status

| Area | State |
|---|---|
| Build Mode: agents, missions, task board, approvals, git branches, code view, previews | Working |
| 3D office: Open Studio and the Waterfall Tower | Working |
| Claude and Ollama engines, mixed teams | Working (see [local model findings](docs/results/ollama-findings.md)) |
| Scripted fake runs, Race and Replay (no LLM calls) | Working |
| Experiment Mode: LangGraph pipelines, Docker sandbox, benchmarks, metrics comparison | **Planned, not built yet** |

The goal of Experiment Mode is to measure whether **Waterfall** or **Agile** produces better software with the same
AI team. The design is in [ACETERNAL_SPEC.md](ACETERNAL_SPEC.md).

## Features

- **Missions.** Write one goal, adjust each agent's instructions, and choose Free, Agile or Waterfall. Ace creates
  tasks with owners and dependencies, and the mission ends with a review and a final report.
- **Team communication.** Agents send messages, update the task board, request reviews and keep memory notes
  through a team MCP server served by the backend.
- **Git branch per agent.** Agents work in separate worktrees. Approved work is merged into `main`, and conflicts go
  back to the author.
- **Approvals.** Commands outside the safe list wait for you to approve or deny them.
- **Circuit breaker.** An agent that loops or keeps failing is steered, then paused, then stopped.
- **Live view.** Streamed replies, each agent's session, a metrics HUD, and a read-only code view with diffs.
- **Previews.** Agents can start a dev server (with your approval) that you open from the app.
- **Images.** Paste or drop screenshots and mockups into a message or mission brief.
- **Local models.** A setup checklist rates Ollama models against your hardware and guards against running out of
  memory.

## Requirements

| Tool | Version | Needed for |
|---|---|---|
| Python | 3.11+ | Backend |
| Node.js | 20+ | Frontend |
| Git | any recent | Projects and agent branches |
| [Claude Code CLI](https://code.claude.com/docs/en/setup) | recent (verified with 2.1.302) | Running agents, with **either** engine |
| [Ollama](https://ollama.com) | 0.14.0+ | Only for local models |

You do **not** need a Claude subscription to use local models, but you do need the Claude Code CLI installed.

## Quick start

```bash
git clone https://github.com/GeetEditz/aceternal.git
cd aceternal
cp .env.example .env
```

**1. Backend** (first terminal)

```bash
cd backend
python -m venv .venv
```

Activate the virtual environment:

| Shell | Command |
|---|---|
| Windows PowerShell | `.venv\Scripts\Activate.ps1` |
| Windows Git Bash | `source .venv/Scripts/activate` |
| macOS / Linux | `source .venv/bin/activate` |

```bash
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

**2. Frontend** (second terminal)

```bash
cd frontend
npm install
npm run dev
```

**3. Open http://localhost:5173**

### Your first mission

1. Choose an engine (Claude Code or Ollama) and pass the setup checks.
2. Create a new project, or open an existing folder.
3. Hire **Ace**, then a few teammates such as a Developer, Tester and Reviewer.
4. Click **New mission**, write the goal, pick a process and start.
5. Answer approval requests as they appear.

### Single-server mode

To serve the app from the backend alone:

```bash
cd frontend && npm run build
cd ../backend && uvicorn app.main:app --port 8000
```

Then open http://localhost:8000.

## Using local models

Set the context window to at least 16k before starting Ollama. At the default size, the tool definitions are cut off
and agents cannot create or edit files.

```bash
# set for the Ollama server, then restart Ollama
OLLAMA_CONTEXT_LENGTH=16384
```

Then pull a model with tool support:

```bash
ollama pull qwen3:8b
```

Expect local agents to be much slower than Claude: one simple `qwen3:8b` turn took about 2.5 minutes on a laptop with
16 GB RAM and a 6 GB GPU. A model listing "tools" support does not guarantee it works as an agent. Full measurements
are in [docs/results/ollama-findings.md](docs/results/ollama-findings.md).

## Safety

Agents run real tools on your computer, so read this before pointing them at a folder you care about.

- Claude Code runs with `--restricted`, which confines its file tools to the project folder.
- Tests, linters, builds, listing files and local git commands such as `status`, `diff`, `add` and `commit` run
  without asking.
- Other commands wait for **Approve**, **Deny** or **Always allow for this project**.
- A deny list always refuses dangerous patterns such as disk formatting, force-push and access to `~/.ssh`.

**This is not a sandbox.** Commands run directly on your machine, and tests and build scripts execute project code
without asking. The deny list is pattern matching and cannot catch everything. Use projects that are under version
control, and do not expose the backend to a network.

The exact policy is in [`backend/app/build/safety.py`](backend/app/build/safety.py).

## Architecture

```mermaid
flowchart LR
    UI["React + Three.js<br/>(Vite)"] -- "REST /api" --> API[FastAPI]
    API -- "WebSocket events" --> UI
    API --> DB[(SQLite)]
    API -- "claude_runner.py" --> CC["Claude Code CLI<br/>one session per agent"]
    CC -- "team MCP server" --> API
    CC --> LLM["Claude or Ollama"]
    CC --> GIT["Project folder<br/>git worktrees"]
```

Every event is validated by [`backend/app/events.py`](backend/app/events.py), stored in SQLite and pushed to the
browser. [`frontend/src/types/events.ts`](frontend/src/types/events.ts) mirrors that schema, and the 3D office is
driven by these events.

```
backend/
  app/
    main.py            REST and WebSocket entry point
    claude_runner.py   the only place that launches the Claude Code CLI
    build/             Build Mode: missions, tasks, team, git, safety, previews
    setup/             first-run engine checks
  tests/
frontend/
  src/
    office/            3D scenes and characters
    panels/            live feed, task board, code view, HUD
    pages/             routes and setup screens
docs/results/          measured findings
```

**Stack:** FastAPI, Pydantic, SQLModel, SQLite · React 18, TypeScript, Vite, React Three Fiber, Tailwind CSS, Zustand.

## Configuration

Settings live in `.env` at the repository root. [`.env.example`](.env.example) documents them. The common ones:

| Setting | Default | Meaning |
|---|---|---|
| `ACETERNAL_ENGINE` | `claude` | `claude` or `ollama` |
| `CLAUDE_MODEL` | `sonnet` | Model used by Claude agents |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server |
| `OLLAMA_MODEL` | `qwen3-coder` | Model used by Ollama agents |
| `PROJECTS_DIR` | `~/AceternalProjects` | Where new projects are created |
| `MAX_CONCURRENT_AGENTS` | `3` | Agents working at the same time |
| `MISSION_TURN_BUDGET` | `60` | Total agent turns per mission |
| `AGENT_TURN_CAP` | `20` | Turns per agent per mission |
| `DEV_MODE` | `true` | Enables `/api/dev/*`; set `false` for demos |

If port 8000 is taken, start the backend on another port, set `API_URL` in `.env` to match, and set
`ACETERNAL_API_PORT` in the frontend terminal before `npm run dev`.

## Fake runs, Race and Replay

These play scripted or recorded events and make no LLM calls, which is useful for demos and frontend work.

| Endpoint | What it does |
|---|---|
| `POST /api/fake/runs` `{mode, speed, seed?, task?}` | Plays a scripted `waterfall` or `agile` run |
| `POST /api/fake/race` `{speed, seed?, task?}` | Plays both on the same task at once |
| `POST /api/runs/{id}/replay` `{speed}` | Replays a finished run from the database |

`speed` is a multiplier above 0 and up to 20. Open a run at `/runs/{id}` or a race at `/race/{race_id}`.

## Development

```bash
# backend (in backend/, with the virtual environment active)
pytest

# frontend (in frontend/)
npm test
npm run typecheck
```

The database schema still changes during development. If the backend fails to start after an update, delete
`backend/aceternal.db`; it is recreated automatically. This erases saved run history, agents and missions.

## Credits

3D assets are CC0, from [Kenney](https://kenney.nl), [Quaternius](https://quaternius.itch.io) and
[Poly Haven](https://polyhaven.com). Some UI components are adapted from MicroKit and atomix/ui.
Sources and licences are listed in [CREDITS.md](CREDITS.md).
