"""Agent supervisor: runs each Build Mode agent's turns, one at a time per agent.

Messages sent to an agent while it is busy wait in its inbox and are delivered
together in its next turn. A global semaphore caps how many agents run at once
(Section 14.3). Every step of a turn is emitted as a `session_entry` event on
the project's channel, which powers the live session view and is stored for
history and replay.
"""

import asyncio
from collections import defaultdict
from pathlib import Path
from typing import Any

from sqlmodel import Session

from app.claude_runner import Entry, TurnResult, TurnSpec, find_claude, run_turn
from app.config import get_settings
from app.db import get_engine
from app.events import broadcaster
from app.models import Agent, Project

PROMPTS_DIR = Path(__file__).resolve().parents[1] / "agents" / "prompts" / "build"


def system_prompt_for(agent: Agent, project: Project) -> str:
    path = PROMPTS_DIR / f"{agent.role}.md"
    if not path.exists():
        path = PROMPTS_DIR / "agent.md"
    template = path.read_text(encoding="utf-8")
    return template.format(name=agent.name, role=agent.role, project=project.name)


class AgentSupervisor:
    def __init__(self, claude_cmd: list[str] | None = None) -> None:
        # `claude_cmd` overrides the CLI executable (tests use a fake one).
        self._claude_cmd = claude_cmd
        self._inbox: dict[str, list[str]] = defaultdict(list)
        self._workers: dict[str, asyncio.Task[None]] = {}
        self._cancel: dict[str, asyncio.Event] = {}
        self._slots = asyncio.Semaphore(get_settings().max_concurrent_agents)

    # -- public API ---------------------------------------------------------

    async def send(self, agent_id: str, text: str) -> None:
        agent, project = self._load(agent_id)
        await self._emit(project, agent.id, {"kind": "user", "text": text})
        self._inbox[agent_id].append(text)
        worker = self._workers.get(agent_id)
        if worker is None or worker.done():
            self._workers[agent_id] = asyncio.create_task(self._work(agent_id))

    def stop(self, agent_id: str) -> bool:
        """Stop the running turn (and drop queued messages). Returns False if idle."""
        self._inbox.pop(agent_id, None)
        event = self._cancel.get(agent_id)
        if event is None:
            return False
        event.set()
        return True

    def is_busy(self, agent_id: str) -> bool:
        worker = self._workers.get(agent_id)
        return worker is not None and not worker.done()

    async def shutdown(self) -> None:
        for event in self._cancel.values():
            event.set()
        await asyncio.gather(*self._workers.values(), return_exceptions=True)

    # -- internals ----------------------------------------------------------

    @staticmethod
    def _load(agent_id: str) -> tuple[Agent, Project]:
        with Session(get_engine()) as session:
            agent = session.get(Agent, agent_id)
            if agent is None:
                raise KeyError(agent_id)
            project = session.get(Project, agent.project_id)
            assert project is not None
            return agent, project

    @staticmethod
    def _save(agent_id: str, **fields: Any) -> None:
        with Session(get_engine()) as session:
            agent = session.get(Agent, agent_id)
            if agent is None:
                return
            for key, value in fields.items():
                setattr(agent, key, value)
            session.add(agent)
            session.commit()

    @staticmethod
    async def _emit(project: Project, agent_id: str, entry: Entry) -> None:
        await broadcaster.emit(project.run_id, "session_entry", {"agent_id": agent_id, **entry})

    async def _work(self, agent_id: str) -> None:
        while self._inbox.get(agent_id):
            messages = self._inbox.pop(agent_id)
            prompt = messages[0] if len(messages) == 1 else "\n\n".join(
                f"Message {i} from the manager:\n{m}" for i, m in enumerate(messages, start=1)
            )
            async with self._slots:
                await self._turn(agent_id, prompt)

    async def _turn(self, agent_id: str, prompt: str) -> None:
        settings = get_settings()
        agent, project = self._load(agent_id)
        cancel = asyncio.Event()
        self._cancel[agent_id] = cancel
        self._save(agent_id, status="working")
        await self._emit(project, agent_id, {
            "kind": "turn_started",
            "text": "resuming session" if agent.session_started else "starting new session",
        })

        claude_bin = find_claude(settings.claude_bin)
        claude_cmd = self._claude_cmd or ([claude_bin] if claude_bin else None)
        if claude_cmd is None:
            result = TurnResult(ok=False, error="Claude Code CLI not found on PATH")
        else:
            spec = TurnSpec(
                prompt=prompt,
                cwd=Path(project.path),
                session_id=agent.session_id,
                resume=agent.session_started,
                model=agent.model,
                engine="ollama" if agent.engine == "ollama" else "claude",
                append_system_prompt=system_prompt_for(agent, project),
                timeout_s=settings.agent_turn_timeout_s,
                ollama_base_url=settings.ollama_base_url,
            )
            started = False

            async def on_entry(entry: Entry) -> None:
                nonlocal started
                # The session exists on disk once Claude Code reports it is ready;
                # from then on every turn must --resume it, even if this one fails.
                if not started and entry["kind"] == "system" and entry["text"].startswith("session ready"):
                    started = True
                    if not agent.session_started:
                        self._save(agent_id, session_started=True)
                await self._emit(project, agent_id, entry)

            try:
                result = await run_turn(spec, on_entry, claude_cmd=claude_cmd, cancel=cancel)
            finally:
                self._cancel.pop(agent_id, None)

        agent, _ = self._load(agent_id)
        if result.ok:
            self._save(agent_id, status="idle", turns=agent.turns + 1, cost_usd=agent.cost_usd + result.cost_usd)
            await self._emit(project, agent_id, {
                "kind": "turn_completed", "text": result.text,
                "data": {"cost_usd": result.cost_usd, "num_turns": result.num_turns,
                         "duration_ms": result.duration_ms, "usage": result.usage},
            })
        else:
            self._save(agent_id, status="error")
            await self._emit(project, agent_id, {"kind": "error", "text": result.error or "turn failed",
                                                 "is_error": True})
