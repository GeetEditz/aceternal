"""Database engine and session helpers."""

from collections.abc import Iterator
from typing import Any

from sqlalchemy import Engine, event
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings

_engine: Engine | None = None


def make_engine(url: str) -> Engine:
    engine = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn: Any, _: Any) -> None:
        # WAL + NORMAL sync: every event is its own commit, so this keeps
        # per-event writes fast enough for 20x playback.
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.close()

    return engine


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = make_engine(get_settings().database_url)
    return _engine


def set_engine(engine: Engine) -> None:
    """Swap the engine (used by tests to point at a temporary database)."""
    global _engine
    _engine = engine


def init_db() -> None:
    from app import models  # noqa: F401  (registers tables on SQLModel.metadata)

    from app.migrations import (
        add_missing_columns,
        migrate_legacy_build_events,
        migrate_task_statuses,
        number_tasks,
        pause_interrupted_missions,
    )

    engine = get_engine()
    SQLModel.metadata.create_all(engine)
    add_missing_columns(engine)
    migrate_legacy_build_events(engine)
    migrate_task_statuses(engine)
    number_tasks(engine)
    pause_interrupted_missions(engine)


def get_session() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session
