"""Health endpoint, run creation, and the WebSocket stream (history + live)."""

import json

from fastapi.testclient import TestClient


def test_health(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["engine"]["engine"] in ("claude", "ollama")


def test_create_run_stores_run_started(client: TestClient) -> None:
    run = client.post("/api/runs", json={"task": "Bank account", "mode": "agile"}).json()
    events = client.get(f"/api/runs/{run['id']}/events").json()
    assert [e["type"] for e in events] == ["run_started"]
    assert events[0]["seq"] == 1
    assert events[0]["payload"] == {"task": "Bank account", "mode": "agile"}


def test_websocket_sends_history_then_live_events(client: TestClient) -> None:
    run_id = client.post("/api/runs", json={"task": "Todo", "mode": "waterfall"}).json()["id"]

    with client.websocket_connect(f"/ws/runs/{run_id}") as ws:
        first = json.loads(ws.receive_text())
        assert (first["type"], first["seq"]) == ("run_started", 1)

        res = client.post(
            f"/api/dev/runs/{run_id}/events",
            json={"type": "agent_status", "payload": {"agent": "analyst", "status": "thinking"}},
        )
        assert res.status_code == 201
        live = json.loads(ws.receive_text())
        assert (live["type"], live["seq"]) == ("agent_status", 2)

    # Everything that was streamed is persisted for replay.
    stored = client.get(f"/api/runs/{run_id}/events").json()
    assert [e["seq"] for e in stored] == [1, 2]


def test_inject_invalid_event_is_rejected(client: TestClient) -> None:
    run_id = client.post("/api/runs", json={"task": "Todo", "mode": "waterfall"}).json()["id"]
    res = client.post(
        f"/api/dev/runs/{run_id}/events",
        json={"type": "agent_status", "payload": {"agent": "nobody", "status": "thinking"}},
    )
    assert res.status_code == 422
