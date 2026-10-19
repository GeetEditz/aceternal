"""Circuit breaker: a looping agent is steered, then paused, then stopped; Ace and the manager are told."""

import asyncio
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.build.breaker import TurnWatch
from app.claude_runner import TurnResult, TurnSpec
from app.db import get_engine
from app.models import Agent
from tests.test_missions import Scripted, events, setup_team, start, team_client, use, wait_until  # noqa: F401


class Looper(Scripted):
    """Each turn of the agent named `who` runs the same failing command again and again (unless `calm`)."""

    def __init__(self, who: str, scripts: dict[str, Any] | None = None) -> None:
        super().__init__(scripts or {})
        self.who = who
        self.calm = False
        self.fail = False

    async def __call__(self, spec: TurnSpec, on_entry: Any, *, claude_cmd: Any, cancel: asyncio.Event | None = None,
                       **kw: Any) -> TurnResult:
        with Session(get_engine()) as session:
            agent = session.exec(select(Agent).where(Agent.session_id == spec.session_id)).one()
        if agent.name != self.who or self.calm:
            return await super().__call__(spec, on_entry, claude_cmd=claude_cmd, cancel=cancel, **kw)
        self.prompts.setdefault(agent.name, []).append(spec.prompt)
        if self.fail:
            return TurnResult(ok=False, error="model server error 500")
        for _ in range(10):
            await on_entry({"kind": "tool_use", "tool": "Bash", "text": "npm test"})
            await on_entry({"kind": "tool_result", "text": "Error: cannot find module", "is_error": True})
            if cancel is not None and cancel.is_set():
                return TurnResult(ok=False, error="stopped by the manager")
        return TurnResult(ok=True, text="done looping")


def breaker_events(client: TestClient, project: dict[str, Any]) -> list[tuple[str, str]]:
    return [(e["payload"]["agent"]["name"], e["payload"]["level"]) for e in events(client, project, "circuit_breaker")]


def test_turn_watch_spots_repeats_and_repeated_errors() -> None:
    w = TurnWatch()
    for i in range(3):
        assert w.see({"kind": "tool_use", "tool": "Read", "text": f"file{i}.py"}) is None  # different actions are fine
    for _ in range(3):
        assert w.see({"kind": "tool_use", "tool": "Bash", "text": "npm test"}) is None
    assert "repeated `Bash npm test` 4 times" in (w.see({"kind": "tool_use", "tool": "Bash", "text": "npm test"}) or "")
    e = TurnWatch()
    for _ in range(2):
        e.see({"kind": "tool_result", "text": "Error: boom", "is_error": True})
    assert "same error 3 times" in (e.see({"kind": "tool_result", "text": "Error:  boom", "is_error": True}) or "")


def test_steer_then_pause_then_stop(team_client: TestClient) -> None:
    runner = Looper("Dev")
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    dev = agents["Dev"]["id"]
    team_client.post(f"/api/agents/{dev}/messages", json={"text": "run the tests"})

    # 1) steer: the turn is stopped and the agent is told what it keeps repeating (and tried again).
    wait_until(lambda: len(runner.prompts.get("Dev", [])) >= 2)
    assert "The circuit breaker stopped your last turn" in runner.prompts["Dev"][1]
    # The same error three times trips it before the fourth identical command does.
    assert "hit the same error 3 times: Error: cannot find module" in runner.prompts["Dev"][1]
    # 2) pause: the second loop holds the agent; the lead is told.
    wait_until(lambda: sup.breaker.is_held(dev))
    assert breaker_events(team_client, project)[:2] == [("Dev", "steer"), ("Dev", "pause")]
    assert any("paused Dev" in p for p in runner.prompts.get("Ace", []))
    held = next(a for a in team_client.get(f"/api/projects/{project['id']}/agents").json() if a["id"] == dev)
    assert held["held"]["level"] == "pause"
    # Mail from a teammate waits while paused (the wake is refused).
    token = sup.token_for(agents["Ace"]["id"])
    res = team_client.post(f"/mcp/team/{token}", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                                        "params": {"name": "send_message", "arguments": {"to": "Dev", "text": "try again"}}})
    assert res.json()["result"]["isError"] is False
    turns_before = len(runner.prompts["Dev"])
    import time

    time.sleep(0.3)
    assert len(runner.prompts["Dev"]) == turns_before
    # 3) resumed, it loops again: now it is stopped, its mail dropped, and Ace is told.
    assert team_client.post(f"/api/agents/{dev}/resume").json() == {"resumed": True}
    wait_until(lambda: sup.breaker.held.get(dev, ("", ""))[0] == "stop")
    assert breaker_events(team_client, project) == [("Dev", "steer"), ("Dev", "pause"), ("Dev", "released"), ("Dev", "stop")]
    assert any("stopped Dev" in p for p in runner.prompts.get("Ace", []))
    with Session(get_engine()) as session:
        assert sup.unread(session, dev) == []
    runner.calm = True  # the manager can still let it back in
    assert team_client.post(f"/api/agents/{dev}/resume").json() == {"resumed": True}
    assert team_client.post(f"/api/agents/{dev}/resume").json() == {"resumed": False}


def test_failed_turns_in_a_row_count_as_a_strike(team_client: TestClient) -> None:
    runner = Looper("Dev")
    runner.fail = True
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    dev = agents["Dev"]["id"]
    for i in range(3):
        team_client.post(f"/api/agents/{dev}/messages", json={"text": f"try {i}"})
        wait_until(lambda i=i: len(runner.prompts.get("Dev", [])) >= i + 1)
    wait_until(lambda: breaker_events(team_client, project))
    assert breaker_events(team_client, project)[0] == ("Dev", "steer")
    assert "failed 3 turns in a row" in events(team_client, project, "circuit_breaker")[0]["payload"]["reason"]
    assert not sup.breaker.is_held(dev)


def test_turn_cap_pauses_and_a_manager_message_resumes(team_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config.get_settings(), "agent_turn_cap", 2)

    async def chat(turn: Any) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("send_message", to="Dev", text="go")
        return "ok"

    async def busy(turn: Any) -> str:
        await turn.call("send_message", to="Ace", text="still going")
        return "ok"

    runner = Looper("nobody", {"Ace": chat, "Dev": busy})
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    start(team_client, project)
    wait_until(lambda: sup.breaker.is_held(agents["Dev"]["id"]) or sup.breaker.is_held(agents["Ace"]["id"]))
    name, level = breaker_events(team_client, project)[0]
    assert level == "pause"
    held_id = agents[name]["id"]
    assert "turn cap" in sup.breaker.held[held_id][1]
    team_client.post(f"/api/agents/{held_id}/messages", json={"text": "carry on"})
    assert (name, "released") in breaker_events(team_client, project)
