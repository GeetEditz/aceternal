"""Task board API (Section 14.4): To do -> Doing -> Done.

The manager's side of the board; agents change it through the team tools.
Both go through `board`, so every change is an event (task_created /
task_updated / task_deleted) and lands in the task's history.
"""

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from app.build import board
from app.build.briefing import active_mission
from app.db import get_session
from app.models import Project, Task

router = APIRouter(prefix="/api")

Status = Literal["todo", "doing", "done"]


def _project(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


def _task(session: Session, task_id: str) -> Task:
    task = session.get(Task, task_id)
    if task is None:
        raise HTTPException(404, "task not found")
    return task


@router.get("/projects/{project_id}/tasks")
def list_tasks(project_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    _project(session, project_id)
    return [board.rest_view(session, t) for t in board.project_tasks(session, project_id)]


class CreateTask(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    status: Status = "todo"
    assignee_id: str | None = None
    depends_on: list[str] = []


@router.post("/projects/{project_id}/tasks", status_code=201)
async def create_task(project_id: str, req: CreateTask, session: Session = Depends(get_session)) -> dict[str, Any]:
    project = _project(session, project_id)
    mission = active_mission(session, project_id)
    try:
        task = await board.create(session, project, title=req.title, description=req.description, status=req.status,
                                  assignee_id=req.assignee_id, depends_on=req.depends_on, actor="manager",
                                  mission_id=mission.id if mission else None)
    except board.BoardError as exc:
        raise HTTPException(400, str(exc)) from exc
    return board.rest_view(session, task)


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
    task = _task(session, task_id)
    try:
        task = await board.update(session, task, actor="manager", **req.model_dump(exclude_unset=True))
    except board.BoardError as exc:
        raise HTTPException(400, str(exc)) from exc
    return board.rest_view(session, task)


@router.get("/tasks/{task_id}/history")
def task_history(task_id: str, session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return board.history(session, _task(session, task_id))


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: str, session: Session = Depends(get_session)) -> dict[str, bool]:
    await board.delete(session, _task(session, task_id))
    return {"deleted": True}
