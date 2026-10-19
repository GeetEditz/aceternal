"""Approvals (Section 14.5): the manager decides what agents may do beyond the safe list.

Claude Code calls our `approval` team tool (--permission-prompt-tool) whenever a
tool use is not pre-allowed. The request is denied at once if it matches the
deny list, allowed at once if the manager chose "Always allow" for it in this
project, and otherwise waits for the manager: the agent walks to the
Manager's glass door (approval_request), a dialog shows the exact command, and
the answer (approval_resolved) lets the turn continue or tells the agent no.
"""

import asyncio
import json
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlmodel import Session

from app.build.safety import always_denied
from app.config import get_settings
from app.db import get_engine
from app.events import broadcaster
from app.models import Agent, Project
from app.setup.store import get_setting, set_setting


def describe_action(tool: str, tool_input: dict[str, Any]) -> str:
    if isinstance(tool_input.get("command"), str):  # Bash, PowerShell, Preview: the exact command
        return tool_input["command"]
    for key in ("file_path", "path", "url"):
        if isinstance(tool_input.get(key), str):
            return f"{tool} {tool_input[key]}"
    return f"{tool} {json.dumps(tool_input, ensure_ascii=False)[:300]}"


def _rules_key(project_id: str) -> str:
    return f"always_allow:{project_id}"


def always_allowed(project_id: str) -> list[str]:
    return list(get_setting(_rules_key(project_id)) or [])


@dataclass
class Pending:
    id: str
    agent_id: str
    project_id: str
    tool: str
    action: str
    reason: str
    asked_at: float
    warning: str | None = None
    future: "asyncio.Future[str]" = field(default=None, repr=False)  # type: ignore[assignment]

    def view(self, agent: Agent | None) -> dict[str, Any]:
        return {"id": self.id, "agent": agent.ref() if agent else None, "tool": self.tool,
                "action": self.action, "reason": self.reason, "warning": self.warning}


class ApprovalCenter:
    def __init__(self) -> None:
        self._pending: dict[str, Pending] = {}
        self.waited_s: dict[str, float] = {}  # agent id -> seconds spent waiting (extends the turn timeout)

    def pending(self, project_id: str) -> list[dict[str, Any]]:
        with Session(get_engine(), expire_on_commit=False) as session:
            return [p.view(session.get(Agent, p.agent_id)) for p in self._pending.values()
                    if p.project_id == project_id]

    async def request(self, agent_id: str, tool: str, tool_input: dict[str, Any]) -> dict[str, Any]:
        """Claude Code's permission decision: {"behavior": "allow", "updatedInput"} or {"behavior": "deny"}."""
        with Session(get_engine(), expire_on_commit=False) as session:
            agent = session.get(Agent, agent_id)
            assert agent is not None
            project = session.get(Project, agent.project_id)
            assert project is not None
        action = describe_action(tool, tool_input)
        reason = str(tool_input.get("description") or "")
        denied = always_denied(action)
        if denied:
            await self._emit_entry(project, agent, f"denied by the safety rules ({denied}): {action}")
            return {"behavior": "deny",
                    "message": f"Always denied by Aceternal's safety rules ({denied}). Do not try again."}
        if action in always_allowed(project.id):
            return {"behavior": "allow", "updatedInput": tool_input}

        loop = asyncio.get_running_loop()
        warning = tool_input.get("warning") if isinstance(tool_input.get("warning"), str) else None
        pending = Pending(id=uuid.uuid4().hex[:10], agent_id=agent_id, project_id=project.id, tool=tool,
                          action=action, reason=reason, asked_at=loop.time(), warning=warning,
                          future=loop.create_future())
        self._pending[pending.id] = pending
        reason_text = (reason or f"{tool} needs approval") + (f" WARNING: {warning}" if warning else "")
        await broadcaster.emit(project.run_id, "approval_request",
                               {"agent": agent.ref(), "action": action, "reason": reason_text})
        await self._emit_entry(project, agent, f"waiting for your approval: {action}",
                               data={"approval": pending.id})
        try:
            decision = await asyncio.wait_for(asyncio.shield(pending.future), timeout=get_settings().approval_timeout_s)
        except asyncio.TimeoutError:
            decision = "timeout"
        finally:
            self._pending.pop(pending.id, None)
            self.waited_s[agent_id] = self.waited_s.get(agent_id, 0) + loop.time() - pending.asked_at
        await broadcaster.emit(project.run_id, "approval_resolved",
                               {"agent": agent.ref(), "action": action, "decision": decision})
        if decision in ("approved", "always"):
            return {"behavior": "allow", "updatedInput": tool_input}
        message = ("The manager did not answer in time, so this was not run." if decision == "timeout"
                   else "The manager denied this. Do not run it; find another way or ask them with ask_manager.")
        return {"behavior": "deny", "message": message}

    def resolve(self, approval_id: str, decision: str) -> bool:
        """decision: approved | denied | always (approve and remember for this project)."""
        pending = self._pending.get(approval_id)
        if pending is None or pending.future.done():
            return False
        if decision == "always":
            rules = always_allowed(pending.project_id)
            if pending.action not in rules:
                set_setting(_rules_key(pending.project_id), [*rules, pending.action])
        pending.future.set_result(decision)
        return True

    def cancel_for(self, agent_id: str) -> None:
        """The agent's turn was stopped: its open requests are denied."""
        for p in list(self._pending.values()):
            if p.agent_id == agent_id and not p.future.done():
                p.future.set_result("denied")

    @staticmethod
    async def _emit_entry(project: Project, agent: Agent, text: str, data: dict[str, Any] | None = None) -> None:
        entry: dict[str, Any] = {"agent": agent.ref(), "kind": "system", "text": text, "is_error": True}
        if data:
            entry["data"] = data
        await broadcaster.emit(project.run_id, "session_entry", entry)
