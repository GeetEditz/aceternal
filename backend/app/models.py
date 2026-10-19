"""SQLite tables (SQLModel).

- `Run`:         one execution of the AI team on a task, in one process model.
- `EventRecord`: every event the run emitted, in order. This is the single source
                 of truth for replay mode: the 3D office can be rebuilt from it.
- `RunMetrics`:  the measurements used to compare Waterfall vs Agile (Section 10).
"""

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel, UniqueConstraint


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Run(SQLModel, table=True):
    id: str = Field(primary_key=True)
    task: str
    mode: str  # "waterfall" | "agile"
    benchmark: str | None = None
    engine: str = "claude"
    model: str | None = None
    status: str = "created"  # created | running | completed | failed | stopped
    kind: str = "live"  # live (real agents) | fake (scripted) | replay
    # Playback speed the run was emitted at (fake runs / replays). Replay divides
    # recorded gaps back by this, so a 5x run replayed at 1x plays at true pace.
    speed: float = 1.0
    replay_of: str | None = Field(default=None, foreign_key="run.id")
    race_id: str | None = Field(default=None, index=True)  # pairs the two runs of a Race
    created_at: datetime = Field(default_factory=utcnow)
    finished_at: datetime | None = None


class EventRecord(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("run_id", "seq"),)

    id: int | None = Field(default=None, primary_key=True)
    run_id: str = Field(foreign_key="run.id", index=True)
    seq: int
    type: str
    timestamp: datetime
    payload_json: str  # the validated payload, serialised as JSON


class RunMetrics(SQLModel, table=True):
    run_id: str = Field(foreign_key="run.id", primary_key=True)
    total_time_s: float | None = None
    claude_runs: int = 0
    turns: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    tests_total: int = 0
    tests_passed: int = 0
    coverage_pct: float | None = None
    pylint_score: float | None = None
    avg_complexity: float | None = None
    bugs_found: int = 0
    bugs_fixed: int = 0
    fix_rounds: int = 0
    sprints_used: int = 0
    reviewer_outcome: str | None = None  # "approve" | "reject"
    requirement_completion_pct: float | None = None


# ---------------------------------------------------------------------------
# Build Mode (Section 14)
# ---------------------------------------------------------------------------


class Project(SQLModel, table=True):
    """A real project folder the team works on. One is open at a time in the office."""

    id: str = Field(primary_key=True)
    name: str
    path: str = Field(unique=True)
    # The project's event channel: a long-lived Run of kind "build", so history,
    # WebSocket streaming and replay work exactly as for any other run.
    run_id: str = Field(foreign_key="run.id")
    created_at: datetime = Field(default_factory=utcnow)
    last_opened_at: datetime = Field(default_factory=utcnow)


class Agent(SQLModel, table=True):
    """A Build Mode agent = one long-lived Claude Code session."""

    id: str = Field(primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    name: str
    role: str  # ace | analyst | architect | developer | tester | reviewer
    engine: str = "claude"  # claude | ollama
    model: str
    # We choose the session UUID ourselves: the first turn passes --session-id,
    # later turns (also after a backend restart) pass --resume.
    session_id: str
    session_started: bool = False
    # Its own git worktree, relative to the project folder ("" = the project folder itself).
    workdir: str = ""
    status: str = "idle"  # idle | working | error
    turns: int = 0
    cost_usd: float = 0.0
    created_at: datetime = Field(default_factory=utcnow)
    # Fired agents are kept (soft delete) so old events still have a name to show.
    removed_at: datetime | None = None

    def ref(self) -> dict[str, str]:
        """The AgentRef used in every event about this agent."""
        return {"id": self.id, "role": self.role, "name": self.name}


class AppSetting(SQLModel, table=True):
    """Small key/value store for app-wide choices (e.g. the engine picked at first run)."""

    key: str = Field(primary_key=True)
    value_json: str
    updated_at: datetime = Field(default_factory=utcnow)


class Task(SQLModel, table=True):
    """A card on the project's task board (Section 14.4)."""

    id: str = Field(primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    title: str
    description: str = ""
    status: str = "todo"  # todo | doing | done
    assignee_id: str | None = Field(default=None, foreign_key="agent.id")
    depends_on_json: str = "[]"  # list of task ids
    order: float = 0.0  # position within its column
    created_by: str = "manager"  # "manager" or an agent id
    # Short per-project number: agents and people call this task "T<number>".
    number: int = 0
    # The git branch the work was done on (aceternal/<agent>/T<n>), once started in a worktree.
    branch: str | None = None
    mission_id: str | None = Field(default=None, foreign_key="mission.id", index=True)
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)


class TaskLog(SQLModel, table=True):
    """One line of a task's history: created, moved, (re)assigned, a note, a review request."""

    id: int | None = Field(default=None, primary_key=True)
    task_id: str = Field(index=True)
    actor: str  # "manager" or an agent id
    action: str  # created | status | assigned | edited | note | review_requested
    detail: str = ""
    created_at: datetime = Field(default_factory=utcnow)


class Mission(SQLModel, table=True):
    """A goal the whole team works on: one brief per agent, a process model, a turn budget."""

    id: str = Field(primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    goal: str
    process: str  # free | agile | waterfall
    # running | paused | wrapping_up (Ace writes the final summary) | completed | stopped
    status: str = "running"
    outcome: str | None = None  # success | budget | stalled | stopped | failed
    briefs_json: str = "[]"  # [{agent_id, instructions, attachments: [ids]}]
    attachments_json: str = "[]"  # images attached to the goal (attachment ids)
    turn_budget: int = 60
    turns_used: int = 0
    approved: bool = False
    summary: str | None = None
    created_at: datetime = Field(default_factory=utcnow)
    finished_at: datetime | None = None


class InboxMessage(SQLModel, table=True):
    """Mail for an agent, delivered at the start of its next turn (or via read_inbox)."""

    id: int | None = Field(default=None, primary_key=True)
    project_id: str = Field(index=True)
    mission_id: str | None = None
    recipient_id: str = Field(index=True)  # agent id
    sender: str  # "manager", "system" or an agent id
    # message (from someone) | broadcast (to the whole team) | brief (mission brief)
    # | notice (from the orchestrator) | wrapup (asks the lead for the final summary)
    kind: str = "message"
    text: str
    attachments_json: str = "[]"  # attachment ids sent with the message
    created_at: datetime = Field(default_factory=utcnow)
    read_at: datetime | None = None


class Attachment(SQLModel, table=True):
    """An image attached to a prompt; the file is <project>/.aceternal/attachments/<id>.<ext>."""

    id: str = Field(primary_key=True)
    project_id: str = Field(foreign_key="project.id", index=True)
    name: str  # original file name
    media_type: str  # image/png | image/jpeg | image/webp | image/gif
    ext: str
    size: int
    width: int
    height: int
    created_by: str = "manager"  # or an agent id
    created_at: datetime = Field(default_factory=utcnow)
