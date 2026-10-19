"""Ollama memory protection: one local agent at a time, no turn without the memory for it, short keep-alive."""

import asyncio
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import hardware
from app.build import ollama_mem
from app.setup.checks import recommended_models
from tests.test_missions import Scripted, Turn, events, setup_team, team_client, use, wait_until  # noqa: F401

LAPTOP = hardware.Memory(ram_total_gb=16.4, ram_free_gb=8.8, vram_total_gb=6.0, vram_free_gb=4.0, unified=False)


def test_fit_against_this_kind_of_pc() -> None:
    assert hardware.fit(2.6, LAPTOP) == "fast"        # qwen3:4b: on the GPU
    assert hardware.fit(5.2, LAPTOP) == "ok"          # qwen3:8b: partly on the CPU
    assert hardware.fit(14.0, LAPTOP) == "tight"      # gpt-oss:20b: ran, slowly, and ran out of memory
    assert hardware.fit(18.2, LAPTOP) == "too_large"  # muse-glimmer
    mac = hardware.Memory(32, 20, 0, 0, unified=True)
    assert hardware.fit(18.2, mac) == "fast" and hardware.fit(30, mac) == "too_large"
    ok, need, free = hardware.fits_now(5.2, LAPTOP)
    assert ok and round(need, 1) == 7.0 and free == pytest.approx(12.8)
    assert not hardware.fits_now(14.0, LAPTOP)[0]


def test_checklist_recommends_what_fits_first() -> None:
    models = recommended_models("windows", LAPTOP)
    assert [m["name"] for m in models[:2]] == ["qwen3:4b", "qwen3:8b"]
    by = {m["name"]: m["fit_label"] for m in models}
    assert by["muse-glimmer"] == "Too large for this PC" and by["qwen3-coder:30b"] == "Too large for this PC"
    assert by["qwen3:4b"] == "Fits your GPU"


def test_one_ollama_agent_at_a_time(team_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, str]] = []

    async def prepare(model: str) -> None:
        calls.append(("prepare", model))

    async def keep(model: str) -> None:
        calls.append(("keep_alive", model))

    monkeypatch.setattr(ollama_mem, "prepare", prepare)
    monkeypatch.setattr(ollama_mem, "keep_alive_short", keep)
    monkeypatch.setattr("app.build.vision.ollama_has_vision", lambda m: asyncio.sleep(0, False))
    running: dict[str, int] = {"local": 0, "local_peak": 0, "all": 0, "all_peak": 0}

    async def work(turn: Turn) -> str:
        local = turn.agent.engine == "ollama"
        running["all"] += 1
        running["all_peak"] = max(running["all_peak"], running["all"])
        if local:
            running["local"] += 1
            running["local_peak"] = max(running["local_peak"], running["local"])
        await asyncio.sleep(0.3)
        running["all"] -= 1
        if local:
            running["local"] -= 1
        return "done"

    runner = Scripted({"developer": work, "reviewer": work})
    use(team_client, runner)
    project, agents = setup_team(team_client, ("O1", "developer"), ("O2", "developer"), ("O3", "developer"), ("Rhea", "reviewer"))
    for name in ("O1", "O2", "O3"):
        team_client.patch(f"/api/agents/{agents[name]['id']}", json={"engine": "ollama", "model": "qwen3:8b"})
    for name in ("O1", "O2", "O3", "Rhea"):
        team_client.post(f"/api/agents/{agents[name]['id']}/messages", json={"text": "go"})
    wait_until(lambda: len(runner.prompts) == 4 and calls.count(("keep_alive", "qwen3:8b")) == 3, timeout=15)
    assert running["local_peak"] == 1 and running["all_peak"] == 2  # Rhea (Claude) ran alongside one local agent
    assert calls.count(("prepare", "qwen3:8b")) == 3 and calls.count(("keep_alive", "qwen3:8b")) == 3
    queued = [e for e in events(team_client, project, "session_entry")
              if "another Ollama agent is running" in e["payload"]["text"]]
    assert queued


def test_no_turn_without_the_memory(team_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def short(model: str) -> str:
        return f"needs about 7.0 GB of memory for {model}, but only 2.1 GB is free right now: close other programs"

    monkeypatch.setattr(ollama_mem, "prepare", short)
    runner = Scripted({"developer": lambda t: asyncio.sleep(0, "ran")})
    sup = use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    dev = agents["Dev"]["id"]
    team_client.patch(f"/api/agents/{dev}", json={"engine": "ollama", "model": "qwen3:8b"})
    team_client.post(f"/api/agents/{dev}/messages", json={"text": "go"})
    wait_until(lambda: sup.breaker.is_held(dev))
    assert "Dev" not in runner.prompts  # the turn never started
    ev = events(team_client, project, "circuit_breaker")[0]["payload"]
    assert ev["level"] == "pause" and "only 2.1 GB is free" in ev["reason"]
    card = next(a for a in team_client.get(f"/api/projects/{project['id']}/agents").json() if a["id"] == dev)
    assert card["held"]["level"] == "pause"


def test_prepare_unloads_other_models_and_checks_size(monkeypatch: pytest.MonkeyPatch) -> None:
    unloaded: list[str] = []
    state = {"loaded": [{"name": "muse-glimmer:latest"}, {"name": "qwen3:8b"}]}

    async def loaded() -> list[dict[str, Any]]:
        return state["loaded"]

    async def unload(model: str) -> None:
        unloaded.append(model)
        state["loaded"] = [m for m in state["loaded"] if m["name"] != model]

    async def size(model: str) -> float:
        return {"qwen3:8b": 5.2, "big": 18.2}[model]

    monkeypatch.setattr(ollama_mem, "loaded", loaded)
    monkeypatch.setattr(ollama_mem, "unload", unload)
    monkeypatch.setattr(ollama_mem, "size_gb", size)
    monkeypatch.setattr(hardware, "memory", lambda max_age_s=2.0: LAPTOP)
    assert asyncio.run(ollama_mem.prepare("qwen3:8b")) is None  # already loaded
    assert unloaded == ["muse-glimmer:latest"]  # one model in memory at a time
    state["loaded"] = []
    assert "too large for this PC" in (asyncio.run(ollama_mem.prepare("big")) or "")
    tight = hardware.Memory(16.4, 2.0, 6.0, 0.5, unified=False)
    monkeypatch.setattr(hardware, "memory", lambda max_age_s=2.0: tight)
    assert "only 2.5 GB is free" in (asyncio.run(ollama_mem.prepare("qwen3:8b")) or "")
