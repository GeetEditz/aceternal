"""Preview servers stay on this computer: commands are bound to 127.0.0.1, or the manager is warned."""

import json
import socket
import sys
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.build.localhost import lan_ip, localize, reachable_from_network
from tests.test_missions import Scripted, Turn, events, setup_team, team_client, use, wait_until  # noqa: F401


@pytest.mark.parametrize("command,expected", [
    ("python -m http.server 8090", "python -m http.server 8090 --bind 127.0.0.1"),
    ("python -m http.server 8090 --bind 0.0.0.0", "python -m http.server 8090 --bind 127.0.0.1"),
    ("python3 -m http.server --bind 127.0.0.1 9000", "python3 -m http.server --bind 127.0.0.1 9000"),
    ("uvicorn app:app --port 8001", "uvicorn app:app --port 8001 --host 127.0.0.1"),
    ("uvicorn app:app --host 0.0.0.0 --port 8001", "uvicorn app:app --host 127.0.0.1 --port 8001"),
    ("npx vite --port 5180", "npx vite --port 5180 --host 127.0.0.1"),
    ("vite --host", "vite --host 127.0.0.1"),  # a bare --host means every interface
    ("npm run dev -- --host --port 5180", "npm run dev -- --host 127.0.0.1 --port 5180"),
    ("flask run --port 5001", "flask run --port 5001 --host 127.0.0.1"),
    ("next dev -p 3001", "next dev -p 3001 --hostname 127.0.0.1"),
    ("npx http-server -p 8081", "npx http-server -p 8081 -a 127.0.0.1"),
    ("rails server -p 3002", "rails server -p 3002 -b 127.0.0.1"),
    ("cd web && python -m http.server 8090", "cd web && python -m http.server 8090 --bind 127.0.0.1"),
    ("php -S 0.0.0.0:8000", "php -S 127.0.0.1:8000"),
    ("python manage.py runserver 0.0.0.0:8000", "python manage.py runserver 127.0.0.1:8000"),
])
def test_known_servers_are_bound_to_localhost(command: str, expected: str, tmp_path: Path) -> None:
    if command.startswith("npm"):
        (tmp_path / "package.json").write_text(json.dumps({"scripts": {"dev": "vite"}}))
    local = localize(command, tmp_path)
    assert local.command == expected and local.warning is None


def test_npm_scripts_are_looked_up(tmp_path: Path) -> None:
    (tmp_path / "package.json").write_text(json.dumps({"scripts": {"dev": "vite", "serve": "node server.js"}}))
    vite = localize("npm run dev", tmp_path)
    assert vite.command == "npm run dev -- --host 127.0.0.1" and vite.warning is None
    assert localize("pnpm dev", tmp_path).command == "pnpm dev --host 127.0.0.1"
    unknown = localize("npm run serve", tmp_path)
    assert unknown.command == "npm run serve" and "node server.js" in (unknown.warning or "")
    assert "may listen on all network interfaces" in (unknown.warning or "")


def test_unknown_commands_warn(tmp_path: Path) -> None:
    w = localize("node server.js", tmp_path)
    assert w.command == "node server.js" and "may listen on all network interfaces" in (w.warning or "")
    assert localize("php -S 192.168.1.5:8000", tmp_path).warning


PY = sys.executable.replace("\\", "/")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_preview_is_local_and_warnings_reach_the_dialog(team_client: TestClient) -> None:
    port = free_port()
    asks = iter([f'"{PY}" -m http.server {port}', "node server.js"])
    results: list[str] = []

    async def dev(turn: Turn) -> str:
        try:
            results.append(await turn.call("start_preview", command=next(asks), port=port))
        except Exception as exc:  # noqa: BLE001
            results.append(f"ERR {exc}")
        return "ok"

    use(team_client, Scripted({"Dev": dev}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    team_client.post(f"/api/agents/{agents['Dev']['id']}/messages", json={"text": "preview please"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    # The manager approves exactly the local-only command.
    assert pending[0]["action"].endswith(f"-m http.server {port} --bind 127.0.0.1") and pending[0]["warning"] is None
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "approved"})
    wait_until(lambda: events(team_client, project, "preview_ready"), timeout=30)
    info = team_client.get(f"/api/projects/{project['id']}/previews").json()[0]
    assert info["exposed"] is False
    if lan_ip():  # with a network address, prove nobody else can reach it
        assert reachable_from_network(port) is False
    team_client.post(f"/api/previews/{info['id']}/stop")

    # Something Aceternal can't make local: the dialog says so before anyone approves.
    team_client.post(f"/api/agents/{agents['Dev']['id']}/messages", json={"text": "again"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    assert "may listen on all network interfaces" in pending[0]["warning"]
    req = [e for e in events(team_client, project, "approval_request")][-1]["payload"]
    assert "WARNING:" in req["reason"]
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "denied"})
    wait_until(lambda: len(results) == 2)
