"""FastAPI entry point: REST endpoints + the per-run WebSocket event stream.

Run with:  uvicorn app.main:app --reload   (from the backend/ folder)
"""

import asyncio
import json
import subprocess
import time
import uuid
from collections.abc import AsyncIterator, Coroutine
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError
from sqlmodel import Session, col, select

from app import __version__
from app.config import get_settings
from app.build.api import router as build_router
from app.build.tasks import router as tasks_router
from app.build.missions import router as missions_router
from app.build.attachments import router as attachments_router
from app.build.code import router as code_router
from app.build.mcp_http import router as mcp_router
from app.setup.api import router as setup_router
from app.build.supervisor import AgentSupervisor
from app.claude_runner import find_claude
from app.db import get_engine, get_session, init_db
from app.events import EventAdapter, ProcessMode, broadcaster, event_to_json
from app.fake_run import build_script
from app.media import now_playing
from app.models import Agent, Run
from app.replay import run_playback, steps_from_history

# Playback speed multiplier for fake runs and replays (1x, 2x, 5x ...).
Speed = Annotated[float, Field(gt=0, le=20)]

# Background playbacks; references are kept so tasks are not garbage-collected.
_tasks: set[asyncio.Task[None]] = set()


def _spawn(coro: Coroutine[Any, Any, None]) -> None:
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _reset_interrupted_agents() -> None:
    """Agents that were mid-turn when the backend stopped are idle now (their session is kept)."""
    with Session(get_engine()) as session:
        for agent in session.exec(select(Agent).where(Agent.status == "working")).all():
            agent.status = "idle"
            session.add(agent)
        session.commit()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    init_db()
    _reset_interrupted_agents()
    app.state.supervisor = AgentSupervisor()
    yield
    await app.state.supervisor.shutdown()
    for task in list(_tasks):
        task.cancel()


app = FastAPI(title="Aceternal", version=__version__, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(build_router)
app.include_router(tasks_router)
app.include_router(missions_router)
app.include_router(attachments_router)
app.include_router(code_router)
app.include_router(mcp_router)
app.include_router(setup_router)


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


class EngineHealth(BaseModel):
    engine: Literal["claude", "ollama"]
    model: str
    cli_found: bool
    logged_in: bool | None  # None = not checked (e.g. ollama engine)
    detail: str


class Health(BaseModel):
    status: Literal["ok"]
    version: str
    engine: EngineHealth


_auth_cache: tuple[float, bool | None] = (0.0, None)


def _claude_logged_in(claude_bin: str) -> bool | None:
    """`claude auth status` prints JSON with loggedIn; cached for a minute (it spawns a process)."""
    global _auth_cache
    checked_at, value = _auth_cache
    if time.monotonic() - checked_at < 60 and value is not None:
        return value
    try:
        out = subprocess.run([claude_bin, "auth", "status"], capture_output=True, text=True, timeout=20,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        value = bool(json.loads(out.stdout).get("loggedIn"))
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError):
        value = None
    _auth_cache = (time.monotonic(), value)
    return value


@app.get("/api/health", response_model=Health)
def health() -> Health:
    settings = get_settings()
    claude_bin = find_claude(settings.claude_bin)
    model = settings.ollama_model if settings.aceternal_engine == "ollama" else settings.claude_model
    logged_in: bool | None = None
    if claude_bin is None:
        detail = "Claude Code CLI not found on PATH"
    elif settings.aceternal_engine == "claude":
        logged_in = _claude_logged_in(claude_bin)
        detail = {True: "Claude Code ready (logged in)", False: "Claude Code is not logged in: run `claude` once",
                  None: "Claude Code found; login status unknown"}[logged_in]
    else:
        detail = "Claude Code found (Ollama check arrives in H5)"
    return Health(
        status="ok",
        version=__version__,
        engine=EngineHealth(engine=settings.aceternal_engine, model=model, cli_found=claude_bin is not None,
                            logged_in=logged_in, detail=detail),
    )


# ---------------------------------------------------------------------------
# Ambient: music on this PC (speakers in the office dance)
# ---------------------------------------------------------------------------


@app.get("/api/media/now-playing")
def media_now_playing() -> dict[str, object]:
    """Only whether Spotify is running/playing; never what is playing."""
    np = now_playing()
    return {"source": np.source, "running": np.running, "playing": np.playing}


# ---------------------------------------------------------------------------
# Runs
# ---------------------------------------------------------------------------


class CreateRunRequest(BaseModel):
    task: str
    mode: ProcessMode
    benchmark: str | None = None


def _new_run(session: Session, **fields: Any) -> Run:
    settings = get_settings()
    defaults: dict[str, Any] = {
        "id": uuid.uuid4().hex[:12],
        "engine": settings.aceternal_engine,
        "model": settings.ollama_model if settings.aceternal_engine == "ollama" else settings.claude_model,
    }
    run = Run(**(defaults | fields))
    session.add(run)
    session.commit()
    session.refresh(run)
    return run


@app.post("/api/runs", response_model=Run, status_code=201)
async def create_run(req: CreateRunRequest, session: Session = Depends(get_session)) -> Run:
    """Create a run record and emit `run_started`. (Agents are wired in later milestones.)"""
    run = _new_run(session, task=req.task, mode=req.mode, benchmark=req.benchmark, status="running")
    await broadcaster.emit(run.id, "run_started", {"task": run.task, "mode": run.mode})
    return run


# ---------------------------------------------------------------------------
# Fake runs, Race, Replay (no LLM calls)
# ---------------------------------------------------------------------------

DEFAULT_TASK = "Library management system (books, members, borrow/return, fines)"


class FakeRunRequest(BaseModel):
    task: str = DEFAULT_TASK
    mode: ProcessMode
    speed: Speed = 1.0
    seed: int | None = None


class FakeRaceRequest(BaseModel):
    task: str = DEFAULT_TASK
    speed: Speed = 1.0
    seed: int | None = None


class RaceResponse(BaseModel):
    race_id: str
    waterfall: Run
    agile: Run


class ReplayRequest(BaseModel):
    speed: Speed = 1.0


def _fake_engine() -> dict[str, Any]:
    return {"engine": "fake", "model": None, "benchmark": "library", "kind": "fake"}


@app.post("/api/fake/runs", response_model=Run, status_code=201)
async def start_fake_run(req: FakeRunRequest, session: Session = Depends(get_session)) -> Run:
    run = _new_run(session, task=req.task, mode=req.mode, speed=req.speed, **_fake_engine())
    _spawn(run_playback(run.id, build_script(req.mode, req.task, req.seed), req.speed))
    return run


@app.post("/api/fake/race", response_model=RaceResponse, status_code=201)
async def start_fake_race(req: FakeRaceRequest, session: Session = Depends(get_session)) -> RaceResponse:
    """Race mode: the same task in both process models, started at the same moment."""
    race_id = uuid.uuid4().hex[:12]
    runs = {
        mode: _new_run(session, task=req.task, mode=mode, speed=req.speed, race_id=race_id, **_fake_engine())
        for mode in ("waterfall", "agile")
    }
    for mode, run in runs.items():
        _spawn(run_playback(run.id, build_script(mode, req.task, req.seed), req.speed))  # type: ignore[arg-type]
    return RaceResponse(race_id=race_id, waterfall=runs["waterfall"], agile=runs["agile"])


@app.post("/api/runs/{run_id}/replay", response_model=Run, status_code=201)
async def replay_run(run_id: str, req: ReplayRequest, session: Session = Depends(get_session)) -> Run:
    """Replay a stored run as a new run, at the chosen speed, with no LLM calls."""
    source = session.get(Run, run_id)
    if source is None:
        raise HTTPException(404, "run not found")
    if source.status in ("created", "running"):
        raise HTTPException(409, "run is still in progress")
    steps = steps_from_history(source)
    run = _new_run(
        session, task=source.task, mode=source.mode, benchmark=source.benchmark,
        engine=source.engine, model=source.model, kind="replay", speed=req.speed, replay_of=source.id,
    )
    _spawn(run_playback(run.id, steps, req.speed))
    return run


@app.get("/api/runs", response_model=list[Run])
def list_runs(race_id: str | None = None, session: Session = Depends(get_session)) -> list[Run]:
    """All runs except Build Mode project channels (those are listed as projects)."""
    query = select(Run).where(Run.kind != "build").order_by(col(Run.created_at).desc())
    if race_id:
        query = query.where(Run.race_id == race_id)
    return list(session.exec(query).all())


@app.get("/api/runs/{run_id}", response_model=Run)
def get_run(run_id: str, session: Session = Depends(get_session)) -> Run:
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(404, "run not found")
    return run


@app.get("/api/runs/{run_id}/events")
def list_events(run_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    if session.get(Run, run_id) is None:
        raise HTTPException(404, "run not found")
    return [EventAdapter.dump_python(e, mode="json", by_alias=True) for e in broadcaster.history(run_id)]


# ---------------------------------------------------------------------------
# Dev helper: inject any event by hand (handy for building the frontend)
# ---------------------------------------------------------------------------


class InjectEventRequest(BaseModel):
    type: str
    payload: dict[str, Any]


@app.post("/api/dev/runs/{run_id}/events", status_code=201)
async def inject_event(
    run_id: str, req: InjectEventRequest, session: Session = Depends(get_session)
) -> dict[str, Any]:
    if not get_settings().dev_mode:
        raise HTTPException(403, "dev_mode is disabled")
    if session.get(Run, run_id) is None:
        raise HTTPException(404, "run not found")
    try:
        event = await broadcaster.emit(run_id, req.type, req.payload)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False)) from exc
    return EventAdapter.dump_python(event, mode="json", by_alias=True)


# ---------------------------------------------------------------------------
# WebSocket: history first (catch-up), then live events
# ---------------------------------------------------------------------------


@app.websocket("/ws/runs/{run_id}")
async def run_stream(websocket: WebSocket, run_id: str) -> None:
    await websocket.accept()
    # Subscribe *before* reading history so no event can slip through the gap;
    # duplicates are filtered out by sequence number.
    queue = broadcaster.subscribe(run_id)
    last_seq = 0
    try:
        for event in broadcaster.history(run_id):
            await websocket.send_text(event_to_json(event))
            last_seq = event.seq
        while True:
            event = await queue.get()
            if isinstance(event, dict):  # live-only frame (streaming text)
                await websocket.send_text(json.dumps(event))
                continue
            if event.seq <= last_seq:
                continue
            await websocket.send_text(event_to_json(event))
            last_seq = event.seq
    except WebSocketDisconnect:
        pass
    finally:
        broadcaster.unsubscribe(run_id, queue)


# ---------------------------------------------------------------------------
# Production: serve the built frontend, with an SPA fallback so deep links
# (e.g. /projects/abc/agents/xyz) load index.html and the client router takes over.
# Registered last, so /api and /ws routes always win.
# ---------------------------------------------------------------------------


@app.get("/{full_path:path}", include_in_schema=False)
def spa_fallback(full_path: str) -> FileResponse:
    if full_path.startswith(("api/", "ws/")) or full_path in ("api", "ws"):
        raise HTTPException(404, "not found")
    dist = get_settings().frontend_dist.resolve()
    index = dist / "index.html"
    if not index.is_file():
        raise HTTPException(404, "frontend not built (run `npm run build` in frontend/)")
    asset = (dist / full_path).resolve()
    if full_path and asset.is_file() and asset.is_relative_to(dist):
        return FileResponse(asset)
    return FileResponse(index)
