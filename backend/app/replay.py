"""Playback: turn a list of steps into a live event stream, and replay recorded runs.

Fake runs and replays share one code path: both are a list of `Step`s played
through `broadcaster.emit`. The events therefore get fresh sequence numbers, are
stored like any other run, and reach the WebSocket in exactly the same form, so
the frontend cannot tell a replay from a live run (and makes no LLM calls).
"""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone

from sqlmodel import Session, col, select

from app.db import get_engine
from app.events import broadcaster
from app.fake_run import Step
from app.models import EventRecord, Run

# Longest pause a replay will reproduce (at 1x). Real runs have long silent
# stretches while the model thinks; capping them keeps demo videos watchable.
MAX_REPLAY_GAP_S = 8.0

# Indirection so tests can make playback instant (with a virtual clock).
_sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
_clock: Callable[[], float] = time.monotonic


async def play(run_id: str, steps: list[Step], speed: float) -> None:
    # Each event is scheduled against an absolute deadline (not "sleep after the
    # previous one"), so sleep overshoot and DB write time never accumulate and
    # the recorded timestamps stay true to the script's pacing.
    start = _clock()
    due = 0.0
    for step in steps:
        due += step.delay_s / speed
        wait = start + due - _clock()
        if wait >= 0.001:
            await _sleep(wait)
        await broadcaster.emit(run_id, step.type, step.payload)


def _set_status(run_id: str, status: str) -> None:
    with Session(get_engine()) as session:
        run = session.get(Run, run_id)
        if run is None:
            return
        run.status = status
        if status != "running":
            run.finished_at = datetime.now(timezone.utc)
        session.add(run)
        session.commit()


async def run_playback(run_id: str, steps: list[Step], speed: float) -> None:
    """Play a script for a run and keep the run's status up to date."""
    _set_status(run_id, "running")
    try:
        await play(run_id, steps, speed)
    except asyncio.CancelledError:
        _set_status(run_id, "stopped")
        raise
    except Exception:
        _set_status(run_id, "failed")
        raise
    _set_status(run_id, "completed")


def steps_from_history(source: Run, max_gap_s: float = MAX_REPLAY_GAP_S) -> list[Step]:
    """Rebuild a script from a stored run, restoring its original 1x timing."""
    with Session(get_engine()) as session:
        records = session.exec(
            select(EventRecord).where(EventRecord.run_id == source.id).order_by(col(EventRecord.seq))
        ).all()

    steps: list[Step] = []
    prev: datetime | None = None
    for rec in records:
        gap = 0.0 if prev is None else (rec.timestamp - prev).total_seconds() * source.speed
        prev = rec.timestamp
        steps.append(Step(round(min(max(gap, 0.0), max_gap_s), 3), rec.type, json.loads(rec.payload_json)))
    return steps
