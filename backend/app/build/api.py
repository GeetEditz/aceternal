"""REST endpoints for Build Mode: projects, agents, messages."""

import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from app.build import attachments as atts
from app.build import gitflow, vision
from app.build.projects import ProjectError, create_project, open_project, remove_aceternal_dir
from app.build.supervisor import AgentSupervisor
from app.config import get_settings
from app.db import get_session
from app.events import broadcaster
from app.setup.store import get_engine_setting
from app.models import Agent, EventRecord, Project, Run, Task, utcnow

router = APIRouter(prefix="/api")

def get_supervisor(request: Request) -> AgentSupervisor:
    supervisor: AgentSupervisor = request.app.state.supervisor
    return supervisor


def _project_or_404(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


# --- Projects ----------------------------------------------------------------


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    parent_dir: str | None = None  # default: settings.projects_dir


class OpenProjectRequest(BaseModel):
    path: str


@router.get("/projects", response_model=list[Project])
def list_projects(session: Session = Depends(get_session)) -> list[Project]:
    return list(session.exec(select(Project).order_by(col(Project.last_opened_at).desc())).all())


@router.post("/projects", response_model=Project, status_code=201)
def new_project(req: CreateProjectRequest, session: Session = Depends(get_session)) -> Project:
    parent = Path(req.parent_dir).expanduser() if req.parent_dir else get_settings().projects_dir
    try:
        return create_project(session, req.name, parent)
    except ProjectError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/projects/open", response_model=Project)
def open_existing(req: OpenProjectRequest, session: Session = Depends(get_session)) -> Project:
    try:
        return open_project(session, req.path)
    except ProjectError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/projects/{project_id}")
async def delete_project(project_id: str, session: Session = Depends(get_session),
                         supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, object]:
    """Remove a project from Aceternal: its agents, sessions, tasks and history.

    The project's files on disk are never touched; only Aceternal's own
    `.aceternal/` folder inside it is removed.
    """
    project = _project_or_404(session, project_id)
    agents = session.exec(select(Agent).where(Agent.project_id == project_id)).all()
    for agent in agents:
        supervisor.stop(agent.id)
    await supervisor.previews.stop_project(project_id)  # before its event history goes
    for task in session.exec(select(Task).where(Task.project_id == project_id)).all():
        session.delete(task)
    session.commit()
    for agent in agents:
        session.delete(agent)
    for record in session.exec(select(EventRecord).where(EventRecord.run_id == project.run_id)).all():
        session.delete(record)
    run = session.get(Run, project.run_id)
    path = project.path
    session.delete(project)
    session.commit()
    if run is not None:
        session.delete(run)
        session.commit()
    remove_aceternal_dir(Path(path))
    return {"deleted": True, "files_kept": path}


@router.get("/projects/{project_id}", response_model=Project)
def get_project(project_id: str, session: Session = Depends(get_session)) -> Project:
    return _project_or_404(session, project_id)


class DirListing(BaseModel):
    path: str
    parent: str | None
    dirs: list[str]


@router.get("/fs/dirs", response_model=DirListing)
def list_dirs(path: str | None = None) -> DirListing:
    """Folder browser for "Open project" (local-first app; folders only, no file contents)."""
    folder = Path(path).expanduser() if path else Path.home()
    if not folder.is_absolute() or not folder.is_dir():
        raise HTTPException(400, "not a folder")
    folder = folder.resolve()
    try:
        dirs = sorted(
            (p.name for p in folder.iterdir() if p.is_dir() and not p.name.startswith((".", "$"))),
            key=str.lower,
        )
    except PermissionError:
        dirs = []
    parent = str(folder.parent) if folder.parent != folder else None
    return DirListing(path=str(folder), parent=parent, dirs=dirs)


# --- Agents ------------------------------------------------------------------


class HireAgentRequest(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    role: Literal["ace", "analyst", "architect", "developer", "tester", "reviewer"] = "ace"
    engine: Literal["claude", "ollama"] | None = None
    model: str | None = None


class AgentView(BaseModel):
    id: str
    project_id: str
    name: str
    role: str
    engine: str
    model: str
    session_id: str
    session_started: bool
    workdir: str = ""
    status: str
    turns: int
    cost_usd: float
    busy: bool = False
    # Can the agent's model see images? None = unknown (Ollama not reachable).
    vision: bool | None = True
    # Held by the circuit breaker: {"level": "pause" | "stop", "reason": ...}
    held: dict[str, str] | None = None


def _view(agent: Agent, supervisor: AgentSupervisor, sees: bool | None = True) -> AgentView:
    held = supervisor.breaker.held.get(agent.id)
    return AgentView(**agent.model_dump(), busy=supervisor.is_busy(agent.id), vision=sees,
                     held={"level": held[0], "reason": held[1]} if held else None)


@router.get("/projects/{project_id}/agents", response_model=list[AgentView])
async def list_agents(project_id: str, session: Session = Depends(get_session),
                supervisor: AgentSupervisor = Depends(get_supervisor)) -> list[AgentView]:
    _project_or_404(session, project_id)
    agents = session.exec(select(Agent).where(Agent.project_id == project_id, col(Agent.removed_at).is_(None))
                          .order_by(col(Agent.created_at))).all()
    return [_view(a, supervisor, await vision.can_see_images(a)) for a in agents]


@router.post("/projects/{project_id}/agents", response_model=AgentView, status_code=201)
async def hire_agent(project_id: str, req: HireAgentRequest, session: Session = Depends(get_session),
                     supervisor: AgentSupervisor = Depends(get_supervisor)) -> AgentView:
    project = _project_or_404(session, project_id)
    settings = get_settings()
    # Default engine: what the user chose at first-run setup, else .env.
    saved = get_engine_setting()
    default_engine = saved.engine if saved is not None else settings.aceternal_engine
    engine = req.engine or default_engine
    saved_model = saved.ollama_model if saved is not None and saved.engine == "ollama" else None
    model = req.model or (saved_model or settings.ollama_model if engine == "ollama" else settings.claude_model)
    agent = Agent(id=uuid.uuid4().hex[:12], project_id=project.id, name=req.name.strip(), role=req.role,
                  engine=engine, model=model, session_id=str(uuid.uuid4()))
    # Its own git worktree and branch (Section 14.6), when the project is a git repository.
    root = Path(project.path)
    if gitflow.wants_worktree(agent.role) and gitflow.is_repo(root):
        try:
            agent.workdir = gitflow.create_worktree(root, agent.name, agent.id)
        except gitflow.GitError:
            agent.workdir = ""  # works in the project folder instead
    session.add(agent)
    session.commit()
    session.refresh(agent)
    await broadcaster.emit(project.run_id, "agent_hired", {"agent": agent.ref(), "engine": engine, "model": model})
    return _view(agent, supervisor, await vision.can_see_images(agent))


@router.delete("/agents/{agent_id}")
async def fire_agent(agent_id: str, session: Session = Depends(get_session),
                     supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    """Fire an agent: stop its turn, hide it from the team, and let it walk out of the office."""
    agent = session.get(Agent, agent_id)
    if agent is None or agent.removed_at is not None:
        raise HTTPException(404, "agent not found")
    supervisor.stop(agent_id)
    agent.removed_at = utcnow()
    session.add(agent)
    session.commit()
    project = _project_or_404(session, agent.project_id)
    await broadcaster.emit(project.run_id, "agent_removed", {"agent": agent.ref()})
    return {"removed": True}


class MessageRequest(BaseModel):
    text: str = Field(default="", max_length=20000)
    attachments: list[str] = Field(default=[], max_length=atts.MAX_PER_MESSAGE)


@router.post("/agents/{agent_id}/messages", status_code=202)
async def message_agent(agent_id: str, req: MessageRequest, session: Session = Depends(get_session),
                        supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    agent = session.get(Agent, agent_id)
    if agent is None or agent.removed_at is not None:
        raise HTTPException(404, "agent not found")
    if not req.text.strip() and not req.attachments:
        raise HTTPException(422, "write a message or attach an image")
    try:
        atts.resolve(session, agent.project_id, req.attachments)
    except atts.AttachmentError as exc:
        raise HTTPException(400, str(exc)) from exc
    # Never drop images silently: a model that can't see them is refused, with what to do.
    if req.attachments and await vision.can_see_images(agent) is False:
        raise HTTPException(409, {"code": "no_vision", "message": vision.warning(agent)})
    await supervisor.send(agent_id, req.text, req.attachments)
    return {"queued": True}


class UpdateAgentRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    engine: Literal["claude", "ollama"] | None = None
    model: str | None = Field(default=None, min_length=1, max_length=120)


@router.patch("/agents/{agent_id}", response_model=AgentView)
async def update_agent(agent_id: str, req: UpdateAgentRequest, session: Session = Depends(get_session),
                       supervisor: AgentSupervisor = Depends(get_supervisor)) -> AgentView:
    """Rename an agent or move it to another engine/model (its session carries on)."""
    agent = session.get(Agent, agent_id)
    if agent is None or agent.removed_at is not None:
        raise HTTPException(404, "agent not found")
    if (req.engine or req.model) and supervisor.is_busy(agent_id):
        raise HTTPException(409, f"{agent.name} is working; switch engines when the turn is over")
    settings = get_settings()
    if req.name:
        agent.name = req.name.strip()
    if req.engine and req.engine != agent.engine:
        agent.engine = req.engine
        saved = get_engine_setting()
        default_ollama = saved.ollama_model if saved is not None and saved.ollama_model else settings.ollama_model
        agent.model = req.model or (default_ollama if req.engine == "ollama" else settings.claude_model)
    elif req.model:
        agent.model = req.model
    session.add(agent)
    session.commit()
    session.refresh(agent)
    return _view(agent, supervisor, await vision.can_see_images(agent))


@router.post("/agents/{agent_id}/resume")
async def resume_agent(agent_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    """Let an agent the circuit breaker paused or stopped work again."""
    return {"resumed": await supervisor.release(agent_id)}


@router.post("/agents/{agent_id}/stop")
def stop_agent(agent_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    return {"stopped": supervisor.stop(agent_id)}
