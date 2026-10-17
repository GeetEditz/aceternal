"""Runs recorded before AgentRef must still load and replay."""

import json
import time
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import get_engine
from app.migrations import migrate_legacy_build_events
from app.models import Agent, EventRecord, Project, Run

T0 = datetime(2026, 10, 1, tzinfo=timezone.utc)


def _store(run_id: str, rows: list[tuple[str, dict[str, object]]]) -> None:
    with Session(get_engine()) as session:
        for seq, (event_type, payload) in enumerate(rows, start=1):
            session.add(EventRecord(run_id=run_id, seq=seq, type=event_type, timestamp=T0,
                                    payload_json=json.dumps(payload)))
        session.commit()


def test_old_experiment_run_replays_with_agent_refs(client: TestClient) -> None:
    with Session(get_engine()) as session:
        session.add(Run(id="old1", task="t", mode="waterfall", status="completed"))
        session.commit()
    _store("old1", [
        ("run_started", {"task": "t", "mode": "waterfall"}),
        ("agent_status", {"agent": "developer", "status": "thinking"}),
        ("agent_message", {"from": "tester", "to": "developer", "summary": "bug", "full_text": "x"}),
    ])
    # Reading history upgrades on the fly...
    events = client.get("/api/runs/old1/events").json()
    assert events[1]["payload"]["agent"] == {"id": "developer", "role": "developer", "name": "Developer"}
    # ...and a replay re-emits them in the new shape.
    replay = client.post("/api/runs/old1/replay", json={"speed": 20}).json()
    replayed: list[dict[str, object]] = []
    for _ in range(200):
        replayed = client.get(f"/api/runs/{replay['id']}/events").json()
        if len(replayed) == 3:
            break
        time.sleep(0.02)
    assert replayed[2]["payload"]["from"]["id"] == "tester"  # type: ignore[index]
    assert replayed[2]["payload"]["to"]["name"] == "Developer"  # type: ignore[index]


def test_h1_build_events_are_migrated_from_agent_table(client: TestClient) -> None:
    with Session(get_engine()) as session:
        session.add(Run(id="b1", task="p", mode="free", kind="build", status="open"))
        session.add(Project(id="p1", name="p", path="/tmp/p1", run_id="b1"))
        session.add(Agent(id="a1", project_id="p1", name="Ace", role="ace", model="sonnet", session_id="s"))
        session.commit()
    _store("b1", [
        ("agent_hired", {"agent_id": "a1", "name": "Ace", "role": "ace", "engine": "claude", "model": "sonnet"}),
        ("session_entry", {"agent_id": "a1", "kind": "text", "text": "hi", "tool": None, "tool_use_id": None,
                           "is_error": False, "data": None}),
    ])
    assert migrate_legacy_build_events(get_engine()) == 2
    assert migrate_legacy_build_events(get_engine()) == 0  # idempotent
    events = client.get("/api/runs/b1/events").json()
    assert all(e["payload"]["agent"] == {"id": "a1", "role": "ace", "name": "Ace"} for e in events)
