"""Typed event stream: backend -> frontend (Section 8).

Every event has the same envelope (`run_id`, `seq`, `timestamp`, `type`, `payload`)
and a payload whose shape depends on `type`. The union is *discriminated* on
`type`, so Pydantic picks the right payload model when parsing.

This file is the contract with the 3D office. `frontend/src/types/events.ts`
MUST mirror it exactly; the office is driven only by these events.
"""

import asyncio
import json
from collections import defaultdict
from datetime import datetime, timezone
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, TypeAdapter, model_validator
from sqlmodel import Session, col, func, select

from app.db import get_engine
from app.models import EventRecord

# ---------------------------------------------------------------------------
# Shared vocabulary
# ---------------------------------------------------------------------------

# The five Experiment Mode roles; Build Mode adds Ace, the lead.
AgentRole = Literal["analyst", "architect", "developer", "tester", "reviewer"]
TeamRole = Literal["ace", "analyst", "architect", "developer", "tester", "reviewer"]
ProcessMode = Literal["waterfall", "agile"]
AgentStatus = Literal["idle", "thinking", "tool", "blocked", "done"]
BacklogStatus = Literal["todo", "doing", "done"]
Verdict = Literal["approve", "reject"]
RunOutcome = Literal["success", "failed", "stopped"]


class _Model(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class AgentRef(_Model):
    """Who an event is about. Any number of agents, several with the same role.

    `id` is stable for the agent's lifetime; `name` is what the office shows.
    """

    id: str
    role: TeamRole
    name: str


def _upgrade_legacy_agent(value: Any) -> Any:
    # Runs recorded before AgentRef stored only a role string ("developer").
    # Those runs had exactly one agent per role, so the role is a stable id.
    if isinstance(value, str):
        return {"id": value, "role": value, "name": value.capitalize()}
    return value


def _upgrade_legacy_recipient(value: Any) -> Any:
    return value if value in ("team", "manager") else _upgrade_legacy_agent(value)


AgentField = Annotated[AgentRef, BeforeValidator(_upgrade_legacy_agent)]
# A message can go to one agent, the whole team (e.g. stand-up), or the human manager.
Recipient = Annotated[Union[AgentRef, Literal["team", "manager"]], BeforeValidator(_upgrade_legacy_recipient)]


# ---------------------------------------------------------------------------
# Payloads
# ---------------------------------------------------------------------------


class RunStartedPayload(_Model):
    task: str
    mode: ProcessMode


class AgentStatusPayload(_Model):
    agent: AgentField
    status: AgentStatus


class AttachmentRef(_Model):
    """An image sent with a message; the file is served at /api/attachments/<id>."""

    id: str
    name: str
    media_type: str
    width: int
    height: int


class AgentMessagePayload(_Model):
    # `from` is a Python keyword, so the field is `from_` but serialised as "from".
    from_: AgentField = Field(alias="from")
    to: Recipient
    summary: str
    full_text: str
    attachments: list[AttachmentRef] = []


class PhaseChangedPayload(_Model):
    phase: str


class SprintPayload(_Model):
    sprint: int
    backlog_items: list[str]


class StandupEntry(_Model):
    agent: AgentField
    update: str


class StandupPayload(_Model):
    updates: list[StandupEntry]


class BacklogItem(_Model):
    id: str
    title: str
    status: BacklogStatus
    priority: int = 0


class BacklogUpdatedPayload(_Model):
    items: list[BacklogItem]


class ToolCallPayload(_Model):
    agent: AgentField
    tool: str
    args_summary: str


class ToolResultPayload(_Model):
    agent: AgentField
    tool: str
    result_summary: str


class FileChangedPayload(_Model):
    path: str
    agent: AgentField
    commit: str
    additions: int
    deletions: int


class TestsResultPayload(_Model):
    passed: int
    failed: int
    coverage: float | None


class BugFoundPayload(_Model):
    id: str
    description: str
    test_name: str


class BugFixedPayload(_Model):
    id: str


class ReviewVerdictPayload(_Model):
    verdict: Verdict
    reasons: list[str]


class ApprovalRequestPayload(_Model):
    agent: AgentField
    action: str
    reason: str


class MetricsSnapshot(_Model):
    """Live numbers for the scoreboard/HUD. All optional: fill what you know."""

    tests_passed: int | None = None
    tests_failed: int | None = None
    coverage: float | None = None
    quality_score: float | None = None
    bugs_open: int | None = None
    fix_rounds: int | None = None
    sprint: int | None = None
    llm_calls: int | None = None
    elapsed_s: float | None = None


class MetricsUpdatePayload(_Model):
    metrics: MetricsSnapshot


class RunCompletedPayload(_Model):
    metrics: MetricsSnapshot
    outcome: RunOutcome


# --- Build Mode (Section 14.9: new types only, existing ones unchanged) ------

Engine = Literal["claude", "ollama"]
SessionEntryKind = Literal[
    "user",            # message sent to the agent (by the manager)
    "turn_started",
    "text",            # assistant text
    "thinking",
    "tool_use",
    "tool_result",
    "turn_completed",  # data: cost_usd, num_turns, duration_ms, usage
    "error",
    "system",
]


def _upgrade_legacy_agent_id(data: Any) -> Any:
    """H1 build events stored `agent_id` (+ name/role on agent_hired) instead of `agent`.

    `migrate_legacy_build_events` rewrites stored rows on startup; this keeps any
    row it could not resolve readable instead of breaking replay.
    """
    if isinstance(data, dict) and "agent_id" in data and "agent" not in data:
        data = dict(data)
        agent_id = data.pop("agent_id")
        data["agent"] = {"id": agent_id, "role": data.pop("role", "ace"), "name": data.pop("name", "Agent")}
    return data


class AgentHiredPayload(_Model):
    agent: AgentRef
    engine: Engine
    model: str

    _legacy = model_validator(mode="before")(_upgrade_legacy_agent_id)


class AgentRemovedPayload(_Model):
    agent: AgentRef


def _three_columns(value: Any) -> Any:
    # Early boards had five columns; old events still replay into three.
    return {"backlog": "todo", "in_progress": "doing", "review": "doing"}.get(value, value)


TaskStatus = Annotated[Literal["todo", "doing", "done"], BeforeValidator(_three_columns)]


class TaskView(_Model):
    id: str
    title: str
    description: str
    status: TaskStatus
    assignee: AgentRef | None
    depends_on: list[str]
    order: float


class TaskPayload(_Model):
    task: TaskView


class TaskDeletedPayload(_Model):
    id: str


MissionProcess = Literal["free", "agile", "waterfall"]
MissionStatus = Literal["running", "paused", "wrapping_up", "completed", "stopped"]
MissionOutcome = Literal["success", "budget", "stalled", "stopped", "failed"]


class MissionBrief(_Model):
    agent: AgentRef
    instructions: str
    attachments: list[AttachmentRef] = []


class MissionView(_Model):
    """A team mission (H2): one shared goal, a brief per agent, a process model."""

    id: str
    goal: str
    process: MissionProcess
    status: MissionStatus
    outcome: MissionOutcome | None = None
    briefs: list[MissionBrief]
    turns_used: int
    turn_budget: int
    summary: str | None = None
    attachments: list[AttachmentRef] = []  # images attached to the goal


class MissionPayload(_Model):
    mission: MissionView


class SessionEntryPayload(_Model):
    """One line of an agent's live session view (rendered like a terminal)."""

    agent: AgentRef
    kind: SessionEntryKind
    text: str
    tool: str | None = None
    tool_use_id: str | None = None
    is_error: bool = False
    data: dict[str, Any] | None = None

    _legacy = model_validator(mode="before")(_upgrade_legacy_agent_id)


# ---------------------------------------------------------------------------
# Envelopes (one class per event type -> discriminated union)
# ---------------------------------------------------------------------------


class _Envelope(_Model):
    run_id: str
    seq: int
    timestamp: datetime


class RunStartedEvent(_Envelope):
    type: Literal["run_started"] = "run_started"
    payload: RunStartedPayload


class AgentStatusEvent(_Envelope):
    type: Literal["agent_status"] = "agent_status"
    payload: AgentStatusPayload


class AgentMessageEvent(_Envelope):
    type: Literal["agent_message"] = "agent_message"
    payload: AgentMessagePayload


class PhaseChangedEvent(_Envelope):
    type: Literal["phase_changed"] = "phase_changed"
    payload: PhaseChangedPayload


class SprintStartedEvent(_Envelope):
    type: Literal["sprint_started"] = "sprint_started"
    payload: SprintPayload


class SprintEndedEvent(_Envelope):
    type: Literal["sprint_ended"] = "sprint_ended"
    payload: SprintPayload


class StandupEvent(_Envelope):
    type: Literal["standup"] = "standup"
    payload: StandupPayload


class BacklogUpdatedEvent(_Envelope):
    type: Literal["backlog_updated"] = "backlog_updated"
    payload: BacklogUpdatedPayload


class ToolCallEvent(_Envelope):
    type: Literal["tool_call"] = "tool_call"
    payload: ToolCallPayload


class ToolResultEvent(_Envelope):
    type: Literal["tool_result"] = "tool_result"
    payload: ToolResultPayload


class FileChangedEvent(_Envelope):
    type: Literal["file_changed"] = "file_changed"
    payload: FileChangedPayload


class TestsResultEvent(_Envelope):
    type: Literal["tests_result"] = "tests_result"
    payload: TestsResultPayload


class BugFoundEvent(_Envelope):
    type: Literal["bug_found"] = "bug_found"
    payload: BugFoundPayload


class BugFixedEvent(_Envelope):
    type: Literal["bug_fixed"] = "bug_fixed"
    payload: BugFixedPayload


class ReviewVerdictEvent(_Envelope):
    type: Literal["review_verdict"] = "review_verdict"
    payload: ReviewVerdictPayload


class ApprovalRequestEvent(_Envelope):
    type: Literal["approval_request"] = "approval_request"
    payload: ApprovalRequestPayload


class MetricsUpdateEvent(_Envelope):
    type: Literal["metrics_update"] = "metrics_update"
    payload: MetricsUpdatePayload


class RunCompletedEvent(_Envelope):
    type: Literal["run_completed"] = "run_completed"
    payload: RunCompletedPayload


class AgentHiredEvent(_Envelope):
    type: Literal["agent_hired"] = "agent_hired"
    payload: AgentHiredPayload


class AgentRemovedEvent(_Envelope):
    type: Literal["agent_removed"] = "agent_removed"
    payload: AgentRemovedPayload


class TaskCreatedEvent(_Envelope):
    type: Literal["task_created"] = "task_created"
    payload: TaskPayload


class TaskUpdatedEvent(_Envelope):
    type: Literal["task_updated"] = "task_updated"
    payload: TaskPayload


class TaskDeletedEvent(_Envelope):
    type: Literal["task_deleted"] = "task_deleted"
    payload: TaskDeletedPayload


class SessionEntryEvent(_Envelope):
    type: Literal["session_entry"] = "session_entry"
    payload: SessionEntryPayload


class ApprovalResolvedPayload(_Model):
    agent: AgentRef
    action: str
    decision: Literal["approved", "denied", "always", "timeout"]


class ApprovalResolvedEvent(_Envelope):
    type: Literal["approval_resolved"] = "approval_resolved"
    payload: ApprovalResolvedPayload


class CircuitBreakerPayload(_Model):
    """An agent looped or kept failing: steered, paused or stopped (or released by the manager)."""

    agent: AgentRef
    level: Literal["steer", "pause", "stop", "released"]
    reason: str


class MergeCompletedPayload(_Model):
    """A finished task's branch merged into main (or not: conflicts go back to its author)."""

    task_id: str
    ref: str
    branch: str
    agent: AgentRef | None
    ok: bool
    conflicts: list[str] = []
    detail: str = ""


class MergeCompletedEvent(_Envelope):
    type: Literal["merge_completed"] = "merge_completed"
    payload: MergeCompletedPayload


class PreviewReadyPayload(_Model):
    agent: AgentRef
    url: str
    command: str


class PreviewStoppedPayload(_Model):
    agent: AgentRef
    url: str
    reason: str


class PreviewReadyEvent(_Envelope):
    type: Literal["preview_ready"] = "preview_ready"
    payload: PreviewReadyPayload


class PreviewStoppedEvent(_Envelope):
    type: Literal["preview_stopped"] = "preview_stopped"
    payload: PreviewStoppedPayload


class CircuitBreakerEvent(_Envelope):
    type: Literal["circuit_breaker"] = "circuit_breaker"
    payload: CircuitBreakerPayload


class MissionStartedEvent(_Envelope):
    type: Literal["mission_started"] = "mission_started"
    payload: MissionPayload


class MissionUpdatedEvent(_Envelope):
    type: Literal["mission_updated"] = "mission_updated"
    payload: MissionPayload


class MissionCompletedEvent(_Envelope):
    type: Literal["mission_completed"] = "mission_completed"
    payload: MissionPayload


Event = Annotated[
    Union[
        RunStartedEvent,
        AgentStatusEvent,
        AgentMessageEvent,
        PhaseChangedEvent,
        SprintStartedEvent,
        SprintEndedEvent,
        StandupEvent,
        BacklogUpdatedEvent,
        ToolCallEvent,
        ToolResultEvent,
        FileChangedEvent,
        TestsResultEvent,
        BugFoundEvent,
        BugFixedEvent,
        ReviewVerdictEvent,
        ApprovalRequestEvent,
        MetricsUpdateEvent,
        RunCompletedEvent,
        AgentHiredEvent,
        AgentRemovedEvent,
        TaskCreatedEvent,
        TaskUpdatedEvent,
        TaskDeletedEvent,
        SessionEntryEvent,
        MissionStartedEvent,
        MissionUpdatedEvent,
        MissionCompletedEvent,
        ApprovalResolvedEvent,
        CircuitBreakerEvent,
        MergeCompletedEvent,
        PreviewReadyEvent,
        PreviewStoppedEvent,
    ],
    Field(discriminator="type"),
]

EventAdapter: TypeAdapter[Event] = TypeAdapter(Event)

EventType = str  # one of the `type` literals above


def build_event(run_id: str, seq: int, event_type: EventType, payload: dict[str, Any]) -> Event:
    """Validate a raw payload and wrap it in a typed envelope."""
    return EventAdapter.validate_python(
        {
            "run_id": run_id,
            "seq": seq,
            "timestamp": datetime.now(timezone.utc),
            "type": event_type,
            "payload": payload,
        }
    )


def event_to_json(event: Event) -> str:
    return EventAdapter.dump_json(event, by_alias=True).decode()


def event_from_record(record: EventRecord) -> Event:
    return EventAdapter.validate_python(
        {
            "run_id": record.run_id,
            "seq": record.seq,
            "timestamp": record.timestamp,
            "type": record.type,
            "payload": json.loads(record.payload_json),
        }
    )


# ---------------------------------------------------------------------------
# Broadcaster: persist every event, then fan it out to live subscribers
# ---------------------------------------------------------------------------


class EventBroadcaster:
    """Publish/subscribe hub (Observer pattern).

    Producers (agents, graphs, the fake run) call `emit`. The event is given the
    next sequence number for its run, stored in SQLite (so it can be replayed),
    and pushed to every WebSocket subscribed to that run.
    """

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[Event]]] = defaultdict(set)
        self._next_seq: dict[str, int] = {}
        self._lock = asyncio.Lock()

    def _load_next_seq(self, session: Session, run_id: str) -> int:
        max_seq = session.exec(
            select(func.max(EventRecord.seq)).where(EventRecord.run_id == run_id)
        ).one()
        return (max_seq or 0) + 1

    async def emit(self, run_id: str, event_type: EventType, payload: dict[str, Any]) -> Event:
        async with self._lock:
            with Session(get_engine()) as session:
                if run_id not in self._next_seq:
                    self._next_seq[run_id] = self._load_next_seq(session, run_id)
                seq = self._next_seq[run_id]
                event = build_event(run_id, seq, event_type, payload)
                session.add(
                    EventRecord(
                        run_id=run_id,
                        seq=seq,
                        type=event.type,
                        timestamp=event.timestamp,
                        payload_json=event.payload.model_dump_json(by_alias=True),
                    )
                )
                session.commit()
                self._next_seq[run_id] = seq + 1

        for queue in list(self._subscribers[run_id]):
            queue.put_nowait(event)
        return event

    def emit_live(self, run_id: str, frame: dict[str, Any]) -> None:
        """A live-only frame (e.g. text streaming in): sent to open sockets, never stored or replayed."""
        for queue in list(self._subscribers[run_id]):
            queue.put_nowait(frame)  # type: ignore[arg-type]

    def subscribe(self, run_id: str) -> asyncio.Queue[Event]:
        queue: asyncio.Queue[Event] = asyncio.Queue()
        self._subscribers[run_id].add(queue)
        return queue

    def unsubscribe(self, run_id: str, queue: asyncio.Queue[Event]) -> None:
        self._subscribers[run_id].discard(queue)

    @staticmethod
    def history(run_id: str) -> list[Event]:
        with Session(get_engine()) as session:
            records = session.exec(
                select(EventRecord)
                .where(EventRecord.run_id == run_id)
                .order_by(col(EventRecord.seq))
            ).all()
            return [event_from_record(r) for r in records]


broadcaster = EventBroadcaster()
