"""Task board: CRUD, validation, ordering, and the events that keep the office in sync."""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import config


@pytest.fixture
def project(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    monkeypatch.setattr(config.get_settings(), "projects_dir", tmp_path / "p")
    return client.post("/api/projects", json={"name": "board"}).json()


def task_events(client: TestClient, project: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in client.get(f"/api/runs/{project['run_id']}/events").json() if e["type"].startswith("task_")]


def test_create_list_update_delete(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    a = client.post(f"/api/projects/{pid}/tasks", json={"title": "Login page"}).json()
    b = client.post(f"/api/projects/{pid}/tasks", json={"title": "API", "status": "todo"}).json()
    assert (a["status"], a["order"], b["order"]) == ("todo", 0, 1)
    assert [t["title"] for t in client.get(f"/api/projects/{pid}/tasks").json()] == ["Login page", "API"]

    moved = client.patch(f"/api/tasks/{a['id']}", json={"status": "doing", "order": 0.5}).json()
    assert moved["status"] == "doing" and moved["order"] == 0.5
    renamed = client.patch(f"/api/tasks/{a['id']}", json={"title": "  Login form  ", "description": "email + password"}).json()
    assert renamed["title"] == "Login form" and renamed["status"] == "doing"

    assert client.delete(f"/api/tasks/{b['id']}").json() == {"deleted": True}
    assert [t["id"] for t in client.get(f"/api/projects/{pid}/tasks").json()] == [a["id"]]
    kinds = [e["type"] for e in task_events(client, project)]
    assert kinds == ["task_created", "task_created", "task_updated", "task_updated", "task_deleted"]
    assert task_events(client, project)[2]["payload"]["task"]["status"] == "doing"


def test_assignee_must_be_on_the_team(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    ace = client.post(f"/api/projects/{pid}/agents", json={"name": "Ace", "role": "ace"}).json()
    task = client.post(f"/api/projects/{pid}/tasks", json={"title": "x", "assignee_id": ace["id"]}).json()
    assert task["assignee"] == {"id": ace["id"], "role": "ace", "name": "Ace"}
    assert client.patch(f"/api/tasks/{task['id']}", json={"assignee_id": "nobody"}).status_code == 400
    assert client.patch(f"/api/tasks/{task['id']}", json={"assignee_id": ""}).json()["assignee"] is None
    client.delete(f"/api/agents/{ace['id']}")
    assert client.patch(f"/api/tasks/{task['id']}", json={"assignee_id": ace["id"]}).status_code == 400


def test_dependencies_are_validated_and_cleaned_up(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    a = client.post(f"/api/projects/{pid}/tasks", json={"title": "a"}).json()
    b = client.post(f"/api/projects/{pid}/tasks", json={"title": "b", "depends_on": [a["id"]]}).json()
    assert b["depends_on"] == [a["id"]]
    assert client.patch(f"/api/tasks/{a['id']}", json={"depends_on": [a["id"]]}).status_code == 400
    assert client.post(f"/api/projects/{pid}/tasks", json={"title": "c", "depends_on": ["zzz"]}).status_code == 400
    client.delete(f"/api/tasks/{a['id']}")
    assert client.get(f"/api/projects/{pid}/tasks").json()[0]["depends_on"] == []


def test_validation(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    assert client.post(f"/api/projects/{pid}/tasks", json={"title": ""}).status_code == 422
    assert client.post(f"/api/projects/{pid}/tasks", json={"title": "x", "status": "maybe"}).status_code == 422
    assert client.post("/api/projects/nope/tasks", json={"title": "x"}).status_code == 404
    assert client.patch("/api/tasks/nope", json={"title": "x"}).status_code == 404


def test_only_three_columns(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    for bad in ("backlog", "review", "in_progress"):
        assert client.post(f"/api/projects/{pid}/tasks", json={"title": "x", "status": bad}).status_code == 422


def test_old_five_column_tasks_and_events_are_migrated(client: TestClient, project: dict[str, Any]) -> None:
    from sqlmodel import Session

    from app.db import get_engine
    from app.events import build_event
    from app.migrations import migrate_task_statuses
    from app.models import Task

    with Session(get_engine()) as session:
        for i, old in enumerate(["backlog", "in_progress", "review", "done"]):
            session.add(Task(id=f"old{i}", project_id=project["id"], title=old, status=old))
        session.commit()
    assert migrate_task_statuses(get_engine()) == 3
    assert [t["status"] for t in client.get(f"/api/projects/{project['id']}/tasks").json()] == ["todo", "doing", "doing", "done"]
    old_event = build_event("r", 1, "task_updated", {"task": {"id": "x", "title": "t", "description": "", "status": "review",
                                                             "assignee": None, "depends_on": [], "order": 0}})
    assert old_event.payload.task.status == "doing"


def test_delete_project_keeps_files(client: TestClient, project: dict[str, Any]) -> None:
    pid = project["id"]
    folder = Path(project["path"])
    (folder / "main.py").write_text("print('hi')")
    client.post(f"/api/projects/{pid}/agents", json={"name": "Ace", "role": "ace"})
    client.post(f"/api/projects/{pid}/tasks", json={"title": "x"})
    res = client.delete(f"/api/projects/{pid}").json()
    assert res == {"deleted": True, "files_kept": str(folder)}
    assert client.get(f"/api/projects/{pid}").status_code == 404
    assert pid not in [p["id"] for p in client.get("/api/projects").json()]
    assert client.get(f"/api/runs/{project['run_id']}/events").status_code == 404
    assert (folder / "main.py").read_text() == "print('hi')"  # user files untouched
    assert (folder / ".git").is_dir()
    assert not (folder / ".aceternal").exists()
    assert client.delete(f"/api/projects/{pid}").status_code == 404
