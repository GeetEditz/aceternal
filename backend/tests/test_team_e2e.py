"""End to end: a real server, the team MCP endpoint over HTTP, a fake `claude` per agent.

Four agents (Ace, Developer, Tester, Reviewer) run a whole mission: Ace plans
through MCP, the Developer's `npm install` waits for the manager's approval,
the Tester is woken when T1 unblocks T2, the Reviewer approves, Ace reports.
"""

import socket
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn

from app import config, db
from app.build.supervisor import AgentSupervisor
from app.events import broadcaster

FAKE_TEAM_CLI = [sys.executable, str(Path(__file__).with_name("fake_team_cli.py"))]


@pytest.fixture
def server(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    db.set_engine(db.make_engine(f"sqlite:///{(tmp_path / 'e2e.db').as_posix()}"))
    broadcaster._next_seq.clear()
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    settings = config.get_settings()
    monkeypatch.setattr(settings, "projects_dir", tmp_path / "projects")
    monkeypatch.setattr(settings, "api_url", url)
    from app.main import app

    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    for _ in range(200):
        if srv.started:
            break
        time.sleep(0.02)
    app.state.supervisor = AgentSupervisor(claude_cmd=FAKE_TEAM_CLI, wake_delay_s=0)
    yield url
    srv.should_exit = True
    thread.join(10)


def poll(fn: Any, timeout: float = 40) -> Any:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError("timed out")


def test_four_agent_mission_over_mcp(server: str) -> None:
    api = httpx.Client(base_url=server, timeout=30)
    project = api.post("/api/projects", json={"name": "e2e"}).json()
    for name, role in (("Ace", "ace"), ("Dev", "developer"), ("Tess", "tester"), ("Rex", "reviewer")):
        assert api.post(f"/api/projects/{project['id']}/agents", json={"name": name, "role": role}).status_code == 201
    mission = api.post(f"/api/projects/{project['id']}/missions",
                       json={"goal": "A greeting web app", "process": "free"}).json()

    # The Developer's npm install waits for the manager.
    pending = poll(lambda: api.get(f"/api/projects/{project['id']}/approvals").json())
    assert pending[0]["action"] == "npm install express" and pending[0]["agent"]["name"] == "Dev"
    assert api.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "approved"}).json() == {"ok": True}

    done = poll(lambda: (m := api.get(f"/api/missions/{mission['id']}").json())["status"] == "completed" and m)
    assert done["outcome"] == "success"
    assert done["summary"] == "Mission done: app.js built and tested, review approved."

    tasks = sorted(api.get(f"/api/projects/{project['id']}/tasks").json(), key=lambda t: t["number"])
    assert [(t["title"], t["status"], t["assignee"]["name"]) for t in tasks] == [
        ("Write app.js", "done", "Dev"), ("Test app.js", "done", "Tess")]
    history = api.get(f"/api/tasks/{tasks[0]['id']}/history").json()
    assert any(h["detail"] == "npm install: allow" for h in history)

    events = api.get(f"/api/runs/{project['run_id']}/events").json()
    talk = [(e["payload"]["from"]["name"], e["payload"]["to"] if isinstance(e["payload"]["to"], str)
             else e["payload"]["to"]["name"]) for e in events if e["type"] == "agent_message"]
    assert ("Ace", "team") in talk and ("Dev", "Tess") in talk and ("Ace", "manager") in talk
    tool_uses = [e["payload"]["tool"] for e in events
                 if e["type"] == "session_entry" and e["payload"]["kind"] == "tool_use"]
    assert "mcp__team__create_task" in tool_uses and "mcp__team__submit_review" in tool_uses
    assert [e["payload"]["decision"] for e in events if e["type"] == "approval_resolved"] == ["approved"]
