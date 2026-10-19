"""The team tools every Build Mode agent gets (served by the team MCP server, Section 14.3).

Each tool is a plain async function of (caller, arguments) -> text. A
`ToolError` becomes an error result the agent can read and correct.
Coordination goes through the orchestrator (`AgentSupervisor`): mail, wakes,
reviews and the mission's end.
"""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from sqlmodel import Session

from app.build import attachments as atts
from app.build import board, briefing, vision
from app.db import get_engine
from app.events import broadcaster
from app.models import Agent, Attachment, Mission, Project, TaskLog

if TYPE_CHECKING:
    from app.build.supervisor import AgentSupervisor

MAX_MESSAGE_CHARS = 6000
SUMMARY_CHARS = 160


class ToolError(Exception):
    pass


@dataclass
class Caller:
    session: Session
    agent: Agent
    project: Project
    team: list[Agent]
    mission: Mission | None

    @property
    def is_lead(self) -> bool:
        return self.agent.role == "ace"

    @property
    def is_approver(self) -> bool:
        from app.build.supervisor import approver_of

        approver = approver_of(self.team)
        return approver is not None and approver.id == self.agent.id

    @property
    def mission_id(self) -> str | None:
        return self.mission.id if self.mission else None


Handler = Callable[["TeamTools", Caller, dict[str, Any]], Awaitable[str]]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    schema: dict[str, Any]
    handler: Handler
    who: str = "all"  # all | lead | approver | internal


def _str(*, desc: str) -> dict[str, Any]:
    return {"type": "string", "description": desc}


def _summary(text: str) -> str:
    first = " ".join(text.strip().split())
    return first if len(first) <= SUMMARY_CHARS else first[: SUMMARY_CHARS - 1].rstrip() + "…"


def _memory_dir(project: Project) -> Path:
    return Path(project.path) / ".aceternal" / "memory"


def _slug(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "-", name).strip("-").lower() or "agent"


# --- handlers -------------------------------------------------------------------------


def resolve_recipient(c: Caller, to: str) -> Agent | str:
    """An agent (by name or role), or "team" / "manager"."""
    key = to.strip().lower().lstrip("@")
    if key in ("team", "everyone", "all", "stand-up", "standup"):
        return "team"
    if key in ("manager", "user", "human", "you"):
        return "manager"
    for a in c.team:
        if a.name.lower() == key:
            return a
    if key in ("lead", "ace"):
        lead = next((a for a in c.team if a.role == "ace"), None)
        if lead is not None:
            return lead
    for a in c.team:
        if a.role == key or briefing.ROLE_LABEL.get(a.role) == key:
            return a
    names = ", ".join(f"{a.name} ({briefing.ROLE_LABEL.get(a.role, a.role)})" for a in c.team)
    raise ToolError(f"nobody called {to!r} on the team. Use a name, \"team\" or \"manager\". Team: {names}")


def resolve_attachments(c: Caller, items: list[Any]) -> list[Attachment]:
    """Attachment ids, their .aceternal/attachments paths, or any image file in the project."""
    if len(items) > atts.MAX_PER_MESSAGE:
        raise ToolError(f"at most {atts.MAX_PER_MESSAGE} images per message")
    out: list[Attachment] = []
    for item in items:
        key = str(item).strip().replace("\\", "/")
        stem = key.rsplit("/", 1)[-1].split(".", 1)[0]
        found = c.session.get(Attachment, stem) if key.startswith((".aceternal/attachments/", stem)) else None
        if found is not None and found.project_id == c.project.id:
            out.append(found)
            continue
        try:
            out.append(atts.from_project_file(c.session, c.project, key, created_by=c.agent.id))
        except atts.AttachmentError as exc:
            raise ToolError(str(exc)) from exc
    return out


async def send_message(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    text = str(args.get("text", "")).strip()
    images = resolve_attachments(c, list(args.get("attachments") or []))
    if not text and not images:
        raise ToolError("text is empty")
    text = text[:MAX_MESSAGE_CHARS]
    target = resolve_recipient(c, str(args.get("to", "")))
    if isinstance(target, Agent) and target.id == c.agent.id:
        raise ToolError("that is you; message a teammate, \"team\" or \"manager\"")
    to_field: Any = target.ref() if isinstance(target, Agent) else target
    await broadcaster.emit(c.project.run_id, "agent_message", {
        "from": c.agent.ref(), "to": to_field, "summary": _summary(text or "(image)"), "full_text": text,
        "attachments": [atts.ref(a) for a in images],
    })
    ids = [a.id for a in images]
    blind: list[str] = []
    for a in (c.team if target == "team" else [target] if isinstance(target, Agent) else []):
        if images and a.id != c.agent.id and await vision.can_see_images(a) is False:
            blind.append(a.name)
    tail = (f" Note: {', '.join(blind)} can't see images (their model has no vision); describe what matters in text."
            if blind else "")
    sup = t.supervisor
    if target == "manager":
        if c.mission_id and c.is_lead:
            sup.note_report(c.mission_id, text)
        return "Sent to the manager." + (f" With {len(images)} image(s)." if images else "")
    if target == "team":
        others = [a for a in c.team if a.id != c.agent.id]
        for a in others:
            # Broadcasts are read at the next turn; they do not wake everyone up.
            sup.deliver(c.session, c.project.id, a.id, c.agent.id, f"(to the whole team) {text}",
                        kind="broadcast", mission_id=c.mission_id, wake=False, attachments=ids)
        return f"Posted to the team ({len(others)} teammates read it in their next turn).{tail}"
    assert isinstance(target, Agent)
    sup.deliver(c.session, c.project.id, target.id, c.agent.id, text, mission_id=c.mission_id, attachments=ids)
    extra = f" with {len(images)} image(s)" if images else ""
    return f"Delivered to {target.name}{extra}. They will be woken to read it.{tail}"


async def read_inbox(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    messages = t.supervisor.take_unread(c.session, c.agent.id)
    if not messages:
        return "No new messages."
    lines = []
    for m in messages:
        if m.sender == "manager":
            who = "the manager"
        elif m.sender == "system":
            who = "Aceternal"
        else:
            sender = c.session.get(Agent, m.sender)
            who = sender.name if sender else m.sender
        lines.append(f"From {who}: {m.text}")
    return "\n\n".join(lines)


async def list_tasks(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    tasks = board.project_tasks(c.session, c.project.id)
    if c.mission is not None:
        tasks = [x for x in tasks if x.mission_id == c.mission.id] or tasks
    if not tasks:
        return "The board is empty." + (" The lead creates the tasks." if not c.is_lead else "")
    tasks.sort(key=lambda x: x.number)
    mine = [x for x in tasks if x.assignee_id == c.agent.id and x.status != "done"]
    head = f"{len(tasks)} tasks; {len(mine)} open for you ({', '.join(board.ref(x) for x in mine) or 'none'})."
    return head + "\n" + "\n".join(board.describe(c.session, x) for x in tasks)


async def create_task(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    assignee_id = None
    if args.get("assignee"):
        target = resolve_recipient(c, str(args["assignee"]))
        if not isinstance(target, Agent):
            raise ToolError("assignee must be one teammate")
        assignee_id = target.id
    deps = []
    for d in args.get("depends_on") or []:
        try:
            deps.append(board.find_task(c.session, c.project.id, str(d)).id)
        except board.BoardError as exc:
            raise ToolError(str(exc)) from exc
    try:
        task = await board.create(c.session, c.project, title=str(args.get("title", "")),
                                  description=str(args.get("description", "")), assignee_id=assignee_id,
                                  depends_on=deps, actor=c.agent.id, mission_id=c.mission_id)
    except board.BoardError as exc:
        raise ToolError(str(exc)) from exc
    return f"Created {board.describe(c.session, task)}"


async def update_task(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    try:
        task = board.find_task(c.session, c.project.id, str(args.get("id", "")))
    except board.BoardError as exc:
        raise ToolError(str(exc)) from exc
    if task.assignee_id != c.agent.id and not c.is_lead:
        raise ToolError(f"{board.ref(task)} is not assigned to you; ask the lead to reassign it")
    status = args.get("status")
    note = str(args.get("note") or "").strip() or None
    if status not in (None, "", "todo", "doing", "done"):
        raise ToolError("status must be todo, doing or done")
    if status in ("doing", "done") and task.status == "todo":
        waiting = board.waiting_on(c.session, task)
        if waiting:
            refs = ", ".join(board.ref(w) for w in waiting)
            raise ToolError(f"{board.ref(task)} is blocked until {refs} {'is' if len(waiting) == 1 else 'are'} "
                            "done. Work on something else or end your turn; you are woken when it unblocks.")
    changes: dict[str, Any] = {}
    if status:
        changes["status"] = status
    if not changes and not note:
        raise ToolError("nothing to change: give a status and/or a note")
    task = await board.update(c.session, task, actor=c.agent.id, note=note, **changes)
    return f"Updated {board.describe(c.session, task)}"


async def request_review(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    from app.build.supervisor import approver_of

    try:
        task = board.find_task(c.session, c.project.id, str(args.get("task_id", "")))
    except board.BoardError as exc:
        raise ToolError(str(exc)) from exc
    reviewer = approver_of(c.team)
    if reviewer is None or reviewer.id == c.agent.id:
        raise ToolError("there is no other reviewer on the team; review it yourself")
    note = str(args.get("note") or "").strip()
    text = (f"Please review {board.ref(task)} \"{task.title}\"." + (f" {note}" if note else "")
            + t.supervisor.where_work_is(c.session, [task]))
    c.session.add(TaskLog(task_id=task.id, actor=c.agent.id, action="review_requested",
                          detail=f"review requested from {reviewer.name}"))
    c.session.commit()
    await broadcaster.emit(c.project.run_id, "agent_message", {
        "from": c.agent.ref(), "to": reviewer.ref(), "summary": _summary(text), "full_text": text,
    })
    t.supervisor.deliver(c.session, c.project.id, reviewer.id, c.agent.id, text, mission_id=c.mission_id)
    return f"Asked {reviewer.name} to review {board.ref(task)}."


async def submit_review(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    from app.build.supervisor import lead_of

    verdict = str(args.get("verdict", "")).lower()
    note = str(args.get("note") or "").strip()
    if verdict not in ("approve", "changes"):
        raise ToolError("verdict must be \"approve\" or \"changes\"")
    if c.mission is None:
        raise ToolError("there is no mission to review")
    tasks = [x for x in board.project_tasks(c.session, c.project.id) if x.mission_id == c.mission.id]
    open_tasks = [x for x in tasks if x.status != "done"]
    if verdict == "approve" and (open_tasks or not tasks):
        refs = ", ".join(board.ref(x) for x in open_tasks) or "(no tasks yet)"
        raise ToolError(f"not everything is done yet: {refs}. Approve once every task is done.")
    await broadcaster.emit(c.project.run_id, "review_verdict", {
        "verdict": "approve" if verdict == "approve" else "reject", "reasons": [note] if note else [],
    })
    if verdict == "approve":
        # Every finished task's branch goes into main first; a conflict sends that task back.
        merges = await t.supervisor.merge_mission(c.mission.id)
        failed = [m for m in merges if not m.ok]
        if failed:
            return ("Approved, but " + ", ".join(m.branch for m in failed) + " did not merge into main; those tasks "
                    "went back to their authors. Review and approve again once they are done.")
        c.mission.approved = True
        c.session.add(c.mission)
        c.session.commit()
        await t.supervisor.begin_wrapup(c.mission.id, "success")
        merged = f" {len(merges)} branch(es) merged into main." if merges else ""
        return f"Approved.{merged} The lead now writes the final report; you are done."
    lead = lead_of(c.team)
    if lead is not None and lead.id != c.agent.id:
        t.supervisor.deliver(c.session, c.project.id, lead.id, c.agent.id,
                             f"Review: changes needed. {note}", mission_id=c.mission_id)
        return f"Sent your requested changes to {lead.name}, who will plan the fixes."
    return "Noted. Plan the fixes as new tasks."


async def ask_manager(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    question = str(args.get("question", "")).strip()
    if not question:
        raise ToolError("question is empty")
    await broadcaster.emit(c.project.run_id, "agent_message", {
        "from": c.agent.ref(), "to": "manager", "summary": _summary(question), "full_text": question,
    })
    return ("Your question is with the manager. Carry on with what you can; their answer arrives as a message "
            "(you are woken when it does).")


async def remember(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    note = str(args.get("note", "")).strip()
    if not note:
        raise ToolError("note is empty")
    scope = "project" if str(args.get("scope", "me")).lower() == "project" else "me"
    folder = _memory_dir(c.project)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / ("project.md" if scope == "project" else f"{_slug(c.agent.name)}.md")
    with path.open("a", encoding="utf-8") as f:
        f.write(f"- {note.replace(chr(10), ' ')}" + (f" ({c.agent.name})" if scope == "project" else "") + "\n")
    return f"Remembered ({'project memory' if scope == 'project' else 'your memory'})."


async def recall(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    query = str(args.get("query", "")).strip().lower()
    folder = _memory_dir(c.project)
    found = []
    for label, path in (("yours", folder / f"{_slug(c.agent.name)}.md"), ("project", folder / "project.md")):
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip() and (not query or any(w in line.lower() for w in query.split())):
                found.append(f"[{label}] {line.lstrip('- ')}")
    return "\n".join(found[-40:]) or "Nothing remembered yet" + (f" about {query!r}." if query else ".")


async def start_preview(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    """Ask the manager to run a dev server; Aceternal runs it so it outlives this turn."""
    command = str(args.get("command", "")).strip()
    if not command:
        raise ToolError("command is empty, e.g. \"npm run dev -- --port 5180\"")
    port = args.get("port")
    try:
        port = int(port) if port not in (None, "") else None
    except (TypeError, ValueError) as exc:
        raise ToolError("port must be a number") from exc
    if port is not None and not 1024 <= port <= 65535:
        raise ToolError("port must be between 1024 and 65535")
    from app.build.localhost import localize

    root = Path(c.project.path)
    cwd = root / c.agent.workdir if c.agent.workdir else root
    # Reachable only from this computer: bind to 127.0.0.1 (or warn the manager if we can't).
    local = localize(command, cwd)
    request: dict[str, Any] = {"command": local.command,
                               "description": f"Start a dev server for the preview{f' on port {port}' if port else ''}"}
    if local.warning:
        request["warning"] = local.warning
    decision = await t.supervisor.approvals.request(c.agent.id, "Preview", request)
    if decision.get("behavior") != "allow":
        raise ToolError(str(decision.get("message") or "the manager did not allow this preview"))
    command = local.command
    p = await t.supervisor.previews.start(project_id=c.project.id, run_id=c.project.run_id, agent=c.agent.ref(),
                                          command=command, cwd=cwd, port=port)
    if p.status == "failed":
        raise ToolError(f"could not start it: {' '.join(p.log[-3:])}")
    return (f"Starting `{command}`{f' on port {port}' if port else ''}. When it answers, the manager gets an "
            "\"Open preview\" button. It keeps running after your turn; call stop_preview to stop it.")


async def stop_preview(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    stopped = [p for p in t.supervisor.previews.for_project(c.project.id)
               if p.agent["id"] == c.agent.id and await t.supervisor.previews.stop(p.id, f"stopped by {c.agent.name}")]
    return "Stopped your preview." if stopped else "You have no preview running."


async def approval(t: "TeamTools", c: Caller, args: dict[str, Any]) -> str:
    """Claude Code's --permission-prompt-tool: the manager decides (see approvals.py)."""
    import json

    decision = await t.supervisor.approvals.request(
        c.agent.id, str(args.get("tool_name", "")), args.get("input") or {})
    return json.dumps(decision)


TOOLS: list[Tool] = [
    Tool("send_message", "Send a message to a teammate (by name or role), to \"team\" (everyone, read at their "
         "next turn) or to \"manager\" (the human). Direct messages wake the recipient.",
         {"type": "object", "properties": {
             "to": _str(desc="teammate name or role, \"team\" or \"manager\""),
             "text": _str(desc="the message"),
             "attachments": {"type": "array", "items": {"type": "string"}, "maxItems": 5,
                             "description": "optional images to pass on: attachment paths you were given "
                                            "(.aceternal/attachments/...) or image files in the project"},
         }, "required": ["to", "text"]},
         send_message),
    Tool("read_inbox", "Read new messages that arrived since your turn started.",
         {"type": "object", "properties": {}}, read_inbox),
    Tool("list_tasks", "List the mission's tasks (T1, T2, ...) with status, assignee, dependencies and what is "
         "blocked.", {"type": "object", "properties": {}}, list_tasks),
    Tool("create_task", "Lead only: add a task to the board. Assigned, unblocked tasks wake their owner.",
         {"type": "object", "properties": {
             "title": _str(desc="short title"), "description": _str(desc="what done looks like"),
             "assignee": _str(desc="teammate name or role"),
             "depends_on": {"type": "array", "items": {"type": "string"}, "description": "task ids, e.g. [\"T1\"]"},
         }, "required": ["title"]}, create_task, who="lead"),
    Tool("update_task", "Move one of your tasks (todo, doing, done) and/or add a note to its history. Blocked "
         "tasks cannot start.",
         {"type": "object", "properties": {"id": _str(desc="task id, e.g. T3"),
                                           "status": {"type": "string", "enum": ["todo", "doing", "done"]},
                                           "note": _str(desc="what you did or found")}, "required": ["id"]},
         update_task),
    Tool("request_review", "Ask the Reviewer to review a task.",
         {"type": "object", "properties": {"task_id": _str(desc="task id, e.g. T3"),
                                           "note": _str(desc="what to look at")}, "required": ["task_id"]},
         request_review),
    Tool("submit_review", "Final review of the mission (approver only): \"approve\" ends the mission once every "
         "task is done; \"changes\" sends your note to the lead.",
         {"type": "object", "properties": {"verdict": {"type": "string", "enum": ["approve", "changes"]},
                                           "note": _str(desc="why / what must change")}, "required": ["verdict"]},
         submit_review, who="approver"),
    Tool("ask_manager", "Ask the human manager a question (non-blocking; the answer arrives as a message).",
         {"type": "object", "properties": {"question": _str(desc="the question")}, "required": ["question"]},
         ask_manager),
    Tool("remember", "Save a note to memory: scope \"me\" (yours) or \"project\" (shared with the team).",
         {"type": "object", "properties": {"note": _str(desc="the fact to keep"),
                                           "scope": {"type": "string", "enum": ["me", "project"]}},
          "required": ["note"]}, remember),
    Tool("recall", "Search your memory and the project memory (empty query = everything).",
         {"type": "object", "properties": {"query": _str(desc="words to look for")}}, recall),
    Tool("start_preview", "Start a dev server so the manager can try the app (needs their approval). Aceternal runs "
         "it in your folder and keeps it running after your turn; give the port it listens on.",
         {"type": "object", "properties": {"command": _str(desc="e.g. npm run dev -- --port 5180, python -m http.server 8080"),
                                           "port": {"type": "integer", "description": "the port the server listens on"}},
          "required": ["command"]}, start_preview),
    Tool("stop_preview", "Stop the dev server you started with start_preview.", {"type": "object", "properties": {}},
         stop_preview),
    Tool("approval", "Internal: Claude Code uses this to ask the manager for permission. Do not call it yourself.",
         {"type": "object", "properties": {"tool_name": {"type": "string"}, "input": {"type": "object"},
                                           "tool_use_id": {"type": "string"}}, "required": ["tool_name", "input"]},
         approval, who="internal"),
]
BY_NAME = {tool.name: tool for tool in TOOLS}


class TeamTools:
    def __init__(self, supervisor: "AgentSupervisor") -> None:
        self.supervisor = supervisor

    @staticmethod
    def _caller(session: Session, agent_id: str) -> Caller:
        from app.build.supervisor import team_of

        agent = session.get(Agent, agent_id)
        if agent is None or agent.removed_at is not None:
            raise ToolError("you are no longer on the team")
        project = session.get(Project, agent.project_id)
        assert project is not None
        return Caller(session, agent, project, team_of(session, project.id),
                      briefing.active_mission(session, project.id))

    def specs_for(self, agent_id: str) -> list[dict[str, Any]]:
        with Session(get_engine(), expire_on_commit=False) as session:
            c = self._caller(session, agent_id)
            allowed = {"all", "internal"} | ({"lead"} if c.is_lead else set()) | (
                {"approver"} if c.is_approver else set())
            return [{"name": tool.name, "description": tool.description, "inputSchema": tool.schema}
                    for tool in TOOLS if tool.who in allowed]

    async def call(self, agent_id: str, name: str, args: dict[str, Any]) -> str:
        tool = BY_NAME.get(name)
        if tool is None:
            raise ToolError(f"no tool {name!r}")
        with Session(get_engine(), expire_on_commit=False) as session:
            c = self._caller(session, agent_id)
            if tool.who == "lead" and not c.is_lead:
                raise ToolError("only the lead can do that; ask them")
            if tool.who == "approver" and not c.is_approver:
                raise ToolError("only the final reviewer can do that")
            return await tool.handler(self, c, args)
