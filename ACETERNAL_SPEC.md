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

**Aceternal has two modes:**
- **Build Mode (main product, Section 14):** a multi-agent harness. The user opens or creates any project, briefs a lead agent, and a team of Claude Code (or Ollama-powered) agents builds it together: any language, any framework. The team works under a chosen process model (Waterfall / Agile / Free), and the 3D office shows it.
- **Experiment Mode (Sections 5–10):** sandboxed benchmark runs that measure which process model produces better software.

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

## 3B. Works without a Claude subscription (Ollama-only users)

Aceternal must be **fully usable by someone who has no Claude subscription**, using only free local models through Ollama. Both Experiment Mode and Build Mode must work end to end on Ollama alone.

- The **Claude Code CLI is still required** (it is free to install), because it is the agent engine for both engines. With `ANTHROPIC_BASE_URL=http://localhost:11434` and `ANTHROPIC_AUTH_TOKEN=ollama` set on the agent subprocess, it talks to Ollama and needs no Anthropic login. Verify this in the current Claude Code and Ollama docs, and confirm by actually running one agent turn with no Claude login.
- **Engine detection at startup** (extend `/api/health`):
  - Claude Code CLI installed? (required; if missing, show install instructions in the UI)
  - Claude subscription logged in? → Claude engine available
  - Ollama server reachable at `OLLAMA_URL`, and which models are pulled (`/api/tags`) → Ollama engine available
- **Default engine:** Claude if logged in, otherwise Ollama. If neither works, the UI shows a friendly setup screen, not an error.
- **First-run setup screen** in the UI: shows what was detected, lets the user pick the default engine and default Ollama model from the list of pulled models, and shows the commands to install Ollama and pull a recommended coding model.
- **Per-agent engine and model** (Build Mode hire dialog, and Experiment Mode settings): any agent can use Claude or any pulled Ollama model. Mixed teams are allowed.
- Show the engine on each agent in the office (a small badge on the desk: "Claude" / "Ollama · <model>").
- **Weaker local models:** keep prompts shorter for Ollama agents, give them fewer tools, use the JSON-in-prompt fallback for structured output, and allow more retries. Measure tool-call success rate per engine in metrics.
- **Hardware note in README:** local models need enough RAM/VRAM; recommend a small coding model for 8–16 GB machines and a larger one for stronger GPUs. Do not hard-code model names; read them from Ollama.
- Never store or print any Anthropic credential; the Ollama env vars are set only on agent subprocesses.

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

**Agents in events.** Every agent field is an **AgentRef** `{id, role, name}`: `id` is stable for the agent's lifetime, `role` is one of `ace / analyst / architect / developer / tester / reviewer`, `name` is the display name. Any number of agents, several per role. *Compatibility:* runs recorded with a bare role string (`"developer"`) are upgraded on read to `{id: "developer", role: "developer", name: "Developer"}`, and early Build Mode events that stored only `agent_id` are migrated on startup, so every old run still replays.

| type | payload | What the office shows |
|---|---|---|
| `run_started` | task, mode | Scene loads (Tower or Studio) |
| `agent_status` | agent (AgentRef), status: idle / thinking / tool / blocked / done | Desk lamp colour + character animation |
| `agent_message` | from (AgentRef), to (AgentRef, `team` or `manager`), summary, full_text | Speech bubble; document carried or dropped to recipient |
| `phase_changed` | phase name | Tower: highlight active floor |
| `sprint_started` / `sprint_ended` | sprint number, backlog items | Studio: stand-up huddle, day/night cycle, sprint clock |
| `standup` | updates: [{agent (AgentRef), update}] | Speech bubbles in the stand-up circle |
| `backlog_updated` | items: id, title, status (todo / doing / done), priority | Sticky notes move on sprint board |
| `tool_call` / `tool_result` | agent (AgentRef), tool, args_summary / result_summary | Character walks to the equipment (test machine / filing cabinet / quality scanner) |
| `file_changed` | path, agent (AgentRef), commit, additions, deletions | Paper flies to the shared repository shelf |
| `tests_result` | passed, failed, coverage | Scoreboard update |
| `bug_found` | id, description, test name | A glowing bug creature crawls out of the Developer's monitor |
| `bug_fixed` | id | Bug pops into confetti |
| `review_verdict` | verdict: approve / reject, reasons | Stamp animation on Reviewer's desk |
| `approval_request` | agent (AgentRef), action, reason | Agent walks to the Manager's glass door and knocks; approval dialog opens |
| `metrics_update` | metrics snapshot (all optional): tests_passed, tests_failed, coverage, quality_score, bugs_open, fix_rounds, sprint, llm_calls, elapsed_s | Scoreboard/HUD |
| `run_completed` | final metrics snapshot (same fields), outcome: success / failed / stopped | Celebration or failure scene, link to results |
| `agent_hired` | agent (AgentRef), engine (claude / ollama), model | Build Mode: a new character walks in and sits at a new desk |
| `agent_removed` | agent (AgentRef) | Build Mode: the character walks out |
| `session_entry` | agent (AgentRef), kind (user / turn_started / text / thinking / tool_use / tool_result / turn_completed / error / system), text, tool, tool_use_id, is_error, data | Build Mode: live session view; thinking, walking to equipment, speech bubbles |
| `mission_started` / `mission_updated` / `mission_completed` | mission: id, goal, process (free / agile / waterfall), status (running / paused / wrapping_up / completed / stopped), outcome (success / budget / stalled / stopped / failed), briefs [agent, instructions], turns_used, turn_budget, summary | Build Mode (H2): mission bar, Live Feed mission cards, Ace's final report |
| `approval_resolved` | agent (AgentRef), action, decision (approved / denied / always / timeout) | The agent leaves the Manager's door and carries on (or looks frustrated) |

Live-only WebSocket frames (not events: never stored or replayed): `{"live": "delta", run_id, agent, block: text / thinking, text}` carries an agent's reply while it is being written (Claude Code `--include-partial-messages`), so the Live Feed streams it; the final `session_entry` text replaces it.

---|---|---|
| `run_started` | task, mode | Scene loads (Tower or Studio) |
| `agent_status` | agent, status: idle / thinking / tool / blocked / done | Desk lamp colour + character animation |
| `agent_message` | from, to, summary, full_text | Speech bubble; document carried or dropped to recipient |
| `phase_changed` | phase name | Tower: highlight active floor |
| `sprint_started` / `sprint_ended` | sprint number, backlog items | Studio: stand-up huddle, day/night cycle, sprint clock |
| `standup` | per-agent one-line update | Speech bubbles in the stand-up circle |
| `backlog_updated` | items with status | Sticky notes move on sprint board |
| `tool_call` / `tool_result` | agent, tool, args summary, result summary | Character walks to the equipment (test machine / filing cabinet / quality scanner) |
| `file_changed` | path, agent, commit, diff stats | Paper flies to the shared repository shelf |
| `tests_result` | passed, failed, coverage | Scoreboard update |
| `bug_found` | id, description, test name | A glowing bug creature crawls out of the Developer's monitor |
| `bug_fixed` | id | Bug pops into confetti |
| `review_verdict` | approve/reject, reasons | Stamp animation on Reviewer's desk |
| `approval_request` | action, reason | Agent walks to the Manager's glass door and knocks; approval dialog opens |
| `metrics_update` | current metrics | Scoreboard/HUD |
| `run_completed` | final metrics, outcome | Celebration or failure scene, link to results |

---

## 9. 3D office design

General style: **two worlds**. The **2D UI** (sidebar, top bar, panels, dialogs) is **white and minimalistic** (Section 9A). The **3D office** is **colourful, warm and lively**: a wooden floor, soft pastel walls per zone, a big window band with a bright sky, rugs, plants, bookshelves, a coffee corner and a lounge, desks with mugs, keyboards, notebooks and monitors showing code. **Realistic, rigged and animated people** work in it. Each agent's signature colour is on their shirt, desk lamp, name tag dot and feed messages.

**Characters:** realistic rigged GLB people (CC0: Quaternius Universal Base Characters + Modular Outfits + Universal Animation Library, one shared skeleton). Each agent gets a distinct, stable look from its id (body, hairstyle, hair colour, skin tone) and wears its **signature colour on its shirt**. Animations crossfade: sitting idle, sitting + typing, sitting + thinking (hand on chin), standing up, walking, sitting down, standing talking (gestures), using equipment, celebrating, frustrated (head in hands). Typing, thinking and frustrated are procedural layers on the sitting clip, since the free animation pack has none. Agents **sit on their chairs** facing their monitor, stand up before walking, walk around the desk ring (never through furniture) and sit back down. Name tags and speech bubbles float above heads. A v1 procedural figure set remains as a fallback if assets fail to load.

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

## 9A. Design system

### 2D UI: white and minimalistic
**Principles:** lots of whitespace, few elements per screen, no gradients, no heavy shadows, no neon, no dark backgrounds. Colour is used only to carry meaning (which agent, what status).

**Colour tokens** (defined once as CSS variables / Tailwind theme in `frontend/src/index.css`, used everywhere, including the 3D materials):
- Background `#FFFFFF`, surface `#FAFAFA`, subtle surface `#F4F4F5`
- Border `#E4E4E7` (1px), text `#18181B`, secondary text `#71717A`
- Accent (buttons, focus, links): `#2563EB`
- Agent signature colours: Ace `#18181B`, Analyst `#2563EB`, Architect `#D97706`, Developer `#7C3AED`, Tester `#059669`, Reviewer `#DC2626`
- Status: thinking blue, tool amber, blocked red, done green (same hues as above)

**Typography:** Inter, 14px base, weights 400/500/600 only; JetBrains Mono for code and session views.

**Components:** shadcn/ui restyled to the tokens (8px radius, 1px borders, a very soft shadow only on dialogs and the Agent Drawer), plus MicroKit (MIT) and atomix/ui microinteractions restyled to the same tokens. Icons: Lucide, 1.5px stroke.

**Layout:** the 3D office takes most of the screen; panels (Live Feed, Agent Drawer, team strip, input bar) are thin, white, separated by hairline borders, collapsible.

**Motion:** subtle and quick (150–250 ms UI transitions). Nothing bouncy except the bug-fixed confetti and the celebration.

**Light theme only** for now.

### 3D office: colourful and warm
**Office tokens** (also in `index.css`): warm wood floor and furniture, zone pastels (desks peach, task board mint, equipment lavender, coffee apricot, lounge rose, Manager's office light blue), fabric, rug, plant, metal, sky, hair and skin tones.

**Assets:** CC0 only, listed in `CREDITS.md` (Kenney Furniture Kit, Quaternius characters/outfits/animations, Poly Haven HDRI). GLBs are meshopt-compressed; furniture is reused per model; textures are procedural canvases (wood, code screens, whiteboard, posters, sky). Assets with restrictive licences stay local and git-ignored.

**Rendering:** HDRI environment, warm window daylight with soft shadows, SSAO (N8AO) and subtle bloom on screens and lamps, ACES tone mapping. Desk lamps and monitor glow show agent status. Camera: close, slightly low perspective view; smooth zoom; clicking an agent (or opening its drawer) flies to their desk, double-click resets. A loading screen covers the first download.

**Performance:** 60 fps on a normal laptop with up to 8 agents. The **Graphics: High / Low** setting turns post-processing and real-time shadows off (contact shadows instead).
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

### Build Mode milestones (after Milestone 3, before Milestone 4)

- **H1 – Projects + single agent:** create/open a project folder, spawn one agent, chat with it, live session view in the Agent Drawer, `--resume` across restarts.
- **H2 – Team + Ace + team MCP:** multiple agents, Ace orchestration, inbox routing, task board, office driven by real events.
- **H3 – Approvals + safety:** `--permission-prompt-tool` → Manager's door, deny list, budgets, circuit breaker.
- **H4 – Git worktrees + merge flow + Code view** with diffs per agent.
- **H5 – Process models in Build Mode, per-agent engine choice (Claude / Ollama), Preview station, project memory.**

Then continue with Experiment Mode Milestones 4–9.

---

## 13. Rules for you (Claude Code)

- Ask me before: adding a major dependency not listed here, changing the event schema, or changing the architecture.
- Never hard-code API keys; read from `.env`.
- Never execute AI-generated code outside the Docker sandbox.
- Keep commits small and meaningful.
- If an LLM provider fails or rate-limits, back off and retry; never crash the whole run.
- Prefer simple, working, demo-reliable solutions over clever ones. This must work flawlessly on camera.

---

## 14. Build Mode — the multi-agent harness

Goal: a local-first harness where the user builds **any real project** with a team of AI agents, watched in the 3D office. It must be our own design, not a copy of any existing harness (e.g. Munder Difflin). Its differentiators: **process-model-driven teamwork** (the office layout and the team's workflow follow Waterfall, Agile or Free), the 3D office, and measured results.

### 14.1 Projects
- The user creates a new project (empty folder + `git init`) or opens an existing folder.
- Each project has its own agents, task board, memory, event history and settings, stored in SQLite plus a `.aceternal/` folder inside the project (gitignored).
- Several projects can exist; one is open at a time in the office.

### 14.2 Agents
- Default team: **Ace** (lead / orchestrator), Analyst, Architect, Developer(s), Tester, Reviewer. The user can **hire** (add) or **fire** (remove) agents, rename them, and edit each role prompt. Multiple Developers are allowed.
- Each agent = a long-lived **Claude Code session**: each turn is a `claude -p ... --output-format stream-json --verbose --resume <session_id>` run (Section 3A), working directory = that agent's git worktree.
- **Engine per agent:** Claude (subscription) or Ollama (local model), chosen when hiring. E.g. Ace and Reviewer on Claude, Developers on Ollama to save usage.
- Unlike Experiment Mode, Build Mode agents **do get Claude Code's normal tools including Bash**, protected by the approval system (14.5).
- The user can open any agent's **session view** (live stream of its thoughts, tool calls and results, rendered like a terminal) and **message that agent directly**.

### 14.3 Ace and team communication
- The user mainly talks to **Ace**. Ace breaks the request into tasks, assigns them, tracks progress and reports back.
- A **team MCP server** (FastMCP) is attached to every Build Mode agent, with tools:
  - `send_message(to, text)` — `to` = agent name, `team`, or `manager` (the user)
  - `read_inbox()`
  - `create_task(title, description, assignee, depends_on)` (Ace only), `update_task(id, status, note)`, `list_tasks()`
  - `request_review(task_id)`, `ask_manager(question)` (shows as "asked you" in the UI)
  - `remember(note)` / `recall(query)` — per-agent and project-wide markdown memory
- An **orchestrator** in the backend routes messages between inboxes and **wakes** idle agents (starts their next `--resume` turn) when they have new mail or an assigned task. Agents never spawn each other's processes directly.
- Cap on concurrently running agents (default 3) so the laptop and usage limits survive.

**As built (H2):**
- **Missions.** The manager briefs the team: one shared goal, one instruction box per agent (pre-filled from the role), a process model (Free / Agile / Waterfall) and a turn budget. Each agent's first mission message is its brief: goal, its own instructions, the roster (who does what) and the process rules; the team rules are in every turn's system prompt. Missions and their briefs are stored and listed under Missions.
- **The team MCP server is served by the backend itself** at `/mcp/team/<agent token>` (MCP Streamable HTTP with plain JSON responses; verified with Claude Code 2.1.302, which tries `server/discover`, then falls back to `initialize`). The token identifies the agent, so only the lead sees `create_task`. An extra tool `submit_review(verdict, note)` belongs to the approver (the Reviewer, else Ace).
- **Inbox** in SQLite (survives restarts). Mail is delivered at the start of the recipient's next turn. Direct messages, new or newly unblocked tasks wake idle agents (1.5 s debounce, so a burst arrives as one turn); team broadcasts and briefs wait for the next turn. Tasks have short numbers (T1, T2, ...) and a history (created, moved, assigned, notes, review requests); agents cannot start a task until its dependencies are Done.
- **Ending.** When every mission task is Done the approver is asked for the final review; an approval, the turn budget, or a stall (nobody working and no mail, after 2 nudges to the lead) makes Ace write the final report (`send_message(to="manager")`), then the mission completes. The manager can pause, resume and stop the mission and message any agent at any time.

### 14.4 Task board
- Kanban with three columns: **To do → Doing → Done**, with dependencies and assignee. Every change is a `task_created` / `task_updated` / `task_deleted` event.
- In the office it is the sprint board wall (Agile) or a per-floor clipboard (Waterfall). In the 2D UI it is a full board the user can also edit by dragging.

### 14.5 Safety and approvals
- Each agent runs with Claude Code's `--permission-prompt-tool` pointing to our own **approval MCP tool**. Verify the flag and its expected response format in the current docs.
  *Verified (Claude Code 2.1.302, built early at the user's request):* `--permission-prompts host --permission-prompt-tool mcp__team__approval`; the tool receives `{tool_name, input, tool_use_id}` and answers with a text block holding `{"behavior": "allow", "updatedInput": <input>}` or `{"behavior": "deny", "message": "..."}`. Safe commands are pre-allowed with `--allowedTools "Bash(<command>)"` rules; `acceptEdits` allows file edits inside the project. Time spent waiting for the manager does not count towards the turn timeout (approvals time out after 15 minutes as a deny).
- Policy, configurable per project:
  - **Auto-allow:** reading files, editing files inside the agent's worktree, safe commands (tests, linters, builds, `git status/diff/log`).
  - **Ask the Manager:** installing packages, network commands, running servers, `git push`, deleting files, anything outside the worktree.
  - **Always deny:** commands matching a deny list (e.g. disk formatting, recursive delete outside the project, reading `~/.ssh` or `.env` files of other projects).
- "Ask" requests become `approval_request` events: the agent walks to the Manager's glass door and knocks, and a dialog shows the exact command with Approve / Deny / Always allow for this project.
- **Budgets and circuit breaker:** per-agent and per-project caps on turns; detect loops (same error or same action repeated N times) → steer the agent with a message, then pause it, then stop it and tell Ace and the user.
  *As built:* within a turn, the same action 4 times or the same tool error 3 times stops the turn; 3 failed turns in a row count the same. Strike 1 steers (a note naming what it repeats), 2 pauses (held until the manager resumes it from its card or messages it; Ace is told), 3 stops it for the mission (mail dropped; Ace is told to reassign). Each agent also has a per-mission turn cap (`AGENT_TURN_CAP`, default 20) besides the mission's total turn budget. Event: `circuit_breaker` (agent, level steer / pause / stop / released, reason).
- Optional later: run a project inside a Docker dev container.

### 14.6 Git workflow
- Each agent works on its own **git worktree + branch** (`aceternal/<agent>/<task-id>`), so agents never overwrite each other.
- When a task reaches Review, the Reviewer reviews the diff; on approval, Ace merges into the main branch. Merge conflicts go back to the author agent.
- Code view (Monaco) shows the file tree, each agent's branch, and diffs per commit.
- *As built (H3):* Developers, Testers, Analysts and Architects get a worktree at hire (`.aceternal/worktrees/<slug>`, branch `aceternal/<slug>/home`); Ace (the integrator) and the Reviewer work on main in the project folder. A Claude Code session belongs to the folder it started in, so agents whose session already started keep theirs. Starting a task puts the agent on `aceternal/<slug>/T<n>` from main with its dependencies' branches merged in; marking it done commits what was left uncommitted; the final review's approval merges every finished task branch into main in order (`--no-ff`). A conflict aborts that merge, reopens the task and tells the author (`git merge main` is on the safe list). Worktree agents also get `--add-dir` for the attachments. Not a git repository, or no git: everyone works in the project folder. Event: `merge_completed`.

### 14.7 Process models in Build Mode (our unique feature)
When the user starts work, they choose how the team operates; Ace's prompt and the orchestrator enforce it, and the office scene follows:
- **Waterfall → Tower:** Ace runs the phases in order (requirements → design → implementation → testing → review); handoffs are documents dropping down the chute.
- **Agile → Open Studio:** Ace plans sprints from a prioritised backlog, holds stand-ups (each agent posts a one-line update), and does a sprint review with the user at the end of each sprint.
- **Free → Open Studio without sprints:** Ace assigns tasks freely (closest to a general harness).
All Build Mode runs also record metrics (Section 10) so real projects add to the comparison data.

### 14.8 Preview
- A **Preview station** prop in the office: when an agent starts a dev server (after approval), its URL appears in the UI with an "Open preview" button.
- *As built:* agents call `start_preview(command, port)`; after the manager approves (deny list applies), Aceternal itself runs the command in the agent's folder (Git Bash on Windows), so the server outlives the agent's turn. When the port answers: `preview_ready` (URL, Open preview in a bar, the Live Feed and the kiosk); stopped or exited: `preview_stopped`. One preview per agent; stopped with the project and on shutdown.
- *Code view as built:* read-only, from git: branch picker (main and each agent's branches with their task), file tree and viewer (line numbers, light highlighting), "Changes vs main" (`main...branch`) and per-commit diffs; folders without git get a plain listing. (Monaco can replace the viewer if editing is wanted later.)

### 14.10 Images in prompts
- The manager can attach images (PNG / JPG / WEBP / GIF, at most 10 MB each, 5 per message) by paste, drag and drop or the paperclip: in the chat input, in direct messages to any agent, and in the mission briefing (the shared goal and each agent's box). The browser downscales images to a longest side of 2000 px before uploading; the backend checks the real type from the file's first bytes.
- Files live in the project at `.aceternal/attachments/<id>.<ext>` (gitignored); metadata in SQLite (`Attachment`).
- Delivery (verified with Claude Code 2.1.302): when a turn has images, the prompt goes in with `--input-format stream-json` as one user message with base64 image content blocks (they stay in the session across `--resume`), and the prompt text also lists each image's path so the agent can look again with Read or pass it on. Images beyond about 6 MB per turn are given by path only (Claude Code caps piped stdin at 10 MB).
- Agents forward images with `send_message(..., attachments=[...])` (attachment paths or image files inside the project).
- Ollama agents: vision comes from Ollama's `/api/show` capabilities ("vision"). A message with images to an agent whose model cannot see them is refused with "<Agent>'s model can't see images. Send text only, or switch this agent to Claude / a vision model"; images are never dropped silently. Agents can switch engine (`PATCH /api/agents/{id}`).
- Events carry `attachments` (id, name, media_type, width, height) on `agent_message`, `MissionView` (goal) and `MissionBrief`; manager messages carry them in `session_entry.data`. Replays show the images while the files exist, a placeholder otherwise.

### 14.9 Events
Reuse the Section 8 events. Add only what is needed, e.g. `task_created` / `task_updated`, `agent_hired` / `agent_removed`, `inbox_delivered`, `merge_completed`, `preview_ready`, `circuit_breaker`. Ask me before changing existing event fields.
H2 added `mission_started` / `mission_updated` / `mission_completed` and `approval_resolved` (new types only). Agent-to-agent messages reuse `agent_message`; approvals reuse `approval_request`.
