"""Event schema round-trip: what we send over the wire parses back identically."""

import json

import pytest
from pydantic import ValidationError

from app.events import (
    AgentMessageEvent,
    EventAdapter,
    build_event,
    event_to_json,
)

SAMPLES: dict[str, dict[str, object]] = {
    "run_started": {"task": "Build a library system", "mode": "waterfall"},
    "agent_status": {"agent": "developer", "status": "thinking"},
    "agent_message": {"from": "analyst", "to": "architect", "summary": "s", "full_text": "f"},
    "phase_changed": {"phase": "design"},
    "sprint_started": {"sprint": 1, "backlog_items": ["B1", "B2"]},
    "sprint_ended": {"sprint": 1, "backlog_items": ["B1"]},
    "standup": {"updates": [{"agent": "tester", "update": "writing tests"}]},
    "backlog_updated": {"items": [{"id": "B1", "title": "Borrow book", "status": "doing", "priority": 1}]},
    "tool_call": {"agent": "tester", "tool": "run_tests", "args_summary": "all"},
    "tool_result": {"agent": "tester", "tool": "run_tests", "result_summary": "3 failed"},
    "file_changed": {"path": "lib.py", "agent": "developer", "commit": "abc123", "additions": 10, "deletions": 2},
    "tests_result": {"passed": 7, "failed": 3, "coverage": 81.5},
    "bug_found": {"id": "BUG-1", "description": "fine not applied", "test_name": "test_fine"},
    "bug_fixed": {"id": "BUG-1"},
    "review_verdict": {"verdict": "reject", "reasons": ["low coverage"]},
    "approval_request": {"agent": "developer", "action": "add dependency", "reason": "needs dateutil"},
    "metrics_update": {"metrics": {"tests_passed": 7, "llm_calls": 4}},
    "run_completed": {"metrics": {"tests_passed": 10}, "outcome": "success"},
    "agent_hired": {"agent": {"id": "a1", "role": "ace", "name": "Ace"}, "engine": "claude", "model": "sonnet"},
    "agent_removed": {"agent": {"id": "a2", "role": "developer", "name": "Dev 2"}},
    "session_entry": {"agent": {"id": "a1", "role": "ace", "name": "Ace"}, "kind": "text", "text": "hi"},
}


@pytest.mark.parametrize("event_type", list(SAMPLES))
def test_round_trip(event_type: str) -> None:
    event = build_event("run1", 1, event_type, SAMPLES[event_type])
    wire = event_to_json(event)
    parsed = EventAdapter.validate_json(wire)
    assert parsed == event
    assert json.loads(wire)["type"] == event_type


def test_agent_message_uses_from_on_the_wire() -> None:
    event = build_event("run1", 1, "agent_message", SAMPLES["agent_message"])
    assert isinstance(event, AgentMessageEvent)
    assert event.payload.from_.id == "analyst"
    assert json.loads(event_to_json(event))["payload"]["from"] == {"id": "analyst", "role": "analyst", "name": "Analyst"}


def test_invalid_payload_rejected() -> None:
    with pytest.raises(ValidationError):
        build_event("run1", 1, "agent_status", {"agent": "manager", "status": "thinking"})
    with pytest.raises(ValidationError):
        build_event("run1", 1, "not_an_event", {})


# --- AgentRef: any agent, and old runs stay readable ---------------------------


def test_new_events_carry_full_agent_refs() -> None:
    ref = {"id": "dev-2", "role": "developer", "name": "Dev 2"}
    event = build_event("r", 1, "tool_call", {"agent": ref, "tool": "Read", "args_summary": "x"})
    assert json.loads(event_to_json(event))["payload"]["agent"] == ref


@pytest.mark.parametrize("event_type,payload", [
    ("agent_status", {"agent": "tester", "status": "tool"}),
    ("tool_call", {"agent": "tester", "tool": "run_tests", "args_summary": ""}),
    ("approval_request", {"agent": "developer", "action": "a", "reason": "r"}),
    ("file_changed", {"path": "p", "agent": "developer", "commit": "c", "additions": 1, "deletions": 0}),
])
def test_legacy_role_strings_are_upgraded(event_type: str, payload: dict[str, object]) -> None:
    dumped = json.loads(event_to_json(build_event("r", 1, event_type, payload)))["payload"]["agent"]
    role = str(payload["agent"])
    assert dumped == {"id": role, "role": role, "name": role.capitalize()}


def test_legacy_recipient_and_standup() -> None:
    msg = build_event("r", 1, "agent_message", {"from": "tester", "to": "developer", "summary": "", "full_text": ""})
    assert json.loads(event_to_json(msg))["payload"]["to"]["id"] == "developer"
    msg = build_event("r", 1, "agent_message", {"from": "tester", "to": "manager", "summary": "", "full_text": ""})
    assert json.loads(event_to_json(msg))["payload"]["to"] == "manager"
    standup = build_event("r", 1, "standup", {"updates": [{"agent": "analyst", "update": "u"}]})
    assert standup.payload.updates[0].agent.role == "analyst"


def test_legacy_agent_id_payloads_still_parse() -> None:
    hired = build_event("r", 1, "agent_hired", {"agent_id": "a1", "name": "Ace", "role": "ace",
                                                "engine": "claude", "model": "sonnet"})
    assert hired.payload.agent.model_dump() == {"id": "a1", "role": "ace", "name": "Ace"}
    entry = build_event("r", 1, "session_entry", {"agent_id": "a1", "kind": "text", "text": "hi"})
    assert entry.payload.agent.id == "a1"


def test_unknown_role_rejected() -> None:
    with pytest.raises(ValidationError):
        build_event("r", 1, "agent_status", {"agent": {"id": "x", "role": "intern", "name": "X"}, "status": "idle"})
