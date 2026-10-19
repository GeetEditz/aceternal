"""Scripted fake runs: schema-valid, complete, and in a sensible order."""

from collections import Counter
from typing import Any, get_args

import pytest

from app.events import Event, build_event
from app.fake_run import AGENTS, BACKLOG, WATERFALL_PHASES, Step, agile_script, waterfall_script

TASK = "Library management system"
BUILD_MODE_TYPES = {"agent_hired", "agent_removed", "session_entry", "task_created", "task_updated", "task_deleted",
                    "mission_started", "mission_updated", "mission_completed", "approval_resolved", "circuit_breaker",
                    "merge_completed", "preview_ready", "preview_stopped"}
ALL_EVENT_TYPES = {
    cls.model_fields["type"].default for cls in get_args(get_args(Event)[0])
} - BUILD_MODE_TYPES


def types(steps: list[Step]) -> list[str]:
    return [s.type for s in steps]


def of_type(steps: list[Step], event_type: str) -> list[dict[str, Any]]:
    return [s.payload for s in steps if s.type == event_type]


@pytest.fixture(params=["waterfall", "agile"])
def script(request: pytest.FixtureRequest) -> list[Step]:
    return (waterfall_script if request.param == "waterfall" else agile_script)(TASK, seed=1)


# --- properties shared by both modes ----------------------------------------


def test_every_step_is_a_valid_event(script: list[Step]) -> None:
    for seq, step in enumerate(script, start=1):
        build_event("r", seq, step.type, step.payload)  # raises if invalid


def test_starts_and_ends_correctly(script: list[Step]) -> None:
    assert script[0].type == "run_started"
    assert script[-1].type == "run_completed"
    assert types(script).count("run_started") == 1
    assert types(script).count("run_completed") == 1


def test_timings_are_realistic(script: list[Step]) -> None:
    assert all(0 <= s.delay_s <= 10 for s in script)
    total = sum(s.delay_s for s in script)
    assert 90 < total < 600, total  # a few minutes at 1x


def test_bugs_found_before_fixed_and_all_fixed(script: list[Step]) -> None:
    found: set[str] = set()
    fixed: set[str] = set()
    for step in script:
        if step.type == "bug_found":
            found.add(step.payload["id"])
        elif step.type == "bug_fixed":
            assert step.payload["id"] in found, "fixed a bug that was never found"
            fixed.add(step.payload["id"])
    assert found == fixed


def test_every_tool_call_gets_a_result(script: list[Step]) -> None:
    pending: dict[str, str] = {}
    for step in script:
        if step.type == "tool_call":
            assert step.payload["agent"] not in pending, "agent started a second tool call"
            pending[step.payload["agent"]] = step.payload["tool"]
        elif step.type == "tool_result":
            assert pending.pop(step.payload["agent"]) == step.payload["tool"]
    assert not pending


def test_tests_result_follows_run_tests(script: list[Step]) -> None:
    for i, step in enumerate(script):
        if step.type == "tests_result":
            prev = script[i - 1]
            assert prev.type == "agent_status" and script[i - 2].type == "tool_result"
            assert script[i - 2].payload["tool"] == "run_tests"


def test_llm_call_counter_increases(script: list[Step]) -> None:
    calls = [p["metrics"]["llm_calls"] for p in of_type(script, "metrics_update")]
    assert calls == sorted(calls) and calls[-1] > 5


def test_all_agents_end_done(script: list[Step]) -> None:
    last: dict[str, str] = {}
    for p in of_type(script, "agent_status"):
        last[p["agent"]] = p["status"]
    assert last == {a: "done" for a in AGENTS}


def test_seed_makes_it_deterministic() -> None:
    assert waterfall_script(TASK, seed=3) == waterfall_script(TASK, seed=3)
    assert agile_script(TASK, seed=3) == agile_script(TASK, seed=3)


# --- Waterfall ---------------------------------------------------------------


def test_waterfall_phases_in_order_with_fix_rounds() -> None:
    steps = waterfall_script(TASK, seed=1)
    phases = [p["phase"] for p in of_type(steps, "phase_changed")]
    first_seen = list(dict.fromkeys(phases))
    assert first_seen == list(WATERFALL_PHASES)
    # Fix rounds bounce between implementation and testing before review.
    assert phases.count("implementation") >= 2
    assert phases[-1] == "review"
    assert phases.index("review") == len(phases) - 1


def test_waterfall_bugs_go_back_to_developer() -> None:
    steps = waterfall_script(TASK, seed=1)
    assert len(of_type(steps, "bug_found")) >= 2
    first_bug = types(steps).index("bug_found")
    # After the first bug, the Developer floor becomes active again.
    later_phases = [s.payload["phase"] for s in steps[first_bug:] if s.type == "phase_changed"]
    assert later_phases[0] == "implementation"
    final = of_type(steps, "run_completed")[0]["metrics"]
    assert final["fix_rounds"] >= 1 and final["bugs_open"] == 0
    assert of_type(steps, "review_verdict")


# --- Agile -------------------------------------------------------------------


def test_agile_uses_every_event_type() -> None:
    assert set(types(agile_script(TASK, seed=1))) == ALL_EVENT_TYPES


def test_both_modes_together_cover_every_event_type() -> None:
    used = set(types(waterfall_script(TASK, 1))) | set(types(agile_script(TASK, 1)))
    assert used == ALL_EVENT_TYPES


def test_agile_sprint_structure() -> None:
    steps = agile_script(TASK, seed=1)
    backlog_sizes = {len(p["items"]) for p in of_type(steps, "backlog_updated")}
    assert backlog_sizes == {len(BACKLOG)} and 5 <= len(BACKLOG) <= 6

    started = [p["sprint"] for p in of_type(steps, "sprint_started")]
    ended = [p["sprint"] for p in of_type(steps, "sprint_ended")]
    assert started == ended == [1, 2, 3]

    # Within each sprint: a stand-up and at least one bug.
    sprint: int | None = None
    per_sprint: Counter[tuple[int, str]] = Counter()
    for step in steps:
        if step.type == "sprint_started":
            sprint = step.payload["sprint"]
        elif step.type == "sprint_ended":
            sprint = None
        elif sprint is not None:
            per_sprint[(sprint, step.type)] += 1
    for n in (1, 2, 3):
        assert per_sprint[(n, "standup")] == 1
        assert per_sprint[(n, "bug_found")] >= 1
        assert per_sprint[(n, "review_verdict")] == 1
    assert len(of_type(steps, "approval_request")) == 1


def test_agile_backlog_items_move_and_finish_done() -> None:
    steps = agile_script(TASK, seed=1)
    snapshots = [{i["id"]: i["status"] for i in p["items"]} for p in of_type(steps, "backlog_updated")]
    assert set(snapshots[0].values()) == {"todo"}
    assert any("doing" in s.values() for s in snapshots)
    assert set(snapshots[-1].values()) == {"done"}
