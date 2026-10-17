"""Fake runs, Race and Replay through the real API and WebSocket (playback made instant)."""

import asyncio
import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import replay
from app.db import get_engine
from app.fake_run import waterfall_script
from app.models import EventRecord, Run


@pytest.fixture(autouse=True)
def instant_playback(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Record requested sleeps instead of waiting; a virtual clock advances by each sleep.

    Runs in the test may play concurrently (Race), so the clock is per playback task.
    """
    waits: list[float] = []
    clocks: dict[int, float] = {}

    def task_key() -> int:
        return id(asyncio.current_task())

    async def fake_sleep(seconds: float) -> None:
        waits.append(seconds)
        clocks[task_key()] = clocks.get(task_key(), 0.0) + seconds

    monkeypatch.setattr(replay, "_sleep", fake_sleep)
    monkeypatch.setattr(replay, "_clock", lambda: clocks.get(task_key(), 0.0))
    return waits


def wait_completed(client: TestClient, run_id: str) -> list[dict[str, Any]]:
    for _ in range(200):
        run = next(r for r in client.get("/api/runs").json() if r["id"] == run_id)
        if run["status"] == "completed":
            return client.get(f"/api/runs/{run_id}/events").json()
        time.sleep(0.02)
    raise AssertionError(f"run {run_id} did not complete")


def strip(events: list[dict[str, Any]]) -> list[tuple[str, Any]]:
    return [(e["type"], e["payload"]) for e in events]


@pytest.mark.parametrize("mode", ["waterfall", "agile"])
def test_fake_run_is_stored_completely(client: TestClient, mode: str) -> None:
    run = client.post("/api/fake/runs", json={"mode": mode, "seed": 1}).json()
    assert run["kind"] == "fake"
    events = wait_completed(client, run["id"])
    assert [e["seq"] for e in events] == list(range(1, len(events) + 1))
    assert events[0]["type"] == "run_started" and events[-1]["type"] == "run_completed"


def test_speed_scales_waits(client: TestClient, instant_playback: list[float]) -> None:
    run = client.post("/api/fake/runs", json={"mode": "waterfall", "seed": 1, "speed": 5}).json()
    wait_completed(client, run["id"])
    script_total = sum(s.delay_s for s in waterfall_script(run["task"], seed=1))
    assert sum(instant_playback) == pytest.approx(script_total / 5, rel=0.01)


def test_replay_reproduces_the_run_over_the_websocket(client: TestClient) -> None:
    source = client.post("/api/fake/runs", json={"mode": "agile", "seed": 2}).json()
    original = wait_completed(client, source["id"])

    res = client.post(f"/api/runs/{source['id']}/replay", json={"speed": 2})
    assert res.status_code == 201
    copy = res.json()
    assert copy["kind"] == "replay" and copy["replay_of"] == source["id"] and copy["id"] != source["id"]

    replayed = wait_completed(client, copy["id"])
    assert strip(replayed) == strip(original)
    assert all(e["run_id"] == copy["id"] for e in replayed)

    # The WebSocket serves the replay exactly like any other run.
    with client.websocket_connect(f"/ws/runs/{copy['id']}") as ws:
        streamed = [json.loads(ws.receive_text()) for _ in replayed]
    assert streamed == replayed


def test_replay_restores_original_timing(client: TestClient) -> None:
    """A run recorded at 5x replays at its true 1x pace; long silences are capped."""
    t0 = datetime(2026, 1, 1, tzinfo=timezone.utc)
    with Session(get_engine()) as session:
        run = Run(id="rec5x", task="t", mode="agile", speed=5.0, status="completed")
        session.add(run)
        session.commit()
        for seq, offset in enumerate([0.0, 1.0, 3.0], start=1):
            session.add(EventRecord(run_id="rec5x", seq=seq, type="phase_changed",
                                    timestamp=t0 + timedelta(seconds=offset),
                                    payload_json='{"phase": "x"}'))
        session.commit()
        steps = replay.steps_from_history(run)
    # gaps 1s and 2s recorded at 5x -> 5s and 10s at 1x; 10s is capped.
    assert [s.delay_s for s in steps] == [0, 5.0, replay.MAX_REPLAY_GAP_S]


def test_replay_errors(client: TestClient) -> None:
    assert client.post("/api/runs/nope/replay", json={}).status_code == 404
    live = client.post("/api/runs", json={"task": "t", "mode": "agile"}).json()  # still "running"
    assert client.post(f"/api/runs/{live['id']}/replay", json={}).status_code == 409
    assert client.post("/api/fake/runs", json={"mode": "agile", "speed": 0}).status_code == 422


def test_race_starts_both_modes_for_the_same_task(client: TestClient) -> None:
    res = client.post("/api/fake/race", json={"task": "Bank account system", "seed": 1}).json()
    wf, ag = res["waterfall"], res["agile"]
    assert wf["race_id"] == ag["race_id"] == res["race_id"]
    assert (wf["mode"], ag["mode"]) == ("waterfall", "agile")
    for run in (wf, ag):
        events = wait_completed(client, run["id"])
        assert events[0]["payload"]["task"] == "Bank account system"


def test_runs_filter_by_race_and_hide_build_channels(client: TestClient) -> None:
    res = client.post("/api/fake/race", json={"seed": 1}).json()
    race = client.get("/api/runs", params={"race_id": res["race_id"]}).json()
    assert {r["mode"] for r in race} == {"waterfall", "agile"}
    assert client.get(f"/api/runs/{res['waterfall']['id']}").json()["race_id"] == res["race_id"]
    assert client.get("/api/runs/nope").status_code == 404
