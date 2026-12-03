<div align="center">

<img src="docs/assets/readme/banner.png" alt="Aceternal: Hire a team. Watch it build." width="100%" />

<br />
<br />

**A software team of AI agents that works in your project, shown as a live 3D office.**<br />
Ace leads. The rest plan, build, test and review, and ask you before anything risky.

<br />

![Python 3.11+](https://img.shields.io/badge/Python-3.11+-000000?style=for-the-badge&logo=python&logoColor=white)
![Node 20+](https://img.shields.io/badge/Node-20+-000000?style=for-the-badge&logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-18-000000?style=for-the-badge&logo=react&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-000000?style=for-the-badge&logo=fastapi&logoColor=white)
![Claude Code or Ollama](https://img.shields.io/badge/Engine-Claude_Code_|_Ollama-ffffff?style=for-the-badge&logoColor=black)

<br />

[**🌐 aceternal.in**](https://www.aceternal.in) &nbsp;·&nbsp; [**Quick start**](#-quick-start) &nbsp;·&nbsp; [The team](#-meet-the-team) &nbsp;·&nbsp; [Features](#-inside-the-office) &nbsp;·&nbsp; [Engines](#-pick-an-engine) &nbsp;·&nbsp; [Safety](#-safety) &nbsp;·&nbsp; [Docs](#-documentation)

<br />

<img src="docs/assets/readme/office.jpg" alt="The Aceternal office during a mission: agents talking, a tester at the test runner and an approval request" width="100%" />

<sub>A mission in the Open Studio: Dev knocks to ask before installing a package, Tess runs the tests, Ana briefs Ace. <i>Sample events.</i></sub>

</div>

<br />

## ◆ Why Aceternal

AI coding agents usually work as lines of text in a terminal. With several of them, it is hard to see **who is doing
what, who is stuck and who needs you.** Aceternal puts the whole team in one room.

<table>
<tr>
<td width="33%" valign="top">

**One goal, a whole team**<br />
Write a mission once. Ace splits it into tasks with owners and dependencies.

</td>
<td width="33%" valign="top">

**You stay in charge**<br />
Anything outside the safe list waits for your Approve or Deny.

</td>
<td width="33%" valign="top">

**Clean git history**<br />
Each agent works on its own branch. Approved work is merged into `main`.

</td>
</tr>
</table>

Every agent is a [Claude Code](https://code.claude.com) session, powered by your Claude subscription or by a free
local model through [Ollama](https://ollama.com).

<br />

## ◆ Quick start

> **You need** Python 3.11+, Node.js 20+, Git and the [Claude Code CLI](https://code.claude.com/docs/en/setup).
> Ollama 0.14+ is only needed for local models. No Claude subscription is needed for local models, but the CLI is.

**1 · Clone**

```bash
git clone https://github.com/GeetEditz/aceternal.git
cd aceternal
cp .env.example .env        # Windows PowerShell: copy .env.example .env
```

**2 · Start the backend** (first terminal)

```bash
cd backend
python -m venv .venv
```

<details>
<summary><b>Activate the virtual environment</b> (pick your shell)</summary>

<br />

| Shell | Command |
|---|---|
| Windows PowerShell | `.venv\Scripts\Activate.ps1` |
| Windows Git Bash | `source .venv/Scripts/activate` |
| macOS / Linux | `source .venv/bin/activate` |

If PowerShell refuses to run the script, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

</details>

```bash
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

**3 · Start the frontend** (second terminal)

```bash
cd frontend
npm install
npm run dev
```

**4 · Open [http://localhost:5173](http://localhost:5173)** and run your first mission:

| | |
|:-:|---|
| **01** | Choose an engine (Claude Code or Ollama) and pass the setup checks. |
| **02** | Create a new project, or open an existing folder. |
| **03** | Hire **Ace**, then a few teammates such as a Developer, Tester and Reviewer. |
| **04** | Click **New mission**, write the goal, pick a process and start. |
| **05** | Answer approval requests as they appear. |

<details>
<summary><b>Single-server mode</b>: serve everything from the backend</summary>

<br />

```bash
cd frontend && npm run build
cd ../backend && uvicorn app.main:app --port 8000
```

Then open http://localhost:8000.

</details>

<br />

## ◆ Meet the team

Six desks. Hire the ones your mission needs; you can have several agents with the same role.

| | Role | What they do |
|:-:|---|---|
| **Ac** | **Ace** · lead | Turns the goal into small tasks with owners and dependencies, and keeps everyone unblocked. |
| **An** | **Analyst** | Writes the requirements and acceptance criteria (`REQUIREMENTS.md`) before anyone builds. |
| **Ar** | **Architect** | Designs the files, modules and interfaces (`DESIGN.md`), and keeps them simple. |
| **De** | **Developer** | Implements tasks in small, clean steps and hands finished work to the Tester. |
| **Te** | **Tester** | Writes and runs tests for each finished task, and reports bugs with exact steps. |
| **Re** | **Reviewer** | Reviews finished work and approves the mission only when every task is really done. |

### How a mission runs

```mermaid
flowchart LR
    You(["You: one goal"]) --> Ace["Ace splits it<br/>into tasks"]
    Ace --> Board[["Shared task board"]]
    Board --> Team["Agents work on<br/>their own branches"]
    Team -- "command outside<br/>the safe list" --> Ask{{"Approve / Deny"}}
    Ask --> Team
    Team --> Review["Reviewer<br/>signs off"]
    Review --> Main(["Merged into main"])
    Review -. "changes requested<br/>or conflicts" .-> Team
```

Choose a process for each mission:

| Process | What happens | Where |
|---|---|---|
| **Free** | No fixed phases: Ace plans and the team takes tasks as they are ready. | Open Studio |
| **Agile** | Work happens in sprints, with stand-ups. | Open Studio |
| **Waterfall** | Phases run one after another, and work passes down from one to the next. | The Tower, one floor per phase |

<br />

## ◆ Inside the office

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/readme/mission.jpg" alt="New mission panel with process models and per-agent instructions" />
<br /><b>One goal, a whole team</b><br />
<sub>Write a mission, brief each agent and choose Free, Agile or Waterfall.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/assets/readme/tasks.jpg" alt="Task board with To do, Doing and Done columns" />
<br /><b>One board for every task</b><br />
<sub>Agents move their own cards. Drag them yourself or add your own.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/readme/agile.jpg" alt="Open Studio during an Agile simulation with the Live Feed" />
<br /><b>Watch the work happen</b><br />
<sub>Replies stream into the Live Feed while the HUD tracks phase, tests, bugs and time. <i>Scripted simulation.</i></sub>
</td>
<td width="50%" valign="top">
<img src="docs/assets/readme/tower.jpg" alt="The Waterfall Tower with one agent per floor" />
<br /><b>Waterfall becomes a tower</b><br />
<sub>Each phase gets its own floor, and work passes down from one to the next. <i>Scripted simulation.</i></sub>
</td>
</tr>
</table>

### And the details

| | |
|---|---|
| **Branch per agent** | Approved work is merged into `main`; conflicts go back to the author. |
| **Approvals** | Commands outside the safe list wait for Approve, Deny or Always allow for this project. |
| **Circuit breaker** | A looping agent is steered, then paused, then stopped. |
| **Code view** | Read-only file tree and diffs for every branch. |
| **Previews** | Open the dev server an agent started. |
| **Images** | Paste screenshots and mockups into messages and mission briefs. |
| **Local models** | Ollama models are rated against your hardware, with memory protection. |
| **Replay** | Scripted runs, Race and Replay play events with no LLM calls. |

<br />

## ◆ Pick an engine

<table>
<tr>
<td width="50%" valign="top">

### Claude Code &nbsp;<sub>default</sub>

Uses your logged-in Claude subscription.
The fast, capable choice for real missions.

```ini
ACETERNAL_ENGINE=claude
CLAUDE_MODEL=sonnet
```

</td>
<td width="50%" valign="top">

### Ollama &nbsp;<sub>free & local</sub>

No subscription, and nothing leaves your PC.
Expect much slower turns than Claude.

```bash
# set for the Ollama server, then restart Ollama
OLLAMA_CONTEXT_LENGTH=16384
ollama pull qwen3:8b
```

</td>
</tr>
</table>

> [!IMPORTANT]
> Set Ollama's context window to at least 16k before starting it. At the default size the tool definitions are cut off
> and agents cannot create or edit files.

One simple `qwen3:8b` turn took about 2.5 minutes on a laptop with 16 GB RAM and a 6 GB GPU. A model listing "tools"
support does not guarantee it works as an agent. Teams can mix both engines. Full measurements are in
[docs/results/ollama-findings.md](docs/results/ollama-findings.md).

<br />

## ◆ Safety

Agents run real tools on your computer, so read this before pointing them at a folder you care about.

| | |
|---|---|
| **Confined** | Claude Code runs with `--restricted`, which keeps its file tools inside the project folder. |
| **Safe list** | Tests, linters, builds, listing files and local git commands such as `status`, `diff`, `add` and `commit` run without asking. |
| **You decide** | Other commands wait for **Approve**, **Deny** or **Always allow for this project**. |
| **Deny list** | Dangerous patterns such as disk formatting, force-push and access to `~/.ssh` are always refused. |

> [!WARNING]
> **This is not a sandbox.** Commands run directly on your machine, and tests and build scripts execute project code
> without asking. The deny list is pattern matching and cannot catch everything. Use projects that are under version
> control, and do not expose the backend to a network.

The exact policy is in [`backend/app/build/safety.py`](backend/app/build/safety.py).

<br />

## ◆ Configuration

Settings live in `.env` at the repository root. [`.env.example`](.env.example) documents every option.

<details>
<summary><b>The common settings</b></summary>

<br />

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

</details>

<details>
<summary><b>Fake runs, Race and Replay</b>: demos with no LLM calls</summary>

<br />

| Endpoint | What it does |
|---|---|
| `POST /api/fake/runs` `{mode, speed, seed?, task?}` | Plays a scripted `waterfall` or `agile` run |
| `POST /api/fake/race` `{speed, seed?, task?}` | Plays both on the same task at once |
| `POST /api/runs/{id}/replay` `{speed}` | Replays a finished run from the database |

`speed` is a multiplier above 0 and up to 20. Open a run at `/runs/{id}` or a race at `/race/{race_id}`.

</details>

<br />

## ◆ Architecture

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

<details>
<summary><b>Repository layout</b></summary>

<br />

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
landing/               the website (Next.js), with the docs page
docs/results/          measured findings
```

</details>

**Stack:** FastAPI, Pydantic, SQLModel, SQLite · React 18, TypeScript, Vite, React Three Fiber, Tailwind CSS, Zustand.

<br />

## ◆ Development

```bash
# backend (in backend/, with the virtual environment active)
pytest

# frontend (in frontend/)
npm test
npm run typecheck
```

> [!NOTE]
> The database schema still changes during development. If the backend fails to start after an update, delete
> `backend/aceternal.db`; it is recreated automatically. This erases saved run history, agents and missions.

### Project status

| Area | State |
|---|---|
| Build Mode: agents, missions, task board, approvals, git branches, code view, previews | ✅ Working |
| 3D office: Open Studio and the Waterfall Tower | ✅ Working |
| Claude and Ollama engines, mixed teams | ✅ Working ([local model findings](docs/results/ollama-findings.md)) |
| Scripted fake runs, Race and Replay (no LLM calls) | ✅ Working |
| Experiment Mode: LangGraph pipelines, Docker sandbox, benchmarks, metrics comparison | 🚧 Planned, not built yet |

The goal of Experiment Mode is to measure whether **Waterfall** or **Agile** produces better software with the same
AI team. The design is in [ACETERNAL_SPEC.md](ACETERNAL_SPEC.md).

<br />

## ◆ Documentation

| Document | Start here when you need |
| :-- | :-- |
| [**Website docs**](https://www.aceternal.in/docs/) | The full guide on the website ([source](landing/app/docs/page.tsx)) |
| [**Build specification**](ACETERNAL_SPEC.md) | The full design, including what is planned |
| [**Local model findings**](docs/results/ollama-findings.md) | Which Ollama models work, and what broke |
| [**Safety policy**](backend/app/build/safety.py) | The exact safe and denied commands |
| [**Settings**](.env.example) | Every configuration option |
| [**Credits**](CREDITS.md) | Asset and component sources and licences |

<br />

## ◆ Credits

3D assets are CC0, from [Kenney](https://kenney.nl), [Quaternius](https://quaternius.itch.io) and
[Poly Haven](https://polyhaven.com). Some UI components are adapted from MicroKit and atomix/ui. The website's
firelight is the Canvas UI Blaze component. Sources and licences are listed in [CREDITS.md](CREDITS.md).

<br />

<div align="center">

<img src="docs/assets/readme/logo.svg" alt="" width="48" height="48" />

**If Aceternal is useful to you, give it a ⭐ on GitHub.**

[**Get started →**](#-quick-start)

</div>
