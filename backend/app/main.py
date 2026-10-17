"""FastAPI entry point: REST endpoints + the per-run WebSocket event stream.

Run with:  uvicorn app.main:app --reload   (from the backend/ folder)
"""

import shutil
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError
from sqlmodel import Session, col, select

from app import __version__
from app.config import get_settings
from app.db import get_session, init_db
from app.events import EventAdapter, ProcessMode, broadcaster, event_to_json
from app.models import Run


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    init_db()
    yield


app = FastAPI(title="Aceternal", version=__version__, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------


class EngineHealth(BaseModel):
    engine: Literal["claude", "ollama"]
    model: str
    cli_found: bool
    detail: str


class Health(BaseModel):
    status: Literal["ok"]
    version: str
    engine: EngineHealth


@app.get("/api/health", response_model=Health)
def health() -> Health:
    settings = get_settings()
    cli_found = shutil.which("claude") is not None
    model = settings.ollama_model if settings.aceternal_engine == "ollama" else settings.claude_model
    # Full login / Ollama reachability checks arrive with the real agents (Milestone 5).
    detail = "Claude Code CLI found on PATH" if cli_found else "Claude Code CLI not found on PATH"
    return Health(
        status="ok",
        version=__version__,
        engine=EngineHealth(
            engine=settings.aceternal_engine, model=model, cli_found=cli_found, detail=detail
        ),
    )


# ---------------------------------------------------------------------------
# Runs
# ---------------------------------------------------------------------------


class CreateRunRequest(BaseModel):
    task: str
    mode: ProcessMode
    benchmark: str | None = None


@app.post("/api/runs", response_model=Run, status_code=201)
async def create_run(req: CreateRunRequest, session: Session = Depends(get_session)) -> Run:
    """Create a run record and emit `run_started`. (Agents are wired in later milestones.)"""
    settings = get_settings()
    run = Run(
        id=uuid.uuid4().hex[:12],
        task=req.task,
        mode=req.mode,
        benchmark=req.benchmark,
        engine=settings.aceternal_engine,
        model=settings.ollama_model if settings.aceternal_engine == "ollama" else settings.claude_model,
        status="running",
    )
    session.add(run)
    session.commit()
    session.refresh(run)
    await broadcaster.emit(run.id, "run_started", {"task": run.task, "mode": run.mode})
    return run


@app.get("/api/runs", response_model=list[Run])
def list_runs(session: Session = Depends(get_session)) -> list[Run]:
    return list(session.exec(select(Run).order_by(col(Run.created_at).desc())).all())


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
            if event.seq <= last_seq:
                continue
            await websocket.send_text(event_to_json(event))
            last_seq = event.seq
    except WebSocketDisconnect:
        pass
    finally:
        broadcaster.unsubscribe(run_id, queue)
