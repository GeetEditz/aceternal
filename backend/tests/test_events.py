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
    assert event.payload.from_ == "analyst"
    assert json.loads(event_to_json(event))["payload"]["from"] == "analyst"


def test_invalid_payload_rejected() -> None:
    with pytest.raises(ValidationError):
        build_event("run1", 1, "agent_status", {"agent": "manager", "status": "thinking"})
    with pytest.raises(ValidationError):
        build_event("run1", 1, "not_an_event", {})
