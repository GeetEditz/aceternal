"""Tiny, idempotent schema/data migrations run at startup (no Alembic needed yet).

SQLModel's create_all creates missing tables but never alters existing ones, so
new columns on existing tables are added here.
"""

import json

from sqlalchemy import Engine, inspect, text
from sqlmodel import Session, col, select

from app.models import Agent, EventRecord, Task

# (table, column, SQL type + default)
ADDED_COLUMNS = [
    ("agent", "removed_at", "DATETIME"),
    ("task", "number", "INTEGER NOT NULL DEFAULT 0"),
    ("task", "mission_id", "VARCHAR"),
    ("mission", "attachments_json", "VARCHAR NOT NULL DEFAULT '[]'"),
    ("inboxmessage", "attachments_json", "VARCHAR NOT NULL DEFAULT '[]'"),
    ("agent", "workdir", "VARCHAR NOT NULL DEFAULT ''"),
    ("task", "branch", "VARCHAR"),
]


def add_missing_columns(engine: Engine) -> None:
    insp = inspect(engine)
    with engine.begin() as conn:
        for table, column, ddl in ADDED_COLUMNS:
            if table in insp.get_table_names() and column not in {c["name"] for c in insp.get_columns(table)}:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def number_tasks(engine: Engine) -> int:
    """Give tasks without a number (made before numbering) the next T<n> in creation order."""
    changed = 0
    with Session(engine) as session:
        tasks = session.exec(select(Task).order_by(col(Task.created_at))).all()
        top: dict[str, int] = {}
        for t in tasks:
            top[t.project_id] = max(top.get(t.project_id, 0), t.number)
        for t in tasks:
            if t.number == 0:
                top[t.project_id] += 1
                t.number = top[t.project_id]
                session.add(t)
                changed += 1
        session.commit()
    return changed


def pause_interrupted_missions(engine: Engine) -> int:
    """Missions that were running when the backend stopped wait for the manager to resume them."""
    from app.models import Mission

    changed = 0
    with Session(engine) as session:
        for m in session.exec(select(Mission).where(col(Mission.status).in_(["running", "wrapping_up"]))).all():
            m.status = "paused"
            session.add(m)
            changed += 1
        session.commit()
    return changed


def migrate_task_statuses(engine: Engine) -> int:
    """The board went from five columns to three: backlog -> todo, in_progress/review -> doing."""
    mapping = {"backlog": "todo", "in_progress": "doing", "review": "doing"}
    changed = 0
    with Session(engine) as session:
        for task in session.exec(select(Task).where(col(Task.status).in_(list(mapping)))).all():
            task.status = mapping[task.status]
            session.add(task)
            changed += 1
        session.commit()
    return changed


def migrate_legacy_build_events(engine: Engine) -> int:
    """Rewrite H1 build events that stored `agent_id` into the `agent: AgentRef` shape."""
    changed = 0
    with Session(engine) as session:
        agents = {a.id: a for a in session.exec(select(Agent)).all()}
        rows = session.exec(
            select(EventRecord).where(col(EventRecord.type).in_(["session_entry", "agent_hired"]))
        ).all()
        for row in rows:
            payload = json.loads(row.payload_json)
            if "agent_id" not in payload or "agent" in payload:
                continue
            agent = agents.get(payload["agent_id"])
            if agent is None:
                continue  # left to the validator fallback
            payload.pop("agent_id")
            payload.pop("name", None)
            payload.pop("role", None)
            payload["agent"] = {"id": agent.id, "role": agent.role, "name": agent.name}
            row.payload_json = json.dumps(payload)
            session.add(row)
            changed += 1
        session.commit()
    return changed
