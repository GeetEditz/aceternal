# ACETERNAL — Build Specification for Claude Code

> Read this whole file before writing any code. Then work **one milestone at a time** (Section 12).
> After each milestone: run it, test it, fix it, commit it, and give me a short summary before moving on.
> If anything in this spec is unclear or a library API has changed, **check the latest official docs first** (LangGraph, FastMCP, React Three Fiber APIs change often) and ask me before making a big design change.

---

## 1. What we are building

**Aceternal** is a multi-agent AI software team that builds and tests small software projects, shown as a **live 3D office**.

It is a college project for the subject **Software Engineering and Modelling**, topic:
*"Implementing Multi-Agent Collaboration for Software Development and Testing."*

**Our unique contribution:** the same AI team works under two different **SDLC process models**, **Waterfall** and **Agile (Scrum-style sprints)**, and we **measure which process produces better software**. The 3D office visually changes shape to match the process model:

- **Waterfall → "The Tower"**: a 5-floor building, one agent per floor; work documents fall down the building floor by floor.
- **Agile → "The Open Studio"**: one open-plan room with a sprint board, a stand-up circle and a sprint clock.

**Must look and feel original.** Do NOT copy Munder Difflin, MetaGPT, ChatDev or any existing product's UI or art. No pixel-art office floors.

---

## 2. Core requirements (non-negotiable)

1. Five agents: **Analyst, Architect, Developer, Tester, Reviewer**.
2. Two orchestration modes built as **LangGraph graphs**: `waterfall` and `agile`.
3. Agents use tools **only through MCP servers** (built with FastMCP), never via hard-coded direct function calls.
4. All AI-generated code is executed **inside a Docker sandbox** (no network, CPU/memory limits, timeout). Never run generated code on the host.
5. Every run records **metrics** to SQLite so we can compare Waterfall vs Agile.
6. The backend streams a **typed event stream** over WebSocket; the 3D office is driven **only** by these events.
7. **Replay mode:** any recorded run can be replayed from the database with no LLM calls. This is required for a reliable demo video and lets the frontend be built before the backend is finished.
8. Hard safety limits: max fix rounds per task (default 5), max sprints (default 4), max LLM calls per run (configurable), per-tool timeouts.
9. **Every agent is powered by Claude Code** running in non-interactive mode (`claude -p`), using our existing Claude subscription login. A second engine option, **Ollama (local models)**, runs the *same* Claude Code CLI pointed at a local Ollama server (see Section 3A). No Gemini or Groq. All Claude Code calls go through **one runner module** (`claude_runner.py`); agents never build CLI commands themselves.

---

## 3. Tech stack

**Backend (Python 3.11+)**
- LangGraph (orchestration of the agent team and the two process models)
- **Claude Code CLI** as the agent engine (see Section 3A)
- FastMCP for MCP servers (connected to each Claude Code agent via `--mcp-config`)
- FastAPI + WebSockets, Pydantic v2 for all schemas
- SQLite via SQLModel (or SQLAlchemy)
- GitPython (every agent change = one commit in the run's workspace repo)
- Docker SDK for Python (sandbox)
- pytest, coverage.py, pylint, radon (inside the sandbox image)
- Package management: `uv` (or pip + requirements.txt if uv is unavailable)

**Frontend**
- React + Vite + TypeScript
- React Three Fiber + @react-three/drei (3D office)
- Framer Motion (UI animation), react-spring/three or simple lerp for 3D movement
- Tailwind CSS + shadcn/ui (panels, drawers, dialogs)
- Zustand (state), native WebSocket client
- Monaco Editor (code + diffs), Recharts (analytics)
- Howler.js (optional sounds)

**3D assets:** Start with **procedural low-poly geometry** (boxes, capsules, cylinders) for characters, desks, floors and equipment so the app works with zero downloads. Keep all models behind a `models/` component layer so we can later swap in **CC0** assets (e.g. Kenney.nl packs). Never use assets with unclear licenses.

---

## 3A. Claude Code as the agent engine

Each agent turn = one **Claude Code non-interactive run**, launched by `backend/app/claude_runner.py` as a subprocess. Verify every flag below against the current Claude Code docs (https://code.claude.com/docs/en/headless and the CLI reference) before implementing, since flags change between versions.

**How a run is launched (per agent turn):**
```
claude -p "<task prompt for this agent>" \
  --append-system-prompt-file agents/prompts/<role>.md \
  --mcp-config <run_dir>/mcp_<role>.json \
  --allowedTools "<only this role's tools>" \
  --permission-mode dontAsk \
  --output-format stream-json --verbose \
  [--json-schema '<schema>'  when structured output is needed] \
  [--resume <session_id>      to continue the same agent's conversation]
```
- Run with the working directory set to the current run's workspace.
- **Do NOT use `--bare`**: bare mode skips the subscription login and requires an API key. We authenticate with the logged-in Claude subscription (`claude` must be logged in once on the machine).
- Because we are not using bare mode, prevent the host's own CLAUDE.md, hooks and MCP servers from leaking into agent runs: run inside the isolated run workspace and pass only our own `--mcp-config`. Check the docs for the cleanest way to do this in the installed version.

**Safety (very important):**
- Agents must **not** get Claude Code's built-in `Bash` tool. Code is executed **only** through our `test_runner` MCP tool, which runs inside the Docker sandbox.
- Allowed tools per role: our MCP tools for that role, plus Claude Code's file `Read` / `Edit` / `Write` tools limited to the run workspace. Everything else is denied by `--permission-mode dontAsk`.
- Each run has a timeout; kill the process and emit an `agent_status: blocked` event if it hangs.

**Streaming → office events:** parse the `stream-json` lines live and translate them into our own event stream (Section 8):
- assistant text → `agent_message` / thought summary in the Agent Drawer
- `tool_use` of an MCP tool → `tool_call` (character walks to that equipment)
- `tool_result` → `tool_result`
- final `result` message → structured output, session ID, turn count and usage, stored in metrics

**Structured outputs** (requirements list, bug report, review verdict, sprint backlog): use `--output-format json` with `--json-schema` (or read `structured_output` from the final stream result), then validate with Pydantic. Retry once on invalid output.

**Agent memory:** store each agent's `session_id` per run so the same agent can continue its conversation with `--resume` (e.g. Developer remembers its earlier code when fixing bugs).

**Usage limits:** runs draw on our Claude subscription's usage limits. Track turns per run, enforce the per-run cap from config, back off and retry on rate-limit errors (the stream emits `api_retry` system events), and never crash the whole run. Keep benchmark tasks small. Replay mode (Section 2.7) means the demo video never depends on live usage.

**Model choice:** configurable in `.env` (passed via `--model`), so we can use a faster/cheaper model for experiments and a stronger one for the demo.

**Engine setting (`ACETERNAL_ENGINE` in `.env`):**
- `claude` (default): Claude Code with our Claude subscription login.
- `ollama`: the same `claude -p` command, but the runner sets these environment variables **only on the agent subprocess** (never globally, so our normal Claude Code login is untouched):
  ```
  ANTHROPIC_BASE_URL=http://localhost:11434
  ANTHROPIC_AUTH_TOKEN=ollama
  ```
  and passes `--model <ollama model name>` (e.g. a coding model like `qwen3-coder`, set via `OLLAMA_MODEL` in `.env`). Requires Ollama v0.14.0+ running locally (`ollama serve`) with the model pulled. Check https://docs.ollama.com/api/anthropic-compatibility for current details.
- Local models are weaker at tool use and structured output. If `--json-schema` output fails with Ollama, fall back to asking for JSON in the prompt and parsing it, with Pydantic validation and one retry.
- Record the engine and model in every run's metrics, so the experiment can also compare **Claude vs a local model** as a bonus result.
- Add a quick health check at startup: for `claude`, confirm the CLI is installed and logged in; for `ollama`, confirm the server responds and the model exists. Show a clear message in the UI if not.

---

## 4. Repository structure

```
aceternal/
├── backend/
│   ├── app/
│   │   ├── main.py                 # FastAPI app, REST + WebSocket
│   │   ├── config.py               # env settings (provider, limits)
│   │   ├── claude_runner.py        # launches `claude -p`, parses stream-json → events
│   │   ├── agents/                 # one module per agent + prompts/
│   │   ├── graphs/
│   │   │   ├── waterfall.py
│   │   │   ├── agile.py
│   │   │   └── state.py            # shared typed graph state
│   │   ├── mcp_configs.py          # writes per-role --mcp-config JSON files
│   │   ├── events.py               # event schemas + broadcaster
│   │   ├── metrics.py              # metric collection
│   │   ├── db.py / models.py       # SQLite models
│   │   ├── replay.py               # replay recorded runs
│   │   └── benchmarks/             # the 5 benchmark tasks
│   ├── mcp_servers/
│   │   ├── filesystem_server.py
│   │   ├── test_runner_server.py
│   │   └── quality_server.py
│   ├── sandbox/Dockerfile          # python + pytest + coverage + pylint + radon
│   ├── tests/                      # tests for Aceternal itself
│   └── pyproject.toml
├── frontend/
│   ├── src/
│   │   ├── office/                 # all 3D: scenes, characters, props
│   │   │   ├── TowerScene.tsx
│   │   │   ├── StudioScene.tsx
│   │   │   ├── RaceScene.tsx
│   │   │   ├── characters/
│   │   │   ├── props/              # desks, sprint board, test machine, cabinet...
│   │   │   └── effects/            # bug creatures, falling documents, confetti
│   │   ├── panels/                 # live feed, agent drawer, code view, scoreboard
│   │   ├── pages/                  # Office, Race, Results, RunHistory
│   │   ├── store/                  # zustand stores
│   │   ├── ws/                     # websocket client + event types
│   │   └── types/events.ts         # MUST mirror backend events.py
│   └── package.json
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 5. Agents

All agents share a base class: role name, system prompt, allowed MCP tools, and an `act(state) -> state_update` method. Every action emits events. Prompts live in `agents/prompts/*.md`, not inline strings.

| Agent | Input | Output | Allowed tools |
|---|---|---|---|
| **Analyst** | User task text | Structured requirements (numbered, each with acceptance criteria), saved as `REQUIREMENTS.md` | filesystem |
| **Architect** | Requirements | Module/class design + file list, saved as `DESIGN.md` | filesystem |
| **Developer** | Design + requirements (+ bug reports) | Source files | filesystem |
| **Tester** | Requirements (**not** the developer's reasoning) | pytest test files, then runs them; produces a bug report | filesystem, test_runner |
| **Reviewer** | Code + test results + quality metrics | APPROVE or REJECT with reasons | filesystem, quality |

Important design rule: the **Tester writes tests from the requirements independently**, so it does not just confirm whatever the Developer wrote.

All agent outputs that the graph depends on (requirements list, bug report, review verdict) must be **structured output validated with Pydantic**, with a retry on invalid output.

---

## 6. The two process models (LangGraph)

**Shared state** (`graphs/state.py`): task, requirements, design, files changed, test results, bug list, review verdict, round/sprint counters, LLM call count, metrics.

**Waterfall graph**
```
Analyst → Architect → Developer → Tester ──(bugs?)──► Developer (fix round) → Tester … → Reviewer → END
```
- Each phase runs **once over the full scope** before the next starts.
- Bug-fix loops only happen after the whole system is built (late feedback).
- Stops when tests pass and Reviewer approves, or the fix-round limit is hit.

**Agile graph**
```
Analyst (creates prioritised backlog) →
  for each sprint:
    Sprint Planning (pick top backlog items) → Stand-up event →
    Architect (design only this slice) → Developer → Tester ⇄ Developer (quick fix) →
    Reviewer (sprint review) → update backlog
  → END when backlog empty, or sprint limit reached
```
- Work is split into small **sprints**, each delivering a working increment with its tests.
- Feedback is early and frequent.

Export both graphs as a diagram (LangGraph's Mermaid export) into `docs/` — we will use them on our poster.

---

## 7. MCP servers (FastMCP)

All file paths are confined to the current run's workspace directory; reject any path that escapes it.

**filesystem_server**
- `list_files()`, `read_file(path)`, `write_file(path, content)` (auto git-commit with agent name as author), `get_diff(commit)`

**test_runner_server**
- `run_tests()` → runs pytest + coverage **inside the Docker sandbox** → returns passed, failed, errors, coverage %, and failure messages (trimmed)

**quality_server**
- `quality_report()` → pylint score, radon cyclomatic complexity, lines of code

Each tool call emits `tool_call` and `tool_result` events.

---

## 8. Event stream (backend → frontend)

Define in `backend/app/events.py` (Pydantic) and mirror exactly in `frontend/src/types/events.ts`. Every event has: `run_id`, `seq`, `timestamp`, `type`, `payload`. Every event is also stored in SQLite (this powers replay).

| type | payload | What the office shows |
|---|---|---|
| `run_started` | task, mode | Scene loads (Tower or Studio) |
| `agent_status` | agent, status: idle / thinking / tool / blocked / done | Desk lamp colour + character animation |
| `agent_message` | from, to (an agent, `team` or `manager`), summary, full_text | Speech bubble; document carried or dropped to recipient |
| `phase_changed` | phase name | Tower: highlight active floor |
| `sprint_started` / `sprint_ended` | sprint number, backlog items | Studio: stand-up huddle, day/night cycle, sprint clock |
| `standup` | per-agent one-line update | Speech bubbles in the stand-up circle |
| `backlog_updated` | items: id, title, status (todo / doing / done), priority | Sticky notes move on sprint board |
| `tool_call` / `tool_result` | agent, tool, args summary, result summary | Character walks to the equipment (test machine / filing cabinet / quality scanner) |
| `file_changed` | path, agent, commit, additions, deletions | Paper flies to the shared repository shelf |
| `tests_result` | passed, failed, coverage | Scoreboard update |
| `bug_found` | id, description, test name | A glowing bug creature crawls out of the Developer's monitor |
| `bug_fixed` | id | Bug pops into confetti |
| `review_verdict` | approve/reject, reasons | Stamp animation on Reviewer's desk |
| `approval_request` | agent, action, reason | Agent walks to the Manager's glass door and knocks; approval dialog opens |
| `metrics_update` | metrics snapshot (all optional): tests_passed, tests_failed, coverage, quality_score, bugs_open, fix_rounds, sprint, llm_calls, elapsed_s | Scoreboard/HUD |
| `run_completed` | final metrics snapshot (same fields), outcome: success / failed / stopped | Celebration or failure scene, link to results |

---

## 9. 3D office design

General style: **low-poly, clean, modern, isometric camera** (orbit controls limited), soft shadows, dark-blue night palette with warm lights. **Each agent has one signature colour** used everywhere (character, lamp, feed messages, charts).

**Characters:** simple stylised figures (capsule body + sphere head + role accessory: Analyst clipboard, Architect hard hat, Developer headphones, Tester magnifying glass, Reviewer stamp). Animations: idle, walk, type, think (bubble with dots), celebrate, frustrated.

**The Tower (Waterfall)**
- 5 stacked floors, one agent per floor; Analyst at the top, Reviewer at the bottom.
- A transparent **document chute** runs down the building: documents visibly fall floor to floor when a phase hands off.
- When a bug goes back to the Developer, the **bug creature climbs the staircase** back up. This visualises the high cost of late feedback.
- Camera smoothly pans to the active floor.

**The Open Studio (Agile)**
- One open room, desks in a ring.
- A **sprint board wall** with sticky notes moving To Do → Doing → Done.
- A **stand-up circle** in the middle; at each sprint start, all agents walk in and huddle with speech bubbles.
- A **sprint clock** on the wall and windows showing a **day/night cycle** per sprint.
- Agents roll chairs to each other's desks when they pair (Developer ⇄ Tester during quick fixes).

**Shared props**
- **Test Runner machine** (MCP test_runner): agents walk to it; it whirs, flashes green/red.
- **Filing cabinet** (MCP filesystem) and **Quality scanner** (MCP quality).
- **Manager's glass office** (the human user) for `approval_request` events.
- **Desk lamps** show status: blue thinking, yellow using a tool, red blocked, green done.

**Race Mode (signature screen)**
- Split screen: Tower (left) and Open Studio (right) building **the same task at the same time**.
- Live scoreboard across the top: tests passed, coverage, bugs open, fix rounds, LLM calls, time.
- Winner announcement at the end with the comparison metrics.

**2D panels around the 3D view**
- Top bar: task input, mode selector (Waterfall / Agile / Race), benchmark picker, Run, Replay.
- Right: **Live Feed** (chat-style, colour-coded per agent).
- Click any agent → **Agent Drawer**: role, current thought summary, list of MCP tool calls, files touched.
- **Code view**: file tree + Monaco viewer + per-commit diffs.
- Bottom HUD: tests, coverage, quality score, round/sprint, timer.

**Performance:** must run smoothly on a normal student laptop (target 60 fps; keep geometry simple, instanced where possible, shadows limited).

---

## 10. Metrics and the experiment

Record per run: mode, benchmark task, Claude model, total time, number of Claude Code runs and turns, token usage (from the final `result` message), tests total/passed, coverage %, pylint score, average cyclomatic complexity, bugs found, bugs fixed, fix rounds / sprints used, reviewer outcome, requirement completion % (requirements with a passing acceptance test ÷ total).

**Benchmark tasks** (in `benchmarks/`, each with a hidden reference test suite that agents never see, used only to score the final result):
1. Library management system (books, members, borrow/return, fines)
2. Student grade calculator (weighted marks, grades, CGPA)
3. Bank account system (deposit, withdraw, transfer, overdraft rules)
4. To-do list manager with priorities and due dates
5. Inventory system with low-stock alerts

**Experiment runner:** CLI command to run every benchmark N times in both modes (e.g. `python -m app.experiment --runs 3`) and save results.

**Results page:** Recharts comparisons — Waterfall vs Agile for each metric, per benchmark and averaged; export charts as PNG and results as CSV (for our poster).

---

## 11. Quality bar for Aceternal itself

- Type hints everywhere (Python) and strict TypeScript.
- Backend unit tests for: graph routing logic (using a fake LLM), MCP path-escape protection, sandbox timeout, event schema round-trip, replay.
- `docker-compose up` starts everything; `.env.example` documents every setting.
- README: what it is, architecture diagram, setup steps, how to run a demo, how to run the experiment, screenshots.
- Clean, readable code with short comments explaining SE concepts where relevant (it will be shown to examiners).

---

## 12. Milestones (build in this order)

1. **Skeleton:** repo structure, FastAPI health endpoint, React app, WebSocket connection, shared event types, SQLite models. Commit.
2. **Fake run + replay:** a scripted fake run that emits a realistic event sequence (both modes), stored in DB, replayable. This lets frontend work proceed without LLM calls.
3. **3D office v1:** Tower and Open Studio scenes with procedural characters/props, driven by the fake event stream: lamps, walking, speech bubbles, falling documents, sprint board, bug creatures.
4. **MCP servers + Docker sandbox**, with tests.
5. **Real agents + Waterfall graph** end to end on benchmark 1.
6. **Agile graph** end to end on benchmark 1.
7. **Metrics, hidden reference tests, experiment runner.**
8. **Race Mode, Results page, Agent Drawer, Code view, approval flow.**
9. **Polish:** animations, sounds (optional), performance, README, exported graph diagrams.

At each milestone, tell me what to run to see it working.

---

## 13. Rules for you (Claude Code)

- Ask me before: adding a major dependency not listed here, changing the event schema, or changing the architecture.
- Never hard-code API keys; read from `.env`.
- Never execute AI-generated code outside the Docker sandbox.
- Keep commits small and meaningful.
- If an LLM provider fails or rate-limits, back off and retry; never crash the whole run.
- Prefer simple, working, demo-reliable solutions over clever ones. This must work flawlessly on camera.
