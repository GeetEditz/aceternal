"""H2: missions, team tools, routing, dependency blocking, waking, the concurrency cap, mission end.

A scripted turn runner stands in for Claude Code: each "turn" calls the team
tools exactly as an agent would (through the orchestrator), so the whole
coordination logic runs without spending usage. test_team_e2e.py drives the
same flow through the real MCP endpoint with a fake CLI.
"""

import asyncio
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import config
from app.build.supervisor import AgentSupervisor
from app.build.team import ToolError
from app.claude_runner import TurnResult, TurnSpec
from app.db import get_engine
from app.models import Agent

Script = Callable[["Turn"], Awaitable[str]]


class Turn:
    """What a scripted agent sees in one turn."""

    def __init__(self, sup: AgentSupervisor, agent: Agent, prompt: str) -> None:
        self.sup, self.agent, self.prompt = sup, agent, prompt

    async def call(self, tool: str, **args: Any) -> str:
        return await self.sup.team.call(self.agent.id, tool, args)


class Scripted:
    """turn_runner: dispatches each turn to the script for the agent's name (or role)."""

    def __init__(self, scripts: dict[str, Script], delay: float = 0.0) -> None:
        self.scripts = scripts
        self.delay = delay
        self.sup: AgentSupervisor | None = None
        self.prompts: dict[str, list[str]] = {}
        self.running = 0
        self.peak = 0

    async def __call__(self, spec: TurnSpec, on_entry: Any, *, claude_cmd: Any, cancel: Any = None,
                       **_: Any) -> TurnResult:
        assert self.sup is not None
        with Session(get_engine()) as session:
            agent = session.exec(select(Agent).where(Agent.session_id == spec.session_id)).one()
        self.prompts.setdefault(agent.name, []).append(spec.prompt)
        self.running += 1
        self.peak = max(self.peak, self.running)
        try:
            await on_entry({"kind": "system", "text": "session ready · fake"})
            if self.delay:
                await asyncio.sleep(self.delay)
            script = self.scripts.get(agent.name) or self.scripts.get(agent.role)
            text = await script(Turn(self.sup, agent, spec.prompt)) if script else "nothing to do"
        finally:
            self.running -= 1
        return TurnResult(ok=True, text=text)


@pytest.fixture
def team_client(client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(config.get_settings(), "projects_dir", tmp_path / "projects")
    return client


def use(client: TestClient, runner: Scripted, **kw: Any) -> AgentSupervisor:
    sup = AgentSupervisor(turn_runner=runner, wake_delay_s=0, **kw)
    runner.sup = sup
    client.app.state.supervisor = sup  # type: ignore[attr-defined]
    return sup


def setup_team(client: TestClient, *members: tuple[str, str]) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    project = client.post("/api/projects", json={"name": f"team-{time.time_ns()}"}).json()
    agents = {}
    for name, role in members:
        res = client.post(f"/api/projects/{project['id']}/agents", json={"name": name, "role": role})
        assert res.status_code == 201, res.text
        agents[name] = res.json()
    return project, agents


def events(client: TestClient, project: dict[str, Any], kind: str | None = None) -> list[dict[str, Any]]:
    evs = client.get(f"/api/runs/{project['run_id']}/events").json()
    return [e for e in evs if kind is None or e["type"] == kind]


def wait_until(check: Callable[[], Any], timeout: float = 10) -> Any:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.02)
    raise AssertionError("condition not met in time")


def wait_mission_end(client: TestClient, mission_id: str) -> dict[str, Any]:
    return wait_until(lambda: (m := client.get(f"/api/missions/{mission_id}").json())["status"]
                      in ("completed", "stopped") and m)


def start(client: TestClient, project: dict[str, Any], goal: str = "Build a greeter", **kw: Any) -> dict[str, Any]:
    res = client.post(f"/api/projects/{project['id']}/missions", json={"goal": goal, **kw})
    assert res.status_code == 201, res.text
    return res.json()


# --- a typical team ----------------------------------------------------------------------------


async def ace_turn(turn: Turn) -> str:
    p = turn.prompt
    if "MISSION BRIEF" in p:
        await turn.call("create_task", title="Write greet.py", assignee="Dev")
        await turn.call("create_task", title="Test greet.py", assignee="Tester", depends_on=["T1"])
        return "planned"
    if "final report" in p:
        await turn.call("send_message", to="manager", text="Done: greet.py written and tested.")
        return "reported"
    return "ok"


async def dev_turn(turn: Turn) -> str:
    await turn.call("update_task", id="T1", status="doing")
    await turn.call("update_task", id="T1", status="done", note="wrote greet()")
    await turn.call("send_message", to="Tester", text="greet.py is ready to test")
    return "built"


async def qa_turn(turn: Turn) -> str:
    tasks = await turn.call("list_tasks")
    if "T2 [todo]" in tasks:
        await turn.call("update_task", id="T2", status="doing")
        await turn.call("update_task", id="T2", status="done", note="2 tests pass")
    return "tested"


async def reviewer_turn(turn: Turn) -> str:
    if "Every task of the mission is done" in turn.prompt:
        await turn.call("submit_review", verdict="approve", note="Looks good")
    return "reviewed"


TEAM = (("Ace", "ace"), ("Dev", "developer"), ("Tester", "tester"), ("Rita", "reviewer"))


def test_full_mission_routes_unblocks_reviews_and_ends(team_client: TestClient) -> None:
    runner = Scripted({"Ace": ace_turn, "Dev": dev_turn, "Tester": qa_turn, "Rita": reviewer_turn})
    use(team_client, runner)
    project, agents = setup_team(team_client, *TEAM)
    mission = start(team_client, project, process="agile",
                    briefs=[{"agent_id": agents["Dev"]["id"], "instructions": "Use type hints everywhere."}])
    assert mission["status"] == "running" and mission["process"] == "agile"

    done = wait_mission_end(team_client, mission["id"])
    assert done["status"] == "completed" and done["outcome"] == "success"
    assert done["summary"] == "Done: greet.py written and tested."

    # Each agent got its own brief (with its own instructions) plus the roster.
    first_dev = runner.prompts["Dev"][0]
    assert "MISSION BRIEF" in first_dev and "Use type hints everywhere." in first_dev and "Tester (tester)" in first_dev
    # Routing: Dev's message reached the Tester (woken by it), shown as an agent_message.
    msgs = [e["payload"] for e in events(team_client, project, "agent_message")]
    assert any(m["from"]["name"] == "Dev" and m["to"]["name"] == "Tester" for m in msgs)
    assert any(m["from"]["name"] == "Ace" and m["to"] == "manager" for m in msgs)
    # The board: both tasks done, with history.
    tasks = team_client.get(f"/api/projects/{project['id']}/tasks").json()
    assert [(t["number"], t["status"]) for t in sorted(tasks, key=lambda t: t["number"])] == [(1, "done"), (2, "done")]
    hist = team_client.get(f"/api/tasks/{tasks[0]['id']}/history").json()
    assert [h["action"] for h in hist][:2] == ["created", "assigned"] and any(h["detail"] == "wrote greet()" for h in hist)
    # Review verdict and mission lifecycle events.
    assert [e["payload"]["verdict"] for e in events(team_client, project, "review_verdict")] == ["approve"]
    types = [e["type"] for e in events(team_client, project) if e["type"].startswith("mission_")]
    assert types[0] == "mission_started" and types[-1] == "mission_completed"


def test_dependency_blocks_until_done_and_unblock_wakes_the_owner(team_client: TestClient) -> None:
    seen: dict[str, Any] = {}

    async def eager_tester(turn: Turn) -> str:
        # Tries to start early: refused while T1 is not done.
        if "T2 \"Test\" is unblocked" in turn.prompt:
            seen["woken_by_unblock"] = True
            await turn.call("update_task", id="T2", status="done")
            return "tested"
        try:
            await turn.call("update_task", id="T2", status="doing")
        except ToolError as exc:
            seen["refused"] = str(exc)
        return "waiting"

    async def slow_dev(turn: Turn) -> str:
        await asyncio.sleep(0.5)  # the Tester's first turn (Ace's message) comes first
        await turn.call("update_task", id="T1", status="done")
        return "built"

    async def planner(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Build", assignee="Dev")
            await turn.call("create_task", title="Test", assignee="Tester", depends_on=["T1"])
            await turn.call("send_message", to="Tester", text="Get ready for T2")
        return "ok"

    runner = Scripted({"Ace": planner, "Dev": slow_dev, "Tester": eager_tester})
    use(team_client, runner)
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"), ("Tester", "tester"))
    start(team_client, project)
    wait_until(lambda: seen.get("woken_by_unblock"))
    assert "blocked until T1" in seen.get("refused", "")
    tasks = team_client.get(f"/api/projects/{project['id']}/tasks").json()
    t2 = next(t for t in tasks if t["number"] == 2)
    assert t2["status"] == "done" and t2["blocked_by"] == []


def test_blocked_task_does_not_wake_its_owner(team_client: TestClient) -> None:
    async def planner(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Build", assignee="Ace")
            await turn.call("create_task", title="Test", assignee="Tester", depends_on=["T1"])
        return "ok"

    runner = Scripted({"Ace": planner})
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Tester", "tester"))
    start(team_client, project)
    wait_until(lambda: "Ace" in runner.prompts and not sup.is_busy(agents["Ace"]["id"]))
    time.sleep(0.2)
    assert "Tester" not in runner.prompts  # T2 waits for T1, so the Tester sleeps
    tasks = team_client.get(f"/api/projects/{project['id']}/tasks").json()
    assert next(t for t in tasks if t["number"] == 2)["blocked_by"]


def test_manager_can_message_one_agent_mid_mission(team_client: TestClient) -> None:
    async def quiet(turn: Turn) -> str:
        return "ok"

    runner = Scripted({"ace": quiet, "developer": quiet})
    use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    start(team_client, project)
    team_client.post(f"/api/agents/{agents['Dev']['id']}/messages", json={"text": "Use tabs, please."})
    prompt = wait_until(lambda: runner.prompts.get("Dev"))
    assert "Use tabs, please." in prompt[0] and "MISSION BRIEF" in prompt[0]


def test_concurrency_cap_queues_the_rest(team_client: TestClient) -> None:
    async def fan_out(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            for name in ("D1", "D2", "D3", "D4"):
                await turn.call("send_message", to=name, text="start")
        return "ok"

    async def work(turn: Turn) -> str:
        return "worked"

    runner = Scripted({"Ace": fan_out, "developer": work}, delay=0.3)
    use(team_client, runner, max_concurrent=3)
    project, _ = setup_team(team_client, ("Ace", "ace"), *[(f"D{i}", "developer") for i in range(1, 5)])
    start(team_client, project)
    wait_until(lambda: all(f"D{i}" in runner.prompts for i in range(1, 5)), timeout=15)
    assert runner.peak == 3
    queued = [e for e in events(team_client, project, "session_entry")
              if (e["payload"].get("data") or {}).get("queued")]
    assert queued, "agents over the cap should show as queued"


def test_turn_budget_ends_the_mission_with_a_report(team_client: TestClient) -> None:
    async def chatty(turn: Turn) -> str:
        if "final report" in turn.prompt:
            await turn.call("send_message", to="manager", text="Out of turns; half done.")
            return "reported"
        await turn.call("send_message", to="Dev" if turn.agent.name == "Ace" else "Ace", text="ping")
        return "pinged"

    runner = Scripted({"ace": chatty, "developer": chatty})
    use(team_client, runner)
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    mission = start(team_client, project, turn_budget=4)
    done = wait_mission_end(team_client, mission["id"])
    assert done["outcome"] == "budget" and done["summary"] == "Out of turns; half done."
    assert done["turns_used"] <= 5  # the budget plus the lead's report


def test_stall_nudges_the_lead_then_wraps_up(team_client: TestClient) -> None:
    async def idle_lead(turn: Turn) -> str:
        if "final report" in turn.prompt:
            await turn.call("send_message", to="manager", text="We stalled.")
        return "thinking about it"

    runner = Scripted({"ace": idle_lead})
    use(team_client, runner)
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    mission = start(team_client, project)
    done = wait_mission_end(team_client, mission["id"])
    assert done["outcome"] == "stalled" and done["summary"] == "We stalled."
    nudges = [p for p in runner.prompts["Ace"] if "Nobody on the team is working" in p]
    assert len(nudges) == 2


def test_pause_resume_and_stop(team_client: TestClient) -> None:
    async def planner(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Build", assignee="Dev")
        return "ok"

    async def builds(turn: Turn) -> str:
        return "built"

    runner = Scripted({"Ace": planner, "Dev": builds}, delay=0.2)
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    mission = start(team_client, project)
    assert team_client.post(f"/api/missions/{mission['id']}/pause").json()["status"] == "paused"
    time.sleep(0.6)  # Ace's turn finishes; Dev's task notice waits
    assert "Dev" not in runner.prompts
    assert team_client.post(f"/api/missions/{mission['id']}/resume").json()["status"] == "running"
    wait_until(lambda: "Dev" in runner.prompts)
    stopped = team_client.post(f"/api/missions/{mission['id']}/stop").json()
    assert stopped["status"] == "stopped" and stopped["outcome"] == "stopped"
    wait_until(lambda: not any(sup.is_busy(a["id"]) for a in agents.values()))
    assert team_client.post(f"/api/missions/{mission['id']}/stop").status_code == 409
    # A new mission can start once the old one is over; two at once cannot.
    second = start(team_client, project, goal="Next")
    assert team_client.post(f"/api/projects/{project['id']}/missions", json={"goal": "x"}).status_code == 409
    team_client.post(f"/api/missions/{second['id']}/stop")
    assert [m["goal"] for m in team_client.get(f"/api/projects/{project['id']}/missions").json()] == [
        "Next", "Build a greeter"]


def test_mission_needs_a_lead_and_defaults_are_per_role(team_client: TestClient) -> None:
    use(team_client, Scripted({}))
    project, _ = setup_team(team_client, ("Dev", "developer"))
    assert team_client.post(f"/api/projects/{project['id']}/missions", json={"goal": "x"}).status_code == 400
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Tess", "tester"))
    defaults = team_client.get(f"/api/projects/{project['id']}/missions/defaults").json()
    assert defaults["has_lead"] and [b["agent"]["name"] for b in defaults["briefs"]] == ["Ace", "Tess"]
    assert "test" in defaults["briefs"][1]["instructions"].lower()


def test_tool_rules_recipients_and_permissions(team_client: TestClient) -> None:
    results: dict[str, Any] = {}

    async def probe(turn: Turn) -> str:
        if "MISSION BRIEF" not in turn.prompt:
            return "ok"
        await turn.call("create_task", title="Mine", assignee="Dev")
        for key, tool, args in [
            ("unknown", "send_message", {"to": "Zed", "text": "hi"}),
            ("self", "send_message", {"to": "Ace", "text": "hi"}),
            ("team", "send_message", {"to": "team", "text": "stand-up: planning done"}),
            ("by_role", "send_message", {"to": "developer", "text": "hello dev"}),
            ("approve_early", "submit_review", {"verdict": "approve"}),
        ]:
            try:
                results[key] = await turn.call(tool, **args)
            except ToolError as exc:
                results[key] = f"ERR {exc}"
        return "ok"

    async def dev_probe(turn: Turn) -> str:
        for key, tool, args in [("dev_create", "create_task", {"title": "x"}),
                                ("dev_review", "submit_review", {"verdict": "approve"})]:
            try:
                results[key] = await turn.call(tool, **args)
            except ToolError as exc:
                results[key] = f"ERR {exc}"
        await turn.call("remember", note="We use pytest", scope="project")
        results["recall"] = await turn.call("recall", query="pytest")
        return "ok"

    runner = Scripted({"Ace": probe, "Dev": dev_probe})
    use(team_client, runner)
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"), ("Tess", "tester"))
    start(team_client, project)
    wait_until(lambda: "recall" in results)
    assert results["unknown"].startswith("ERR nobody called 'Zed'")
    assert results["self"].startswith("ERR that is you")
    assert results["team"].startswith("Posted to the team (2 teammates")
    assert results["by_role"].startswith("Delivered to Dev")
    assert results["approve_early"].startswith("ERR not everything is done")  # Ace approves (no reviewer)
    assert results["dev_create"] == "ERR only the lead can do that; ask them"
    assert results["dev_review"] == "ERR only the final reviewer can do that"
    assert "We use pytest" in results["recall"]
    # The team broadcast did not wake the Tester (it is read at their next turn).
    assert "Tess" not in runner.prompts


# --- the MCP endpoint ------------------------------------------------------------------------------


def rpc(client: TestClient, token: str, method: str, params: dict[str, Any] | None = None, msg_id: int = 1) -> Any:
    res = client.post(f"/mcp/team/{token}", json={"jsonrpc": "2.0", "id": msg_id, "method": method,
                                                    "params": params or {}})
    return res


def test_mcp_endpoint_speaks_json_rpc_per_agent(team_client: TestClient) -> None:
    sup = use(team_client, Scripted({}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    ace_token, dev_token = sup.token_for(agents["Ace"]["id"]), sup.token_for(agents["Dev"]["id"])

    init = rpc(team_client, ace_token, "initialize", {"protocolVersion": "2025-06-18"}).json()
    assert init["result"]["protocolVersion"] == "2025-06-18" and "tools" in init["result"]["capabilities"]
    assert team_client.post(f"/mcp/team/{ace_token}", json={"jsonrpc": "2.0", "method": "notifications/initialized"}
                            ).status_code == 202
    assert rpc(team_client, ace_token, "server/discover").json()["error"]["code"] == -32601

    ace_tools = {t["name"] for t in rpc(team_client, ace_token, "tools/list").json()["result"]["tools"]}
    dev_tools = {t["name"] for t in rpc(team_client, dev_token, "tools/list").json()["result"]["tools"]}
    assert "create_task" in ace_tools and "submit_review" in ace_tools  # no reviewer: the lead approves
    assert "create_task" not in dev_tools and {"send_message", "list_tasks", "update_task", "approval"} <= dev_tools

    ok = rpc(team_client, ace_token, "tools/call", {"name": "create_task", "arguments": {"title": "Hello"}}).json()
    assert ok["result"]["isError"] is False and ok["result"]["content"][0]["text"].startswith("Created T1")
    bad = rpc(team_client, dev_token, "tools/call", {"name": "create_task", "arguments": {"title": "x"}}).json()
    assert bad["result"]["isError"] is True
    assert team_client.post("/mcp/team/not-a-token", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}
                            ).status_code == 404
    # Every turn's command attaches this server with the agent's own token.
    assert ace_token in sup.mcp_config(agents["Ace"]["id"])


# --- approvals --------------------------------------------------------------------------------------


def test_approval_waits_for_the_manager(team_client: TestClient) -> None:
    decisions: dict[str, Any] = {}

    async def wants_curl(turn: Turn) -> str:
        decisions["first"] = await turn.sup.approvals.request(turn.agent.id, "Bash", {
            "command": "curl -s https://example.com", "description": "Fetch the page"})
        decisions["again"] = await turn.sup.approvals.request(turn.agent.id, "Bash", {
            "command": "curl -s https://example.com"})
        decisions["denylist"] = await turn.sup.approvals.request(turn.agent.id, "Bash", {"command": "rm -rf /"})
        return "ok"

    runner = Scripted({"Ace": wants_curl})
    use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"))
    team_client.post(f"/api/agents/{agents['Ace']['id']}/messages", json={"text": "go"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    assert pending[0]["action"] == "curl -s https://example.com" and pending[0]["agent"]["name"] == "Ace"
    assert events(team_client, project, "approval_request")[0]["payload"]["action"] == "curl -s https://example.com"
    assert team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "always"}).json() == {"ok": True}
    wait_until(lambda: "denylist" in decisions)
    assert decisions["first"]["behavior"] == "allow"
    assert decisions["again"]["behavior"] == "allow"  # "Always allow" remembered for this project
    assert decisions["denylist"]["behavior"] == "deny" and "safety rules" in decisions["denylist"]["message"]
    resolved = [e["payload"]["decision"] for e in events(team_client, project, "approval_resolved")]
    assert resolved == ["always"]
    assert team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "approved"}).status_code == 404


def test_denied_approval_and_stop_cancel(team_client: TestClient) -> None:
    decisions: list[Any] = []

    async def asks(turn: Turn) -> str:
        decisions.append(await turn.sup.approvals.request(turn.agent.id, "Bash", {"command": "npm install left-pad"}))
        return "ok"

    runner = Scripted({"Ace": asks})
    use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"))
    team_client.post(f"/api/agents/{agents['Ace']['id']}/messages", json={"text": "go"})
    pending = wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    team_client.post(f"/api/approvals/{pending[0]['id']}", json={"decision": "denied"})
    wait_until(lambda: decisions)
    assert decisions[0]["behavior"] == "deny" and "denied" in decisions[0]["message"]

    team_client.post(f"/api/agents/{agents['Ace']['id']}/messages", json={"text": "again"})
    wait_until(lambda: team_client.get(f"/api/projects/{project['id']}/approvals").json())
    team_client.post(f"/api/agents/{agents['Ace']['id']}/stop")  # stopping the turn denies its open request
    wait_until(lambda: len(decisions) == 2)
    assert decisions[1]["behavior"] == "deny"


@pytest.mark.parametrize("command,denied", [
    ("rm -rf /", True), ("rm -rf ~/projects", True), ("cat ~/.ssh/id_rsa", True), ("mkfs.ext4 /dev/sda1", True),
    ("git push --force origin main", True), ("cat ../other/.env", True), ("shutdown /s", True),
    ("rm -rf build", False), ("npm install", False), ("git push origin main", False), ("python app.py", False),
])
def test_deny_list(command: str, denied: bool) -> None:
    from app.build.safety import always_denied

    assert (always_denied(command) is not None) is denied
