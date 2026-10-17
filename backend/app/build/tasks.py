"""Task board API (Section 14.4): To do -> Doing -> Done.

Every change is also an event (task_created / task_updated / task_deleted) on
the project's channel, so the office's board wall and every open browser stay
in sync, and the history can be replayed.
"""

import json
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from app.db import get_session
from app.events import broadcaster
from app.models import Agent, Project, Task, utcnow

router = APIRouter(prefix="/api")

Status = Literal["todo", "doing", "done"]


def task_view(session: Session, task: Task) -> dict[str, Any]:
    agent = session.get(Agent, task.assignee_id) if task.assignee_id else None
    return {
        "id": task.id,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "assignee": agent.ref() if agent else None,
        "depends_on": json.loads(task.depends_on_json),
        "order": task.order,
    }


def _project(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


def _check_assignee(session: Session, project_id: str, assignee_id: str | None) -> None:
    if assignee_id is None:
        return
    agent = session.get(Agent, assignee_id)
    if agent is None or agent.project_id != project_id or agent.removed_at is not None:
        raise HTTPException(400, "assignee is not on this project's team")


def _check_deps(session: Session, project_id: str, deps: list[str], self_id: str | None = None) -> None:
    for dep in deps:
        other = session.get(Task, dep)
        if dep == self_id or other is None or other.project_id != project_id:
            raise HTTPException(400, f"invalid dependency {dep}")


@router.get("/projects/{project_id}/tasks")
def list_tasks(project_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    _project(session, project_id)
    tasks = session.exec(select(Task).where(Task.project_id == project_id).order_by(col(Task.order))).all()
    return [task_view(session, t) for t in tasks]


class CreateTask(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    status: Status = "todo"
    assignee_id: str | None = None
    depends_on: list[str] = []


@router.post("/projects/{project_id}/tasks", status_code=201)
async def create_task(project_id: str, req: CreateTask, session: Session = Depends(get_session)) -> dict[str, Any]:
    project = _project(session, project_id)
    _check_assignee(session, project_id, req.assignee_id)
    _check_deps(session, project_id, req.depends_on)
    last = session.exec(
        select(Task).where(Task.project_id == project_id, Task.status == req.status).order_by(col(Task.order).desc())
    ).first()
    task = Task(
        id=uuid.uuid4().hex[:10], project_id=project_id, title=req.title.strip(), description=req.description,
        status=req.status, assignee_id=req.assignee_id, depends_on_json=json.dumps(req.depends_on),
        order=(last.order + 1) if last else 0,
    )
    session.add(task)
    session.commit()
    view = task_view(session, task)
    await broadcaster.emit(project.run_id, "task_created", {"task": view})
    return view


class UpdateTask(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    status: Status | None = None
    # "" unassigns
    assignee_id: str | None = None
    depends_on: list[str] | None = None
    order: float | None = None


@router.patch("/tasks/{task_id}")
async def update_task(task_id: str, req: UpdateTask, session: Session = Depends(get_session)) -> dict[str, Any]:
    task = session.get(Task, task_id)
    if task is None:
        raise HTTPException(404, "task not found")
    project = _project(session, task.project_id)
    changes = req.model_dump(exclude_unset=True)
    if "assignee_id" in changes:
        assignee = changes["assignee_id"] or None
        _check_assignee(session, task.project_id, assignee)
        task.assignee_id = assignee
    if changes.get("depends_on") is not None:
        _check_deps(session, task.project_id, changes["depends_on"], self_id=task.id)
        task.depends_on_json = json.dumps(changes["depends_on"])
    for field in ("title", "description", "status", "order"):
        if changes.get(field) is not None:
            setattr(task, field, changes[field].strip() if field == "title" else changes[field])
    task.updated_at = utcnow()
    session.add(task)
    session.commit()
    view = task_view(session, task)
    await broadcaster.emit(project.run_id, "task_updated", {"task": view})
    return view


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: str, session: Session = Depends(get_session)) -> dict[str, bool]:
    task = session.get(Task, task_id)
    if task is None:
        raise HTTPException(404, "task not found")
    project = _project(session, task.project_id)
    for other in session.exec(select(Task).where(Task.project_id == task.project_id)).all():
        deps = json.loads(other.depends_on_json)
        if task_id in deps:
            other.depends_on_json = json.dumps([d for d in deps if d != task_id])
            session.add(other)
    session.delete(task)
    session.commit()
    await broadcaster.emit(project.run_id, "task_deleted", {"id": task_id})
    return {"deleted": True}
