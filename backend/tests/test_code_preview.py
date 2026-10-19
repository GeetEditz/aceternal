"""Code view (branches, tree, files, commits, diffs) and the Preview station (dev servers after approval)."""

import socket
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.build import gitflow
from app.build.team import ToolError
from tests.test_missions import Scripted, Turn, events, setup_team, team_client, use, wait_until  # noqa: F401

git_only = pytest.mark.skipif(not gitflow.available(), reason="git is not installed")


@git_only
def test_code_view_shows_branches_files_commits_and_diffs(team_client: TestClient) -> None:
    use(team_client, Scripted({}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    root = Path(project["path"])
    (root / "README.md").write_text("# Hello\n")
    gitflow.git(root, "add", "-A")
    gitflow.git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "readme")
    dev = agents["Dev"]
    branch, _ = gitflow.start_task(root, dev["workdir"], "Dev", dev["id"], "T1", [])
    (root / dev["workdir"] / "app.py").write_bytes(b"def greet():\n    return 'hi'\n")
    gitflow.finish_task(root, dev["workdir"], "Dev", "T1", "Write app")
    base = f"/api/projects/{project['id']}/code"

    b = team_client.get(f"{base}/branches").json()
    assert b["git"] and b["main"] == "main" and b["branches"][0]["name"] == "main"
    mine = next(x for x in b["branches"] if x["name"] == branch)
    assert mine["agent"]["name"] == "Dev" and mine["ahead"] == 1 and mine["behind"] == 0

    assert "app.py" in team_client.get(f"{base}/tree", params={"ref": branch}).json()["files"]
    assert "app.py" not in team_client.get(f"{base}/tree").json()["files"]
    f = team_client.get(f"{base}/file", params={"ref": branch, "path": "app.py"}).json()
    assert f["text"].startswith("def greet") and not f["binary"]

    commits = team_client.get(f"{base}/commits", params={"ref": branch}).json()
    assert [c["subject"] for c in commits] == ["T1: Write app"] and commits[0]["additions"] == 2
    d = team_client.get(f"{base}/diff", params={"ref": branch}).json()
    assert [(x["path"], x["status"], x["additions"]) for x in d["files"]] == [("app.py", "added", 2)]
    assert "+def greet():" in d["files"][0]["patch"]
    cd = team_client.get(f"{base}/diff", params={"commit": commits[0]["sha"]}).json()
    assert cd["files"][0]["path"] == "app.py" and "T1: Write app" in cd["title"]

    # Nothing reaches git that could be an option or leave the repository.
    for params in ({"ref": "--output=/tmp/x"}, {"ref": "main..dev"}):
        assert team_client.get(f"{base}/tree", params=params).status_code == 400
    for path in ("../secret", "a/../../b", "C:/x"):
        assert team_client.get(f"{base}/file", params={"path": path}).status_code == 400
    # A leading slash is read as relative to the repository: not found there, never the real /etc.
    assert team_client.get(f"{base}/file", params={"path": "/etc/passwd"}).status_code == 404
    assert team_client.get(f"{base}/diff", params={"commit": "HEAD; rm -rf"}).status_code == 400
    assert team_client.get(f"{base}/tree", params={"ref": "nope"}).status_code == 404


def test_code_view_without_git_lists_the_folder(team_client: TestClient) -> None:
    use(team_client, Scripted({}))
    project, _ = setup_team(team_client, ("Ace", "ace"))
    folder = Path(project["path"]).parent / "plain-folder"
    (folder / "src").mkdir(parents=True)
    (folder / "src" / "main.py").write_bytes(b"print(1)\n")
    (folder / "node_modules").mkdir()
    (folder / "node_modules" / "x.js").write_text("x")
    plain = team_client.post("/api/projects/open", json={"path": str(folder)}).json()
    base = f"/api/projects/{plain['id']}/code"
    assert team_client.get(f"{base}/branches").json()["git"] is False
    assert team_client.get(f"{base}/tree").json()["files"] == ["src/main.py"]
    assert team_client.get(f"{base}/file", params={"path": "src/main.py"}).json()["text"] == "print(1)\n"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PY = sys.executable.replace("\\", "/")


def test_preview_runs_after_approval_and_stops(team_client: TestClient) -> None:
    port = free_port()
    seen: dict[str, Any] = {}

    async def dev(turn: Turn) -> str:
        seen["result"] = await turn.call("start_preview", command=f'"{PY}" -m http.server {port} --bind 127.0.0.1', port=port)
        return "started"

    use(team_client, Scripted({"Dev": dev}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    (Path(project["path"]) / agents["Dev"]["workdir"] / "index.html").write_text("<h1>preview works</h1>") if agents["Dev"]["workdir"] else (Path(project["path"]) / "index.html").write_text("<h1>preview works</h1>")
    team_client.post(f"/api/agents/{agents['Dev']['id']}/messages", json={"text": "show me"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    assert pending[0]["tool"] == "Preview" and str(port) in pending[0]["action"]
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "approved"})
    ready = wait_until(lambda: events(team_client, project, "preview_ready"), timeout=30)
    url = ready[0]["payload"]["url"]
    assert url == f"http://localhost:{port}" and "Open preview" in seen["result"]
    assert b"preview works" in urllib.request.urlopen(f"http://127.0.0.1:{port}/index.html", timeout=5).read()
    listed = team_client.get(f"/api/projects/{project['id']}/previews").json()
    assert listed[0]["status"] == "ready" and listed[0]["agent"]["name"] == "Dev"
    assert team_client.post(f"/api/previews/{listed[0]['id']}/stop").json() == {"stopped": True}
    wait_until(lambda: events(team_client, project, "preview_stopped"))
    time.sleep(0.5)
    with socket.socket() as s:
        assert s.connect_ex(("127.0.0.1", port)) != 0  # the server is gone
    assert team_client.get(f"/api/projects/{project['id']}/previews").json() == []


def test_preview_denied_or_dying_server(team_client: TestClient) -> None:
    results: list[str] = []

    async def dev(turn: Turn) -> str:
        try:
            results.append(await turn.call("start_preview", command=f'"{PY}" -c "import sys; print(\'boom\'); sys.exit(1)"', port=free_port()))
        except ToolError as exc:
            results.append(f"ERR {exc}")
        return "ok"

    use(team_client, Scripted({"Dev": dev}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    url = f"/api/agents/{agents['Dev']['id']}/messages"
    team_client.post(url, json={"text": "first"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "denied"})
    wait_until(lambda: results)
    assert results[0].startswith("ERR The manager denied this")
    assert not events(team_client, project, "preview_ready")
    # Approved, but the server dies at once: reported, never "ready".
    team_client.post(url, json={"text": "again"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "approved"})
    stopped = wait_until(lambda: events(team_client, project, "preview_stopped"), timeout=20)
    assert "exited" in stopped[0]["payload"]["reason"] and "boom" in stopped[0]["payload"]["reason"]
    assert not events(team_client, project, "preview_ready")
