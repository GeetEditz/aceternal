"""Build Mode H1: projects, one agent, chat, live session entries, --resume across restarts.

A fake `claude` script stands in for the real CLI, so no usage is spent.
"""

import os
import sys
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import config
from app.build.supervisor import AgentSupervisor
from app.claude_runner import TurnSpec, build_command, build_env, translate

FAKE_CLAUDE = [sys.executable, str(Path(__file__).with_name("fake_claude.py"))]


@pytest.fixture
def build_client(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    settings = config.get_settings()
    monkeypatch.setattr(settings, "projects_dir", tmp_path / "projects")
    monkeypatch.setattr(settings, "agent_turn_timeout_s", 10)
    client.app.state.supervisor = AgentSupervisor(claude_cmd=FAKE_CLAUDE)  # type: ignore[attr-defined]
    return client


def entries(client: TestClient, project: dict[str, Any]) -> list[dict[str, Any]]:
    events = client.get(f"/api/runs/{project['run_id']}/events").json()
    return [e["payload"] for e in events if e["type"] == "session_entry"]


def wait_for(client: TestClient, project: dict[str, Any], kind: str, count: int = 1) -> list[dict[str, Any]]:
    for _ in range(400):
        found = entries(client, project)
        if sum(e["kind"] == kind for e in found) >= count:
            return found
        time.sleep(0.025)
    raise AssertionError(f"no {kind} entry; got {[e['kind'] for e in entries(client, project)]}")


def hire(client: TestClient, project: dict[str, Any]) -> dict[str, Any]:
    res = client.post(f"/api/projects/{project['id']}/agents", json={"name": "Ace", "role": "ace"})
    assert res.status_code == 201
    return res.json()


# --- projects ------------------------------------------------------------------


def test_create_project_makes_git_repo_and_private_folder(build_client: TestClient, tmp_path: Path) -> None:
    project = build_client.post("/api/projects", json={"name": "My Shop"}).json()
    path = Path(project["path"])
    assert path == (tmp_path / "projects" / "My-Shop").resolve()
    assert (path / ".git").is_dir()
    assert (path / ".aceternal" / ".gitignore").read_text() == "*\n"
    assert build_client.post("/api/projects", json={"name": "My Shop"}).status_code == 400  # not empty now


def test_open_existing_folder_is_idempotent(build_client: TestClient, tmp_path: Path) -> None:
    folder = tmp_path / "existing"
    folder.mkdir()
    first = build_client.post("/api/projects/open", json={"path": str(folder)}).json()
    second = build_client.post("/api/projects/open", json={"path": str(folder)}).json()
    assert first["id"] == second["id"] and first["name"] == "existing"
    assert build_client.post("/api/projects/open", json={"path": str(tmp_path / "nope")}).status_code == 400
    assert build_client.post("/api/projects/open", json={"path": "relative/dir"}).status_code == 400
    listed = build_client.get("/api/projects").json()
    assert [p["id"] for p in listed] == [first["id"]]


def test_create_refuses_non_empty_folder(build_client: TestClient, tmp_path: Path) -> None:
    (tmp_path / "projects" / "busy").mkdir(parents=True)
    (tmp_path / "projects" / "busy" / "file.txt").write_text("x")
    assert build_client.post("/api/projects", json={"name": "busy"}).status_code == 400


def test_dir_browser(build_client: TestClient, tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    (tmp_path / ".hidden").mkdir()
    listing = build_client.get("/api/fs/dirs", params={"path": str(tmp_path)}).json()
    assert "a" in listing["dirs"] and ".hidden" not in listing["dirs"]


# --- agent turns ---------------------------------------------------------------


def test_chat_turn_streams_session_entries(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "chat"}).json()
    agent = hire(build_client, project)
    assert agent["session_started"] is False

    assert build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "hello"}).status_code == 202
    found = wait_for(build_client, project, "turn_completed")
    kinds = [e["kind"] for e in found]
    assert kinds == ["user", "turn_started", "system", "thinking", "tool_use", "tool_result", "text",
                     "turn_completed"]
    tool_use = found[4]
    assert (tool_use["tool"], tool_use["text"]) == ("Write", "notes.txt")
    # Bash is available (safe commands auto-allowed, the rest go to the manager).
    assert found[-1]["text"] == "resumed=False bash=True restricted=True"
    assert found[-1]["data"]["cost_usd"] == 0.01

    agent = build_client.get(f"/api/projects/{project['id']}/agents").json()[0]
    assert agent["session_started"] is True and agent["turns"] == 1 and agent["status"] == "idle"


def test_second_turn_resumes_even_after_restart(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "resume"}).json()
    agent = hire(build_client, project)
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "one"})
    wait_for(build_client, project, "turn_completed")

    # Simulate a backend restart: a brand-new supervisor knows only the database.
    build_client.app.state.supervisor = AgentSupervisor(claude_cmd=FAKE_CLAUDE)  # type: ignore[attr-defined]
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "two"})
    found = wait_for(build_client, project, "turn_completed", count=2)
    assert [e["text"] for e in found if e["kind"] == "turn_completed"][1].startswith("resumed=True")


def test_crash_is_reported_and_does_not_break_the_agent(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "crash"}).json()
    agent = hire(build_client, project)
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "CRASH please"})
    found = wait_for(build_client, project, "error")
    assert "boom" in found[-1]["text"]
    # Session was created before the crash, so the next turn resumes it.
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "fine now"})
    found = wait_for(build_client, project, "turn_completed")
    assert found[-1]["text"].startswith("resumed=True")


def test_stop_kills_a_hanging_turn(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "stop"}).json()
    agent = hire(build_client, project)
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "SLEEP"})
    wait_for(build_client, project, "system")
    started = time.monotonic()
    assert build_client.post(f"/api/agents/{agent['id']}/stop").json() == {"stopped": True}
    found = wait_for(build_client, project, "error")
    assert found[-1]["text"] == "stopped by the manager"
    assert time.monotonic() - started < 5


def test_timeout_kills_a_hanging_turn(build_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config.get_settings(), "agent_turn_timeout_s", 1)
    project = build_client.post("/api/projects", json={"name": "slow"}).json()
    agent = hire(build_client, project)
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "SLEEP"})
    found = wait_for(build_client, project, "error")
    assert found[-1]["text"] == "timed out after 1s"


# --- runner units --------------------------------------------------------------


def spec(**kw: Any) -> TurnSpec:
    return TurnSpec(**{"prompt": "p", "cwd": Path("."), "session_id": "sid", "resume": False,
                       "model": "sonnet", **kw})


def test_command_first_turn_vs_resume_and_safety_flags() -> None:
    first = build_command(spec(), ["claude"])
    assert first[first.index("--session-id") + 1] == "sid" and "--resume" not in first
    later = build_command(spec(resume=True), ["claude"])
    assert later[later.index("--resume") + 1] == "sid" and "--session-id" not in later
    for flag in ("--restricted", "--strict-mcp-config", "--verbose"):
        assert flag in first
    assert "Bash" in first[first.index("--tools") + 1].split(",")
    assert "--bare" not in first
    # Without an approval tool anything not allowed is denied automatically ...
    assert first[first.index("--permission-prompts") + 1] == "none"
    # ... with one, the manager decides (Section 14.5).
    asked = build_command(spec(permission_prompt_tool="mcp__team__approval", allowed_tools=["mcp__team", "Bash(ls)"],
                               mcp_config="{}"), ["claude"])
    assert asked[asked.index("--permission-prompts") + 1] == "host"
    assert asked[asked.index("--permission-prompt-tool") + 1] == "mcp__team__approval"
    assert asked[asked.index("--allowedTools") + 1: asked.index("--allowedTools") + 3] == ["mcp__team", "Bash(ls)"]
    assert asked[asked.index("--mcp-config") + 1] == "{}"


def test_ollama_env_only_on_subprocess() -> None:
    env = build_env(spec(engine="ollama"))
    assert env["ANTHROPIC_BASE_URL"] == "http://localhost:11434" and env["ANTHROPIC_AUTH_TOKEN"] == "ollama"
    assert build_env(spec()).get("ANTHROPIC_AUTH_TOKEN") != "ollama"
    assert os.environ.get("ANTHROPIC_AUTH_TOKEN") != "ollama"  # our own process is untouched


def test_translate_ignores_noise_and_truncates() -> None:
    assert translate({"type": "rate_limit_event"}, Path(".")) == []
    long = {"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "t", "content": [{"type": "text", "text": "x" * 5000}]}]}}
    (entry,) = translate(long, Path("."))
    assert len(entry["text"]) < 2100 and "more chars" in entry["text"]


def test_session_entries_carry_the_agent_ref(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "refs"}).json()
    agent = hire(build_client, project)
    events = build_client.get(f"/api/runs/{project['run_id']}/events").json()
    assert events[0]["type"] == "agent_hired"
    assert events[0]["payload"]["agent"] == {"id": agent["id"], "role": "ace", "name": "Ace"}
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "hi"})
    found = wait_for(build_client, project, "turn_completed")
    assert {e["agent"]["id"] for e in found} == {agent["id"]}


def test_fire_agent_emits_removed_and_hides_it(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "fire"}).json()
    ace = hire(build_client, project)
    dev = build_client.post(f"/api/projects/{project['id']}/agents", json={"name": "Dev 2", "role": "developer"}).json()
    assert build_client.delete(f"/api/agents/{dev['id']}").json() == {"removed": True}
    assert [a["id"] for a in build_client.get(f"/api/projects/{project['id']}/agents").json()] == [ace["id"]]
    events = build_client.get(f"/api/runs/{project['run_id']}/events").json()
    assert events[-1]["type"] == "agent_removed" and events[-1]["payload"]["agent"]["name"] == "Dev 2"
    assert build_client.delete(f"/api/agents/{dev['id']}").status_code == 404
    assert build_client.post(f"/api/agents/{dev['id']}/messages", json={"text": "x"}).status_code == 404


def test_repeated_server_errors_stop_the_turn_early(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "retry"}).json()
    agent = hire(build_client, project)
    started = time.monotonic()
    build_client.post(f"/api/agents/{agent['id']}/messages", json={"text": "RETRY500"})
    found = wait_for(build_client, project, "error")
    assert "keeps failing (HTTP 500, 3 retries)" in found[-1]["text"]
    assert time.monotonic() - started < 8  # not the 10 s turn timeout
    assert any(e["kind"] == "system" and "HTTP 500" in e["text"] for e in found)
