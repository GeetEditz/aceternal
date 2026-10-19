"""Missions API (H2): brief the team, start, pause / resume / stop, and past missions.

Also the manager's side of approvals (Approve / Deny / Always allow).
"""

import json
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from app.build import attachments as atts
from app.build import vision
from app.build.briefing import active_mission, default_instructions, mission_view
from app.build.supervisor import AgentSupervisor, lead_of, team_of
from app.config import get_settings
from app.db import get_session
from app.models import Agent, Mission, Project

router = APIRouter(prefix="/api")


def get_supervisor(request: Request) -> AgentSupervisor:
    supervisor: AgentSupervisor = request.app.state.supervisor
    return supervisor


def _project(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


def _mission(session: Session, mission_id: str) -> Mission:
    mission = session.get(Mission, mission_id)
    if mission is None:
        raise HTTPException(404, "mission not found")
    return mission


def _view(session: Session, mission: Mission) -> dict[str, Any]:
    agents = {a.id: a for a in session.exec(select(Agent).where(Agent.project_id == mission.project_id)).all()}
    return {**mission_view(mission, agents, session), "project_id": mission.project_id,
            "created_at": mission.created_at.isoformat(),
            "finished_at": mission.finished_at.isoformat() if mission.finished_at else None}


@router.get("/projects/{project_id}/missions")
def list_missions(project_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    _project(session, project_id)
    rows = session.exec(select(Mission).where(Mission.project_id == project_id)
                        .order_by(col(Mission.created_at).desc())).all()
    return [_view(session, m) for m in rows]


@router.get("/projects/{project_id}/missions/defaults")
def mission_defaults(project_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Pre-filled briefing: a sensible instruction per agent from their role."""
    _project(session, project_id)
    team = team_of(session, project_id)
    return {
        "briefs": [{"agent": a.ref(), "instructions": default_instructions(a.role)} for a in team],
        "turn_budget": get_settings().mission_turn_budget,
        "has_lead": lead_of(team) is not None,
    }


class BriefIn(BaseModel):
    agent_id: str
    instructions: str = Field(default="", max_length=4000)
    attachments: list[str] = []


class StartMission(BaseModel):
    goal: str = Field(min_length=1, max_length=8000)
    process: Literal["free", "agile", "waterfall"] = "free"
    briefs: list[BriefIn] = []
    turn_budget: int | None = Field(default=None, ge=1, le=500)
    attachments: list[str] = []  # images for the goal (everyone sees them)
    # The manager saw the "can't see images" warning and starts anyway: those
    # agents get the image paths with a note that they cannot view them.
    text_only_ok: bool = False


@router.post("/projects/{project_id}/missions", status_code=201)
async def start_mission(project_id: str, req: StartMission, session: Session = Depends(get_session),
                        supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, Any]:
    _project(session, project_id)
    if active_mission(session, project_id) is not None:
        raise HTTPException(409, "a mission is already running in this project; stop it first")
    team = team_of(session, project_id)
    if lead_of(team) is None:
        raise HTTPException(400, "the team needs a lead (Ace) to run a mission")
    given = {b.agent_id: b.instructions.strip() for b in req.briefs}
    unknown = set(given) - {a.id for a in team}
    if unknown:
        raise HTTPException(400, f"not on the team: {', '.join(sorted(unknown))}")
    images = {b.agent_id: b.attachments for b in req.briefs}
    try:
        atts.resolve(session, project_id, req.attachments)
        for ids in images.values():
            atts.resolve(session, project_id, ids)
    except atts.AttachmentError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not req.text_only_ok:
        blind = [a for a in team if (req.attachments or images.get(a.id)) and await vision.can_see_images(a) is False]
        if blind:
            raise HTTPException(409, {"code": "no_vision", "message": " ".join(vision.warning(a) for a in blind),
                                      "agents": [a.id for a in blind]})
    briefs = [{"agent_id": a.id, "instructions": given.get(a.id) or default_instructions(a.role),
               "attachments": images.get(a.id, [])} for a in team]
    mission = Mission(id=uuid.uuid4().hex[:12], project_id=project_id, goal=req.goal.strip(), process=req.process,
                      briefs_json=json.dumps(briefs), attachments_json=json.dumps(req.attachments),
                      turn_budget=req.turn_budget or get_settings().mission_turn_budget)
    session.add(mission)
    session.commit()
    session.refresh(mission)
    await supervisor.start_mission(mission)
    session.refresh(mission)
    return _view(session, mission)


@router.get("/missions/{mission_id}")
def get_mission(mission_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    return _view(session, _mission(session, mission_id))


@router.post("/missions/{mission_id}/pause")
async def pause_mission(mission_id: str, session: Session = Depends(get_session),
                        supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, Any]:
    _mission(session, mission_id)
    mission = await supervisor.set_paused(mission_id, True)
    return _view(session, mission)


@router.post("/missions/{mission_id}/resume")
async def resume_mission(mission_id: str, session: Session = Depends(get_session),
                         supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, Any]:
    _mission(session, mission_id)
    mission = await supervisor.set_paused(mission_id, False)
    return _view(session, mission)


@router.post("/missions/{mission_id}/stop")
async def stop_mission(mission_id: str, session: Session = Depends(get_session),
                       supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, Any]:
    mission = _mission(session, mission_id)
    if mission.status in ("completed", "stopped"):
        raise HTTPException(409, "the mission has already ended")
    await supervisor.stop_mission(mission_id)
    session.refresh(mission)
    return _view(session, mission)


# --- previews ------------------------------------------------------------------------


@router.get("/projects/{project_id}/previews")
def list_previews(project_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> list[dict[str, Any]]:
    return [p.view() for p in supervisor.previews.for_project(project_id) if p.status in ("starting", "ready")]


@router.get("/previews/{preview_id}/log")
def preview_log(preview_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, Any]:
    p = supervisor.previews.previews.get(preview_id)
    if p is None:
        raise HTTPException(404, "no such preview")
    return {**p.view(), "log": p.log[-120:]}


@router.post("/previews/{preview_id}/stop")
async def stop_preview(preview_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    return {"stopped": await supervisor.previews.stop(preview_id)}


# --- approvals -----------------------------------------------------------------------


@router.get("/projects/{project_id}/approvals")
def pending_approvals(project_id: str, supervisor: AgentSupervisor = Depends(get_supervisor)) -> list[dict[str, Any]]:
    return supervisor.approvals.pending(project_id)


class Decision(BaseModel):
    decision: Literal["approved", "denied", "always"]


@router.post("/approvals/{approval_id}")
def decide(approval_id: str, req: Decision, supervisor: AgentSupervisor = Depends(get_supervisor)) -> dict[str, bool]:
    if not supervisor.approvals.resolve(approval_id, req.decision):
        raise HTTPException(404, "no such pending approval (already answered or timed out)")
    return {"ok": True}
