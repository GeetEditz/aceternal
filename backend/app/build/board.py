"""Task board operations shared by the REST API and the agents' team tools.

Every change is committed, written to the task's history (TaskLog), emitted as
an event (task_created / task_updated / task_deleted) and passed to the
registered listeners, so the orchestrator can wake agents whose task just got
unblocked.
"""

import json
import re
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from sqlmodel import Session, col, func, select

from app.events import broadcaster
from app.models import Agent, Project, Task, TaskLog, utcnow

STATUSES = ("todo", "doing", "done")


class BoardError(ValueError):
    """A change the board refuses; the message is shown to whoever asked (person or agent)."""


@dataclass(frozen=True)
class TaskChange:
    project_id: str
    task_id: str
    created: bool = False
    old_status: str | None = None
    new_status: str | None = None
    assignee_changed: bool = False


Listener = Callable[[TaskChange], Awaitable[None]]
# One listener: the app's orchestrator (a newer one, e.g. in tests, replaces the old).
_listener: Listener | None = None


def set_listener(listener: Listener | None) -> None:
    global _listener
    _listener = listener


async def _notify(change: TaskChange) -> None:
    if _listener is not None:
        await _listener(change)


# --- reading -------------------------------------------------------------------


def ref(task: Task) -> str:
    return f"T{task.number}"


def project_tasks(session: Session, project_id: str) -> list[Task]:
    return list(session.exec(select(Task).where(Task.project_id == project_id).order_by(col(Task.order))).all())


def find_task(session: Session, project_id: str, key: str) -> Task:
    """Accepts "T3", "t3", "3" or the task's id."""
    key = key.strip()
    m = re.fullmatch(r"[Tt]?(\d+)", key)
    task = None
    if m:
        task = session.exec(select(Task).where(Task.project_id == project_id, Task.number == int(m.group(1)))).first()
    if task is None:
        task = session.get(Task, key)
    if task is None or task.project_id != project_id:
        raise BoardError(f"no task {key!r} on this board")
    return task


def deps_of(task: Task) -> list[str]:
    return list(json.loads(task.depends_on_json))


def waiting_on(session: Session, task: Task) -> list[Task]:
    """Dependencies that are not Done yet (the task is blocked while this is non-empty)."""
    out = []
    for dep_id in deps_of(task):
        dep = session.get(Task, dep_id)
        if dep is not None and dep.status != "done":
            out.append(dep)
    return out


def task_view(session: Session, task: Task) -> dict[str, Any]:
    """The TaskView carried by task events."""
    agent = session.get(Agent, task.assignee_id) if task.assignee_id else None
    return {
        "id": task.id,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "assignee": agent.ref() if agent else None,
        "depends_on": deps_of(task),
        "order": task.order,
    }


def rest_view(session: Session, task: Task) -> dict[str, Any]:
    """TaskView plus what the board UI shows: the T-number and whether it is blocked."""
    return {
        **task_view(session, task),
        "number": task.number,
        "blocked_by": [d.id for d in waiting_on(session, task)],
        "mission_id": task.mission_id,
        "created_by": task.created_by,
    }


def describe(session: Session, task: Task) -> str:
    """One line per task for agents (list_tasks)."""
    agent = session.get(Agent, task.assignee_id) if task.assignee_id else None
    deps = [session.get(Task, d) for d in deps_of(task)]
    dep_refs = ", ".join(ref(d) for d in deps if d is not None)
    waiting = [ref(d) for d in waiting_on(session, task)]
    parts = [f"{ref(task)} [{task.status}] {task.title}", f"assignee: {agent.name if agent else 'nobody'}"]
    if dep_refs:
        parts.append(f"depends on: {dep_refs}")
    if waiting and task.status != "done":
        parts.append(f"BLOCKED until {', '.join(waiting)} done")
    line = " | ".join(parts)
    if task.description:
        line += f"\n    {task.description.strip()[:400]}"
    return line


def history(session: Session, task: Task) -> list[dict[str, Any]]:
    rows = session.exec(select(TaskLog).where(TaskLog.task_id == task.id).order_by(col(TaskLog.id))).all()
    out = []
    for r in rows:
        agent = session.get(Agent, r.actor) if r.actor not in ("manager", "system") else None
        out.append({
            "at": r.created_at.isoformat(),
            "actor": agent.ref() if agent else r.actor,
            "action": r.action,
            "detail": r.detail,
        })
    return out


# --- validation ------------------------------------------------------------------


def check_assignee(session: Session, project_id: str, assignee_id: str | None) -> None:
    if assignee_id is None:
        return
    agent = session.get(Agent, assignee_id)
    if agent is None or agent.project_id != project_id or agent.removed_at is not None:
        raise BoardError("assignee is not on this project's team")


def check_deps(session: Session, project_id: str, deps: list[str], self_id: str | None = None) -> None:
    for dep in deps:
        other = session.get(Task, dep)
        if dep == self_id or other is None or other.project_id != project_id:
            raise BoardError(f"invalid dependency {dep}")
    if self_id is not None:
        # No cycles: nothing this task depends on (transitively) may depend on it.
        seen: set[str] = set()
        stack = list(deps)
        while stack:
            current = stack.pop()
            if current == self_id:
                raise BoardError("that dependency would make a cycle")
            if current in seen:
                continue
            seen.add(current)
            t = session.get(Task, current)
            if t is not None:
                stack.extend(deps_of(t))


def log(session: Session, task_id: str, actor: str, action: str, detail: str = "") -> None:
    session.add(TaskLog(task_id=task_id, actor=actor, action=action, detail=detail[:2000]))


def _actor_name(session: Session, actor: str) -> str:
    if actor in ("manager", "system"):
        return "the manager" if actor == "manager" else "Aceternal"
    agent = session.get(Agent, actor)
    return agent.name if agent else actor


# --- changes ---------------------------------------------------------------------


async def create(
    session: Session,
    project: Project,
    *,
    title: str,
    description: str = "",
    status: str = "todo",
    assignee_id: str | None = None,
    depends_on: list[str] | None = None,
    actor: str = "manager",
    mission_id: str | None = None,
) -> Task:
    depends_on = depends_on or []
    if status not in STATUSES:
        raise BoardError(f"status must be one of {', '.join(STATUSES)}")
    if not title.strip():
        raise BoardError("a task needs a title")
    check_assignee(session, project.id, assignee_id)
    check_deps(session, project.id, depends_on)
    last = session.exec(
        select(Task).where(Task.project_id == project.id, Task.status == status).order_by(col(Task.order).desc())
    ).first()
    top = session.exec(select(func.max(Task.number)).where(Task.project_id == project.id)).one() or 0
    task = Task(
        id=uuid.uuid4().hex[:10], project_id=project.id, title=title.strip()[:200], description=description,
        status=status, assignee_id=assignee_id, depends_on_json=json.dumps(depends_on),
        order=(last.order + 1) if last else 0, created_by=actor, number=top + 1, mission_id=mission_id,
    )
    session.add(task)
    log(session, task.id, actor, "created", f"created by {_actor_name(session, actor)}")
    if assignee_id:
        log(session, task.id, actor, "assigned", f"assigned to {_actor_name(session, assignee_id)}")
    session.commit()
    session.refresh(task)
    await broadcaster.emit(project.run_id, "task_created", {"task": task_view(session, task)})
    await _notify(TaskChange(project.id, task.id, created=True, new_status=task.status, assignee_changed=bool(assignee_id)))
    return task


async def update(session: Session, task: Task, *, actor: str = "manager", note: str | None = None,
                 **changes: Any) -> Task:
    """`changes` may hold title, description, status, assignee_id ("" = nobody), depends_on, order."""
    project = session.get(Project, task.project_id)
    assert project is not None
    old_status = task.status
    assignee_changed = False
    if "status" in changes and changes["status"] is not None and changes["status"] not in STATUSES:
        raise BoardError(f"status must be one of {', '.join(STATUSES)}")
    if "assignee_id" in changes:
        assignee = changes["assignee_id"] or None
        check_assignee(session, task.project_id, assignee)
        if assignee != task.assignee_id:
            task.assignee_id = assignee
            assignee_changed = True
            log(session, task.id, actor, "assigned",
                f"assigned to {_actor_name(session, assignee)}" if assignee else "unassigned")
    if changes.get("depends_on") is not None:
        check_deps(session, task.project_id, changes["depends_on"], self_id=task.id)
        task.depends_on_json = json.dumps(changes["depends_on"])
    edited = [f for f in ("title", "description") if changes.get(f) is not None and changes[f] != getattr(task, f)]
    for field in ("title", "description", "status", "order"):
        if changes.get(field) is not None:
            setattr(task, field, changes[field].strip() if field == "title" else changes[field])
    if edited:
        log(session, task.id, actor, "edited", f"{' and '.join(edited)} changed")
    if task.status != old_status:
        log(session, task.id, actor, "status", f"{old_status} → {task.status}")
    if note:
        log(session, task.id, actor, "note", note)
    task.updated_at = utcnow()
    session.add(task)
    session.commit()
    session.refresh(task)
    await broadcaster.emit(project.run_id, "task_updated", {"task": task_view(session, task)})
    await _notify(TaskChange(task.project_id, task.id, old_status=old_status, new_status=task.status,
                             assignee_changed=assignee_changed))
    return task


async def delete(session: Session, task: Task) -> None:
    project = session.get(Project, task.project_id)
    assert project is not None
    for other in project_tasks(session, task.project_id):
        deps = deps_of(other)
        if task.id in deps:
            other.depends_on_json = json.dumps([d for d in deps if d != task.id])
            session.add(other)
    for row in session.exec(select(TaskLog).where(TaskLog.task_id == task.id)).all():
        session.delete(row)
    session.delete(task)
    session.commit()
    await broadcaster.emit(project.run_id, "task_deleted", {"id": task.id})
    # Removing a dependency can unblock others.
    await _notify(TaskChange(project.id, task.id, old_status=task.status, new_status="done"))
