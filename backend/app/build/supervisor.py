"""Orchestrator: runs Build Mode agents' turns and coordinates missions (Section 14.3).

- Every agent has an inbox (SQLite, survives restarts). Mail from the manager,
  from teammates and notices from the orchestrator wait there and are
  delivered together at the start of the agent's next turn.
- Agents never start each other's processes: a message or a newly unblocked
  task *wakes* the recipient, i.e. starts its next `--resume` turn when it is
  idle (or right after its current turn).
- A semaphore caps how many agents run at once (default 3); the rest queue.
- Missions: the lead (Ace) gets the brief first and plans tasks; assigned,
  unblocked tasks wake their owner; when every task is Done the approver
  (Reviewer, else Ace) is asked for a final review; an approval, the turn
  budget or a stall makes Ace write the final summary, and the mission ends.

Every step of a turn is emitted as a `session_entry` event on the project's
channel (live session view, history, replay).
"""

import asyncio
import contextlib
import json
import logging
import secrets
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from sqlmodel import Session, col, select

from app.build import attachments as atts
from app.build import board, briefing, gitflow, ollama_mem, vision
from app.build.breaker import FAILED_TURNS, TurnWatch
from app.build.safety import allowed_tool_rules
from app.claude_runner import Entry, TurnResult, TurnSpec, find_claude, run_turn
from app.config import get_settings
from app.db import get_engine
from app.events import broadcaster
from app.models import Agent, Attachment, InboxMessage, Mission, Project, Task, utcnow

log = logging.getLogger(__name__)
PROMPTS_DIR = Path(__file__).resolve().parents[1] / "agents" / "prompts" / "build"

# Team mail waits this long before waking someone, so a burst (e.g. Ace
# creating several tasks) arrives as one turn instead of many.
WAKE_DELAY_S = 1.5
# Nobody working and no mail: nudge the lead this many times, then wrap up.
MAX_STALL_NUDGES = 2

TurnRunner = Callable[..., Awaitable[TurnResult]]


def _log_crash(task: "asyncio.Task[None]") -> None:
    if not task.cancelled() and task.exception() is not None:
        log.error("agent worker crashed", exc_info=task.exception())


def system_prompt_for(agent: Agent, project: Project) -> str:
    path = PROMPTS_DIR / f"{agent.role}.md"
    if not path.exists():
        path = PROMPTS_DIR / "agent.md"
    template = path.read_text(encoding="utf-8")
    return template.format(name=agent.name, role=agent.role, project=project.name)


def team_of(session: Session, project_id: str) -> list[Agent]:
    return list(session.exec(
        select(Agent).where(Agent.project_id == project_id, col(Agent.removed_at).is_(None))
        .order_by(col(Agent.created_at))
    ).all())


def lead_of(team: list[Agent]) -> Agent | None:
    return next((a for a in team if a.role == "ace"), None)


def approver_of(team: list[Agent]) -> Agent | None:
    """Who gives the final review: the Reviewer, else the lead."""
    return next((a for a in team if a.role == "reviewer"), None) or lead_of(team)


def briefs_of(mission: Mission) -> dict[str, str]:
    return {b["agent_id"]: b["instructions"] for b in json.loads(mission.briefs_json)}


class AgentSupervisor:
    def __init__(self, claude_cmd: list[str] | None = None, *, turn_runner: TurnRunner | None = None,
                 wake_delay_s: float = WAKE_DELAY_S, max_concurrent: int | None = None) -> None:
        # `claude_cmd` overrides the CLI executable (tests use a fake one);
        # `turn_runner` replaces running Claude Code altogether (orchestrator tests).
        from app.build.approvals import ApprovalCenter
        from app.build.breaker import Breaker
        from app.build.team import TeamTools

        self._claude_cmd = claude_cmd
        self._runner = turn_runner or run_turn
        self._wake_delay = wake_delay_s
        self._workers: dict[str, asyncio.Task[None]] = {}
        self._cancel: dict[str, asyncio.Event] = {}
        self._slots = asyncio.Semaphore(max_concurrent or get_settings().max_concurrent_agents)
        # Local models share this PC's memory: one Ollama agent at a time (they queue).
        self._ollama_slots = asyncio.Semaphore(get_settings().max_concurrent_ollama_agents)
        self._gates: dict[str, asyncio.Event] = {}  # mission id -> set while not paused
        self._tokens: dict[str, str] = {}  # MCP token -> agent id
        self._token_of: dict[str, str] = {}
        self._stalls: dict[str, int] = {}
        self._reports: dict[str, str] = {}  # mission id -> the lead's last message to the manager
        self.running: set[str] = set()  # agents inside a turn right now
        self._ctx_warned: set[str] = set()
        self.peak_running = 0
        self.team = TeamTools(self)
        self.approvals = ApprovalCenter()
        self.breaker = Breaker()
        from app.build.preview import PreviewManager

        self.previews = PreviewManager()
        board.set_listener(self.on_task_change)

    # -- identity for the team MCP server --------------------------------------

    def token_for(self, agent_id: str) -> str:
        token = self._token_of.get(agent_id)
        if token is None:
            token = secrets.token_urlsafe(18)
            self._token_of[agent_id] = token
            self._tokens[token] = agent_id
        return token

    def agent_for_token(self, token: str) -> str | None:
        return self._tokens.get(token)

    def mcp_config(self, agent_id: str) -> str:
        url = f"{get_settings().api_url.rstrip('/')}/mcp/team/{self.token_for(agent_id)}"
        return json.dumps({"mcpServers": {"team": {"type": "http", "url": url}}})

    # -- mail ---------------------------------------------------------------------

    async def send(self, agent_id: str, text: str, attachments: list[str] | None = None) -> None:
        """A message from the manager (the agent dropdown / input bar), optionally with images."""
        agent, project = self._load(agent_id)
        if self.breaker.is_held(agent_id):
            await self.release(agent_id, "the manager sent a message")
        ids = list(attachments or [])
        with Session(get_engine(), expire_on_commit=False) as session:
            refs = [atts.ref(a) for a in atts.resolve(session, project.id, ids)]
        data: dict[str, Any] = {"source": "manager"}
        if refs:
            data["attachments"] = refs
        await self._emit(project, agent, {"kind": "user", "text": text, "data": data})
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = briefing.active_mission(session, project.id)
            self._post(session, project.id, agent_id, "manager", text, mission_id=mission.id if mission else None,
                       attachments=ids)
        self.wake(agent_id, 0)

    def deliver(self, session: Session, project_id: str, recipient_id: str, sender: str, text: str, *,
                kind: str = "message", mission_id: str | None = None, wake: bool = True,
                attachments: list[str] | None = None) -> None:
        """Put mail in an inbox (and wake the recipient after the usual short delay)."""
        self._post(session, project_id, recipient_id, sender, text, kind=kind, mission_id=mission_id,
                   attachments=attachments)
        if wake:
            self.wake(recipient_id)

    @staticmethod
    def _post(session: Session, project_id: str, recipient_id: str, sender: str, text: str, *,
              kind: str = "message", mission_id: str | None = None, attachments: list[str] | None = None) -> None:
        session.add(InboxMessage(project_id=project_id, recipient_id=recipient_id, sender=sender, text=text,
                                 kind=kind, mission_id=mission_id, attachments_json=json.dumps(list(attachments or []))))
        session.commit()

    @staticmethod
    def unread(session: Session, agent_id: str) -> list[InboxMessage]:
        return list(session.exec(
            select(InboxMessage).where(InboxMessage.recipient_id == agent_id, col(InboxMessage.read_at).is_(None))
            .order_by(col(InboxMessage.id))
        ).all())

    def take_unread(self, session: Session, agent_id: str) -> list[InboxMessage]:
        messages = self.unread(session, agent_id)
        for m in messages:
            m.read_at = utcnow()
            session.add(m)
        session.commit()
        return messages

    # -- scheduling ------------------------------------------------------------------

    def wake(self, agent_id: str, delay: float | None = None) -> None:
        worker = self._workers.get(agent_id)
        if worker is None or worker.done():
            worker = asyncio.create_task(self._work(agent_id, self._wake_delay if delay is None else delay))
            worker.add_done_callback(_log_crash)
            self._workers[agent_id] = worker

    def stop(self, agent_id: str) -> bool:
        """Stop the running turn (and drop waiting mail). Returns False if idle."""
        with Session(get_engine(), expire_on_commit=False) as session:
            self.take_unread(session, agent_id)
        self.approvals.cancel_for(agent_id)
        event = self._cancel.get(agent_id)
        if event is None:
            return False
        event.set()
        return True

    def is_busy(self, agent_id: str) -> bool:
        worker = self._workers.get(agent_id)
        return worker is not None and not worker.done()

    async def idle(self, timeout: float = 30) -> None:
        """Wait until no agent has work left (tests)."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while any(not w.done() for w in self._workers.values()):
            if loop.time() > deadline:
                raise TimeoutError("agents still working")
            await asyncio.sleep(0.02)

    async def shutdown(self) -> None:
        for event in self._cancel.values():
            event.set()
        for gate in self._gates.values():
            gate.set()
        for worker in self._workers.values():
            worker.cancel()
        await asyncio.gather(*self._workers.values(), return_exceptions=True)
        await self.previews.shutdown()
        board.set_listener(None)

    def _gate(self, mission_id: str) -> asyncio.Event:
        gate = self._gates.get(mission_id)
        if gate is None:
            gate = self._gates[mission_id] = asyncio.Event()
            gate.set()
        return gate

    async def _work(self, agent_id: str, delay: float) -> None:
        if delay:
            await asyncio.sleep(delay)
        while True:
            with Session(get_engine(), expire_on_commit=False) as session:
                agent = session.get(Agent, agent_id)
                if agent is None or agent.removed_at is not None or not self.unread(session, agent_id):
                    return
                if self.breaker.is_held(agent_id):
                    return  # paused or stopped by the circuit breaker; mail waits
                project = session.get(Project, agent.project_id)
                assert project is not None
                mission = briefing.active_mission(session, project.id)
                mission_id = mission.id if mission else None
            if mission is not None:
                if mission.status == "paused":
                    gate = self._gate(mission.id)
                    gate.clear()
                    await gate.wait()
                    continue
                if mission.status == "running" and mission.turns_used >= mission.turn_budget:
                    await self.begin_wrapup(mission.id, "budget")
                    continue
                if mission.status == "wrapping_up" and agent.role != "ace":
                    return  # only the lead's summary turn runs now; the mail stays for later
            local = agent.engine == "ollama"
            async with contextlib.AsyncExitStack() as stack:
                if local:
                    if self._ollama_slots.locked():
                        await self._emit(project, agent, {"kind": "system", "data": {"queued": True},
                                                          "text": "queued: another Ollama agent is running (one at a time)"})
                    await stack.enter_async_context(self._ollama_slots)
                    problem = await ollama_mem.prepare(agent.model)
                    if problem:
                        # Not enough memory now: don't start (that is how a PC runs out of memory).
                        await self._hold(agent_id, "pause", problem, mission_id)
                        return
                if self._slots.locked():
                    await self._emit(project, agent, {"kind": "system", "text": "queued: waiting for a free slot",
                                                      "data": {"queued": True}})
                await stack.enter_async_context(self._slots)
                with Session(get_engine(), expire_on_commit=False) as session:
                    current = session.get(Mission, mission_id) if mission_id else None
                    if current is not None and current.status == "paused":
                        continue
                    if current is not None and current.status not in briefing.ACTIVE:
                        current, mission_id = None, None
                    messages = self.take_unread(session, agent_id)
                if not messages:
                    continue
                await self._turn(agent_id, messages, mission_id)
                if local:
                    await ollama_mem.keep_alive_short(agent.model)  # leaves memory soon when idle
            if mission_id:
                await self._after_turn(agent_id, mission_id)

    # -- one turn -----------------------------------------------------------------------

    @staticmethod
    def _sender_name(session: Session, m: InboxMessage) -> str:
        if m.sender in ("manager", "system"):
            return "the manager" if m.sender == "manager" else "Aceternal"
        sender = session.get(Agent, m.sender)
        return sender.name if sender else m.sender

    def _images(self, session: Session, agent: Agent, messages: list[InboxMessage],
                can_see: bool | None) -> tuple[str, list[Attachment]]:
        """The note listing this turn's images by path, and the images to show the model."""
        listed: list[tuple[Attachment, str]] = []
        for m in messages:
            for i in json.loads(m.attachments_json or "[]"):
                a = session.get(Attachment, i)
                if a is not None and all(x.id != a.id for x, _ in listed):
                    listed.append((a, self._sender_name(session, m)))
        if not listed:
            return "", []
        project = session.get(Project, agent.project_id)
        where = (lambda a: str(atts.file_of(project, a))) if agent.workdir and project else atts.rel_path
        lines = [f"- {where(a)} (\"{a.name}\", {a.width}x{a.height}, from {who})" for a, who in listed]
        if can_see is False:
            return ("\n\n" + f"{len(listed)} image(s) were attached, but your model cannot view images:\n"
                    + "\n".join(lines) + "\nAsk the sender to describe what matters in text."), []
        note = ("The user attached these images. They are included with this message; if you cannot see one, "
                "view it with your Read tool before starting:\n" + "\n".join(lines))
        return "\n\n" + note, [a for a, _ in listed]

    def _compose(self, session: Session, agent: Agent, messages: list[InboxMessage]) -> tuple[str, bool]:
        """The turn prompt, and whether it holds anything besides the manager's messages."""
        if all(m.sender == "manager" for m in messages):
            texts = [m.text for m in messages]
            prompt = texts[0] if len(texts) == 1 else "\n\n".join(
                f"Message {i} from the manager:\n{t}" for i, t in enumerate(texts, start=1))
            return prompt, False
        parts = []
        for m in messages:
            if m.kind == "brief":
                parts.append(m.text)
            elif m.sender == "manager":
                parts.append(f"Message from the manager:\n{m.text}")
            elif m.kind in ("notice", "wrapup"):
                parts.append(f"[Aceternal] {m.text}")
            else:
                sender = session.get(Agent, m.sender)
                who = f"{sender.name} ({briefing.ROLE_LABEL.get(sender.role, sender.role)})" if sender else m.sender
                parts.append(f"Message from {who}:\n{m.text}")
        return "\n\n".join(parts), True

    async def _turn(self, agent_id: str, messages: list[InboxMessage], mission_id: str | None) -> None:
        settings = get_settings()
        with Session(get_engine(), expire_on_commit=False) as session:
            agent = session.get(Agent, agent_id)
            assert agent is not None
            project = session.get(Project, agent.project_id)
            assert project is not None
            prompt, from_team = self._compose(session, agent, messages)
            can_see = await vision.can_see_images(agent)
            note, images = self._images(session, agent, messages, can_see)
            prompt += note
            image_files = [(a.media_type, atts.file_of(project, a)) for a in images]
            team = team_of(session, project.id)
            mission = session.get(Mission, mission_id) if mission_id else None
            lead, approver = lead_of(team), approver_of(team)
            workspace = ("You work in your own git worktree on your own branch. When you start a task, Aceternal "
                         "puts you on a fresh branch for it with the work it depends on merged in; when you mark it "
                         "done, Aceternal commits your changes; after the final review your branch is merged into "
                         "main. You may commit yourself (git add / git commit). Never push.") if agent.workdir else ""
            system = "\n\n".join([
                system_prompt_for(agent, project),
                *([workspace] if workspace else []),
                briefing.team_rules(agent, is_lead=lead is not None and lead.id == agent.id,
                                    is_approver=approver is not None and approver.id == agent.id),
                *([briefing.mission_context(mission, agent, team, briefs_of(mission))] if mission else []),
            ])
            if mission is not None:
                mission.turns_used += 1
                session.add(mission)
                session.commit()
                await self._emit_mission(session, mission, "mission_updated")
                self.breaker.mission_turns[(mission.id, agent_id)] += 1

        for m in messages:
            if m.kind == "brief":
                ids = json.loads(m.attachments_json or "[]")
                with Session(get_engine(), expire_on_commit=False) as session:
                    brief_refs = [atts.ref(a) for i in ids if (a := session.get(Attachment, i)) is not None]
                data: dict[str, Any] = {"source": "brief"}
                if brief_refs:
                    data["attachments"] = brief_refs
                await self._emit(project, agent, {"kind": "user", "text": m.text, "data": data})
        if from_team:
            await self._emit(project, agent, {"kind": "user", "text": prompt, "data": {"source": "mail"}})

        cancel = asyncio.Event()
        self._cancel[agent_id] = cancel
        self.running.add(agent_id)
        self.peak_running = max(self.peak_running, len(self.running))
        self._save(agent_id, status="working")
        await self._emit(project, agent, {
            "kind": "turn_started",
            "text": "resuming session" if agent.session_started else "starting new session",
        })

        claude_bin = find_claude(settings.claude_bin)
        claude_cmd = self._claude_cmd or ([claude_bin] if claude_bin else None)
        watch = TurnWatch()  # the circuit breaker's eye on this turn
        try:
            if claude_cmd is None and self._runner is run_turn:
                result = TurnResult(ok=False, error="Claude Code CLI not found on PATH")
            else:
                root = Path(project.path)
                spec = TurnSpec(
                    prompt=prompt,
                    cwd=root / agent.workdir if agent.workdir else root,
                    add_dirs=[atts.folder(project)] if agent.workdir else [],
                    session_id=agent.session_id,
                    resume=agent.session_started,
                    model=agent.model,
                    engine="ollama" if agent.engine == "ollama" else "claude",
                    append_system_prompt=system,
                    allowed_tools=allowed_tool_rules(),
                    mcp_config=self.mcp_config(agent_id),
                    permission_prompt_tool="mcp__team__approval",
                    stream_partial=True,
                    images=image_files,
                    timeout_s=settings.ollama_turn_timeout_s if agent.engine == "ollama" else settings.agent_turn_timeout_s,
                    ollama_base_url=settings.ollama_base_url,
                )
                started = False

                async def on_entry(entry: Entry) -> None:
                    nonlocal started
                    if watch.see(entry):
                        cancel.set()  # looping: stop this turn, the breaker decides what next
                    # The session exists on disk once Claude Code reports it is ready;
                    # from then on every turn must --resume it, even if this one fails.
                    if not started and entry["kind"] == "system" and entry["text"].startswith("session ready"):
                        started = True
                        if not agent.session_started:
                            self._save(agent_id, session_started=True)
                    await self._emit(project, agent, entry)

                async def on_delta(block: str, text: str) -> None:
                    broadcaster.emit_live(project.run_id, {
                        "live": "delta", "run_id": project.run_id, "agent": agent.ref(), "block": block, "text": text,
                    })

                self.approvals.waited_s[agent_id] = 0
                result = await self._runner(spec, on_entry, claude_cmd=claude_cmd or [], cancel=cancel,
                                            on_delta=on_delta,
                                            extra_time=lambda: self.approvals.waited_s.get(agent_id, 0))
        finally:
            self._cancel.pop(agent_id, None)
            self.running.discard(agent_id)

        if agent.engine == "ollama" and agent_id not in self._ctx_warned:
            ctx = await vision.ollama_context_length(agent.model)
            if ctx is not None and ctx < vision.MIN_CONTEXT:
                self._ctx_warned.add(agent_id)
                await self._emit(project, agent, {"kind": "system", "text": vision.context_advice(ctx), "is_error": True})
        agent, _ = self._load(agent_id)
        tripped = watch.tripped
        if tripped:
            self._save(agent_id, status="error")
            await self._emit(project, agent, {"kind": "error", "text": f"circuit breaker: {tripped}", "is_error": True})
            await self._trip(agent_id, tripped, mission_id)
        elif result.ok:
            self.breaker.turn_ok(agent_id)
            self._save(agent_id, status="idle", turns=agent.turns + 1, cost_usd=agent.cost_usd + result.cost_usd)
            await self._emit(project, agent, {
                "kind": "turn_completed", "text": result.text,
                "data": {"cost_usd": result.cost_usd, "num_turns": result.num_turns,
                         "duration_ms": result.duration_ms, "usage": result.usage},
            })
            if mission_id and agent.role == "ace" and result.text:
                self._reports[f"{mission_id}:last"] = result.text
        else:
            self._save(agent_id, status="error")
            await self._emit(project, agent, {"kind": "error", "text": result.error or "turn failed",
                                              "is_error": True})
            if result.error != "stopped by the manager" and self.breaker.turn_failed(agent_id):
                await self._trip(agent_id, f"failed {FAILED_TURNS} turns in a row (last: {(result.error or '')[:140]})", mission_id)
        if mission_id and not self.breaker.is_held(agent_id):
            cap = get_settings().agent_turn_cap
            if self.breaker.mission_turns[(mission_id, agent_id)] >= cap:
                await self._hold(agent_id, "pause", f"used its turn cap for this mission ({cap} turns)", mission_id)

    # -- circuit breaker ---------------------------------------------------------------------

    async def _trip(self, agent_id: str, reason: str, mission_id: str | None) -> None:
        level = self.breaker.strike(agent_id)
        if level == "steer":
            agent, project = self._load(agent_id)
            await broadcaster.emit(project.run_id, "circuit_breaker", {"agent": agent.ref(), "level": "steer", "reason": reason})
            with Session(get_engine(), expire_on_commit=False) as session:
                self.deliver(session, project.id, agent_id, "system",
                             f"The circuit breaker stopped your last turn: you {reason}. That approach is not working. Step back, "
                             "try a different approach, or ask a teammate (send_message) or the manager (ask_manager) "
                             "for help. Do not repeat the same command.", kind="notice", mission_id=mission_id)
            return
        await self._hold(agent_id, level, reason, mission_id)

    async def _hold(self, agent_id: str, level: str, reason: str, mission_id: str | None) -> None:
        agent, project = self._load(agent_id)
        self.breaker.hold(agent_id, level, reason)
        await broadcaster.emit(project.run_id, "circuit_breaker", {"agent": agent.ref(), "level": level, "reason": reason})
        with Session(get_engine(), expire_on_commit=False) as session:
            if level == "stop":
                self.take_unread(session, agent_id)  # its mail is dropped
            lead = lead_of(team_of(session, project.id))
            if lead is not None and lead.id != agent_id:
                what = ("is paused until the manager resumes it" if level == "pause"
                        else "is stopped for this mission")
                self.deliver(session, project.id, lead.id, "system",
                             f"The circuit breaker {'paused' if level == 'pause' else 'stopped'} {agent.name}: it {reason}. "
                             f"{agent.name} {what}. Reassign its open tasks (update via the board) or carry on without it.",
                             kind="notice", mission_id=mission_id)

    async def release(self, agent_id: str, why: str = "the manager resumed it") -> bool:
        """The manager lets a paused or stopped agent work again."""
        if not self.breaker.release(agent_id):
            return False
        agent, project = self._load(agent_id)
        await broadcaster.emit(project.run_id, "circuit_breaker", {"agent": agent.ref(), "level": "released", "reason": why})
        self.wake(agent_id, 0)
        return True

    async def _after_turn(self, agent_id: str, mission_id: str) -> None:
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            agent = session.get(Agent, agent_id)
            if mission is None or agent is None or mission.status not in ("running", "wrapping_up"):
                return
            if mission.status == "wrapping_up":
                asked = session.exec(select(InboxMessage).where(
                    InboxMessage.mission_id == mission_id, InboxMessage.kind == "wrapup")).all()
                if agent.role == "ace" and asked and all(m.read_at is not None for m in asked):
                    await self.complete(mission_id)
                return
            if mission.turns_used >= mission.turn_budget:
                await self.begin_wrapup(mission_id, "budget")
                return
            if self._quiet(session, mission.project_id, agent_id):
                await self._stalled(session, mission)

    def _quiet(self, session: Session, project_id: str, finishing: str) -> bool:
        """Nobody on the team is working, waiting for a slot or has mail."""
        for a in team_of(session, project_id):
            # Briefs and team broadcasts wait quietly for a turn; they are not work in progress.
            if any(m.kind not in ("brief", "broadcast") for m in self.unread(session, a.id)):
                return False
            worker = self._workers.get(a.id)
            if a.id != finishing and worker is not None and not worker.done():
                return False
        return True

    async def _stalled(self, session: Session, mission: Mission) -> None:
        team = team_of(session, mission.project_id)
        lead = lead_of(team)
        n = self._stalls.get(mission.id, 0) + 1
        self._stalls[mission.id] = n
        if lead is None or n > MAX_STALL_NUDGES:
            await self.begin_wrapup(mission.id, "stalled")
            return
        open_tasks = [t for t in self._mission_tasks(session, mission) if t.status != "done"]
        status = "\n".join(board.describe(session, t) for t in open_tasks) or "(no tasks yet)"
        self.deliver(session, mission.project_id, lead.id, "system",
                     "Nobody on the team is working right now and nobody has mail. Open tasks:\n" + status +
                     "\nGet things moving: create or reassign tasks, unblock someone, or message a teammate. "
                     "If the goal is already met, ask the approver for the final review.",
                     kind="notice", mission_id=mission.id)

    # -- board changes ------------------------------------------------------------------

    @staticmethod
    def _mission_tasks(session: Session, mission: Mission) -> list[Task]:
        return [t for t in board.project_tasks(session, mission.project_id) if t.mission_id == mission.id]

    async def on_task_change(self, change: board.TaskChange) -> None:
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = briefing.active_mission(session, change.project_id)
            if mission is None or mission.status not in ("running", "paused"):
                return
            if change.created or change.old_status != change.new_status:
                self._stalls[mission.id] = 0
            task = session.get(Task, change.task_id)
            if task is not None and change.old_status != change.new_status:
                await self._branch_for(session, task, change)
            if (task is not None and task.mission_id == mission.id and (change.created or change.assignee_changed)
                    and task.assignee_id and task.status == "todo" and not board.waiting_on(session, task)):
                self.deliver(session, mission.project_id, task.assignee_id, "system",
                             f"New task for you: {board.describe(session, task)}",
                             kind="notice", mission_id=mission.id)
            if change.new_status == "done" and change.old_status != "done":
                for other in board.project_tasks(session, change.project_id):
                    if (change.task_id in board.deps_of(other) and other.status == "todo" and other.assignee_id
                            and not board.waiting_on(session, other)):
                        done_ref = board.ref(task) if task is not None else "a dependency"
                        self.deliver(session, mission.project_id, other.assignee_id, "system",
                                     f"{board.ref(other)} \"{other.title}\" is unblocked ({done_ref} is done) "
                                     f"and assigned to you. Start it now." + self.where_work_is(session, [task] if task else []),
                                     kind="notice", mission_id=mission.id)
                tasks = self._mission_tasks(session, mission)
                if tasks and all(t.status == "done" for t in tasks) and not mission.approved:
                    approver = approver_of(team_of(session, mission.project_id))
                    if approver is not None:
                        self.deliver(session, mission.project_id, approver.id, "system",
                                     "Every task of the mission is done. Review the work against the goal, then "
                                     "call submit_review(verdict=\"approve\") or submit_review(verdict=\"changes\", "
                                     "note=what must change)." + self.where_work_is(session, tasks),
                                     kind="notice", mission_id=mission.id)

    # -- git: a branch per task, merges into main (Section 14.6) ---------------------------------

    async def _branch_for(self, session: Session, task: Task, change: board.TaskChange) -> None:
        agent = session.get(Agent, task.assignee_id) if task.assignee_id else None
        project = session.get(Project, task.project_id)
        if agent is None or project is None or not agent.workdir:
            return
        root = Path(project.path)
        try:
            if change.new_status == "doing" and change.old_status == "todo":
                deps = [d.branch for d in (session.get(Task, i) for i in board.deps_of(task)) if d is not None and d.branch]
                branch, notes = gitflow.start_task(root, agent.workdir, agent.name, agent.id, board.ref(task), deps)
                task.branch = branch
                session.add(task)
                session.commit()
                if notes:
                    self.deliver(session, project.id, agent.id, "system",
                                 f"You are on branch {branch} for {board.ref(task)}, but Aceternal " + "; ".join(notes)
                                 + ". Merge it yourself (git merge <branch>) or ask its author.", kind="notice",
                                 mission_id=task.mission_id, wake=False)
            elif change.new_status == "done":
                # Straight from To do to Done (no task branch yet): commit on the branch it is on, and remember it.
                if not task.branch:
                    task.branch = gitflow.current_branch(root, agent.workdir) or None
                    session.add(task)
                    session.commit()
                gitflow.finish_task(root, agent.workdir, agent.name, board.ref(task), task.title)
        except gitflow.GitError as exc:
            self.deliver(session, project.id, agent.id, "system", f"Git problem on {board.ref(task)}: {exc}",
                         kind="notice", mission_id=task.mission_id, wake=False)

    @staticmethod
    def where_work_is(session: Session, tasks: list[Task]) -> str:
        """For reviewers and teammates: where finished work lives before it is merged into main."""
        lines = []
        for t in tasks:
            author = session.get(Agent, t.assignee_id) if t.assignee_id else None
            project = session.get(Project, t.project_id)
            if not t.branch or author is None or not author.workdir or project is None:
                continue
            folder = Path(project.path) / author.workdir
            lines.append(f"- {board.ref(t)} ({author.name}): branch {t.branch}, files in {folder}")
        if not lines:
            return ""
        return ("\nThe work is not on main yet (it is merged after the final review). It is here:\n" + "\n".join(lines)
                + "\nRead the files there, or compare with `git diff main...<branch>` / `git show <branch>:<file>`.")

    async def merge_mission(self, mission_id: str) -> list[gitflow.MergeResult]:
        """Merge every finished task branch into main, in task order. Conflicts reopen the task."""
        out: list[gitflow.MergeResult] = []
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            assert mission is not None
            project = session.get(Project, mission.project_id)
            assert project is not None
            root = Path(project.path)
            if not gitflow.is_repo(root):
                return out
            tasks = sorted((t for t in self._mission_tasks(session, mission) if t.branch and t.status == "done"),
                           key=lambda t: t.number)
            for t in tasks:
                author = session.get(Agent, t.assignee_id) if t.assignee_id else None
                result = gitflow.merge_into_main(root, t.branch, f"Merge {board.ref(t)}: {t.title}")  # type: ignore[arg-type]
                out.append(result)
                await broadcaster.emit(project.run_id, "merge_completed", {
                    "task_id": t.id, "ref": board.ref(t), "branch": t.branch, "agent": author.ref() if author else None,
                    "ok": result.ok, "conflicts": result.conflicts, "detail": result.detail,
                })
                if not result.ok:
                    await board.update(session, t, actor="system", status="doing",
                                       note=f"merge into main failed: {', '.join(result.conflicts) or result.detail}")
                    if author is not None:
                        self.deliver(session, project.id, author.id, "system",
                                     f"Your branch {t.branch} for {board.ref(t)} does not merge into main"
                                     + (f": conflicts in {', '.join(result.conflicts)}" if result.conflicts else f": {result.detail}")
                                     + ". Run `git merge main` in your worktree, resolve the conflicts, commit, and mark "
                                       f"{board.ref(t)} done again.", kind="notice", mission_id=mission_id)
        return out

    # -- missions ---------------------------------------------------------------------------

    async def _emit_mission(self, session: Session, mission: Mission, event_type: str) -> None:
        project = session.get(Project, mission.project_id)
        assert project is not None
        agents = {a.id: a for a in session.exec(select(Agent).where(Agent.project_id == project.id)).all()}
        await broadcaster.emit(project.run_id, event_type,
                               {"mission": briefing.mission_view(mission, agents, session)})

    async def start_mission(self, mission: Mission) -> None:
        """Deliver every brief; the lead starts planning right away."""
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission.id)  # type: ignore[assignment]
            assert mission is not None
            team = team_of(session, mission.project_id)
            briefs = briefs_of(mission)
            lead = lead_of(team)
            await self._emit_mission(session, mission, "mission_started")
            self._gate(mission.id).set()
            self.breaker.reset([a.id for a in team])
            goal_images = json.loads(mission.attachments_json or "[]")
            brief_images = {b["agent_id"]: b.get("attachments", []) for b in json.loads(mission.briefs_json)}
            for a in team:
                if a.id not in briefs:
                    continue
                is_lead = lead is not None and a.id == lead.id
                text = briefing.brief_text(mission, a, team, briefs, is_lead=is_lead)
                images = list(dict.fromkeys([*goal_images, *brief_images.get(a.id, [])]))
                self.deliver(session, mission.project_id, a.id, "manager", text, kind="brief",
                             mission_id=mission.id, wake=False, attachments=images)
            if lead is not None:
                self.wake(lead.id, 0)

    async def set_paused(self, mission_id: str, paused: bool) -> Mission:
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            assert mission is not None
            if paused and mission.status in ("running", "wrapping_up"):
                mission.status = "paused"
                self._gate(mission_id).clear()
            elif not paused and mission.status == "paused":
                mission.status = "wrapping_up" if mission.outcome else "running"
                self._gate(mission_id).set()
            session.add(mission)
            session.commit()
            session.refresh(mission)
            await self._emit_mission(session, mission, "mission_updated")
            if not paused:
                team = team_of(session, mission.project_id)
                waiting = [a for a in team if self.unread(session, a.id)]
                for a in waiting:
                    self.wake(a.id, 0)
                lead = lead_of(team)
                if not waiting and lead is not None and not any(self.is_busy(a.id) for a in team):
                    self.deliver(session, mission.project_id, lead.id, "system",
                                 "The mission is resumed. Check list_tasks and keep the team moving.",
                                 kind="notice", mission_id=mission.id)
            return mission

    async def stop_mission(self, mission_id: str) -> None:
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            assert mission is not None
            for a in team_of(session, mission.project_id):
                self.take_unread(session, a.id)
                self.approvals.cancel_for(a.id)
                event = self._cancel.get(a.id)
                if event is not None:
                    event.set()
        await self.complete(mission_id, outcome="stopped")

    async def begin_wrapup(self, mission_id: str, outcome: str) -> None:
        """Ask the lead for the final summary; the mission ends after that turn."""
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            if mission is None or mission.status != "running":
                return
            team = team_of(session, mission.project_id)
            lead = lead_of(team)
            mission.status = "wrapping_up"
            mission.outcome = outcome
            session.add(mission)
            session.commit()
            await self._emit_mission(session, mission, "mission_updated")
            if lead is None:
                await self.complete(mission_id)
                return
            reason = {
                "success": "Every task is done and the final review approved the work.",
                "budget": f"The mission's turn budget ({mission.turn_budget} turns) is used up.",
                "stalled": "The team has stalled: nobody is working and nothing is moving.",
            }.get(outcome, "The mission is ending.")
            open_tasks = [board.describe(session, t) for t in self._mission_tasks(session, mission)]
            self.deliver(session, mission.project_id, lead.id, "system",
                         f"{reason} Write the final report for the manager now: what was built, where it is, "
                         "how to run or check it, and anything left open. Send it with "
                         "send_message(to=\"manager\", text=...), then end your turn. Do not start new work.\n"
                         "Tasks:\n" + ("\n".join(open_tasks) or "(none)"),
                         kind="wrapup", mission_id=mission.id)
            self.wake(lead.id, 0)

    def note_report(self, mission_id: str, text: str) -> None:
        """The lead messaged the manager during a mission (used as the summary)."""
        self._reports[mission_id] = text

    async def complete(self, mission_id: str, outcome: str | None = None) -> None:
        with Session(get_engine(), expire_on_commit=False) as session:
            mission = session.get(Mission, mission_id)
            if mission is None or mission.status in ("completed", "stopped"):
                return
            if outcome == "stopped":
                mission.status, mission.outcome = "stopped", "stopped"
            else:
                mission.status = "completed"
                mission.outcome = outcome or mission.outcome or "success"
            mission.summary = self._reports.get(mission_id) or self._reports.get(f"{mission_id}:last")
            mission.finished_at = utcnow()
            session.add(mission)
            session.commit()
            await self._emit_mission(session, mission, "mission_completed")
        self._gate(mission_id).set()

    # -- helpers ---------------------------------------------------------------------------------

    @staticmethod
    def _load(agent_id: str) -> tuple[Agent, Project]:
        with Session(get_engine(), expire_on_commit=False) as session:
            agent = session.get(Agent, agent_id)
            if agent is None:
                raise KeyError(agent_id)
            project = session.get(Project, agent.project_id)
            assert project is not None
            return agent, project

    @staticmethod
    def _save(agent_id: str, **fields: Any) -> None:
        with Session(get_engine(), expire_on_commit=False) as session:
            agent = session.get(Agent, agent_id)
            if agent is None:
                return
            for key, value in fields.items():
                setattr(agent, key, value)
            session.add(agent)
            session.commit()

    @staticmethod
    async def _emit(project: Project, agent: Agent, entry: Entry) -> None:
        await broadcaster.emit(project.run_id, "session_entry", {"agent": agent.ref(), **entry})
