"""What agents are told: default instructions per role, process rules, team rules, briefs."""

from typing import Any

from sqlmodel import Session, col, select

from app.models import Agent, Mission

ACTIVE = ("running", "paused", "wrapping_up")


def active_mission(session: Session, project_id: str) -> Mission | None:
    """The project's mission that is not finished yet (at most one)."""
    return session.exec(
        select(Mission).where(Mission.project_id == project_id, col(Mission.status).in_(ACTIVE))
        .order_by(col(Mission.created_at).desc())
    ).first()

DEFAULT_INSTRUCTIONS: dict[str, str] = {
    "ace": "Turn the goal into small tasks with clear owners and dependencies. Keep everyone unblocked, "
           "answer the team's questions, and report back to me at the end.",
    "analyst": "Write the requirements and acceptance criteria (REQUIREMENTS.md) before anyone builds. "
               "Keep them short and testable.",
    "architect": "Design the structure: files, modules and interfaces (DESIGN.md). Keep it simple and "
                 "tell the Developer when the design is ready.",
    "developer": "Implement your tasks in small, clean steps. When something is ready, tell the Tester "
                 "exactly what to test.",
    "tester": "Write and run tests for each finished task. Report bugs to the Developer with exact steps; "
              "confirm when everything passes.",
    "reviewer": "Review finished work for correctness and clarity. Approve the mission only when every "
                "task is done and good.",
}

PROCESS_RULES: dict[str, str] = {
    "free": "Free: Ace assigns tasks freely and the team works on them in dependency order.",
    "agile": "Agile: work in short sprints. Ace plans sprint 1 as a few tasks that give a small working "
             "increment, posts a one-line stand-up to the team (send_message to \"team\") when a sprint starts, "
             "and plans the next sprint when the current one is done.",
    "waterfall": "Waterfall: work in phases, strictly in order: requirements (Analyst) -> design (Architect) "
                 "-> implementation (Developer) -> testing (Tester) -> review (Reviewer). Ace creates the tasks "
                 "of each phase depending on all tasks of the previous phase, so no phase starts early.",
}

PROCESS_LABEL = {"free": "Free", "agile": "Agile", "waterfall": "Waterfall"}

ROLE_LABEL = {"ace": "lead", "analyst": "analyst", "architect": "architect", "developer": "developer",
              "tester": "tester", "reviewer": "reviewer"}


def default_instructions(role: str) -> str:
    return DEFAULT_INSTRUCTIONS.get(role, "Do the tasks assigned to you and keep the team informed.")


def team_rules(agent: Agent, *, is_lead: bool, is_approver: bool) -> str:
    tools = ["send_message", "read_inbox", "list_tasks", "update_task", "request_review", "ask_manager",
             "remember", "recall", "start_preview", "stop_preview"]
    if is_lead:
        tools.insert(2, "create_task")
    if is_approver:
        tools.append("submit_review")
    lines = [
        "Team rules (Aceternal):",
        f"- You work with teammates. Team tools (prefix mcp__team__): {', '.join(tools)}.",
        "- Tasks are called T1, T2, ... Work only on tasks assigned to you (list_tasks shows them). Move a task "
        "to doing when you start and to done when it is finished, with a short note.",
        "- A task is BLOCKED until all its dependencies are done: never start a blocked task.",
        "- Hand work over with send_message, e.g. tell the Tester when code is ready to test. Keep messages "
        "short and concrete; do not send messages that only say thanks or OK.",
        "- When you are waiting for someone, end your turn. You are woken automatically when you get mail or "
        "one of your tasks is unblocked.",
        "- Shell: tests, linters, builds and read-only git commands run straight away. Anything else (installing "
        "packages, network access, deleting files, servers, git push) waits for the manager's approval "
        "automatically; if they deny it, do not retry it: find another way or ask them with ask_manager.",
    ]
    if is_lead:
        lines.append("- As the lead, plan with create_task (assignee = a teammate's name, depends_on = task ids), "
                     "respect each teammate's personal instructions, and do not do their work for them.")
    if is_approver:
        lines.append("- You give the final review: submit_review(verdict=\"approve\" or \"changes\", note) once "
                     "every task is done.")
    return "\n".join(lines)


def roster(team: list[Agent], briefs: dict[str, str]) -> str:
    lines = []
    for a in team:
        lines.append(f"- {a.name} ({ROLE_LABEL.get(a.role, a.role)}): {briefs.get(a.id, default_instructions(a.role))}")
    return "\n".join(lines)


def mission_context(mission: Mission, agent: Agent, team: list[Agent], briefs: dict[str, str]) -> str:
    """Kept in every mission turn's system prompt, so the goal survives long sessions."""
    return "\n".join([
        f"Current mission: {mission.goal}",
        f"Process: {PROCESS_RULES[mission.process]}",
        f"Your personal instructions: {briefs.get(agent.id, default_instructions(agent.role))}",
        "Team:",
        roster(team, briefs),
    ])


def brief_text(mission: Mission, agent: Agent, team: list[Agent], briefs: dict[str, str], *, is_lead: bool) -> str:
    """The first message an agent gets for a mission."""
    parts = [
        f"MISSION BRIEF ({PROCESS_LABEL[mission.process]})",
        f"Goal (shared by the whole team): {mission.goal}",
        f"Your instructions: {briefs.get(agent.id, default_instructions(agent.role))}",
        "Team:",
        roster(team, briefs),
        f"Process: {PROCESS_RULES[mission.process]}",
    ]
    if is_lead:
        parts.append(
            "Start now: break the goal into tasks with create_task, each with an assignee and depends_on where "
            "order matters, respecting everyone's instructions. Assigned, unblocked tasks wake their owner "
            "automatically; add a short send_message when someone needs context. Then end your turn."
        )
    else:
        parts.append("The lead is planning the tasks. Check list_tasks and start on your unblocked tasks.")
    return "\n".join(parts)


def mission_view(mission: Mission, agents: dict[str, Agent], session: Session | None = None) -> dict[str, Any]:
    import json

    from app.build.attachments import ref
    from app.models import Attachment

    def refs(ids: list[str]) -> list[dict[str, Any]]:
        if session is None:
            return []
        return [ref(x) for i in ids if (x := session.get(Attachment, i)) is not None]

    briefs = []
    for b in json.loads(mission.briefs_json):
        a = agents.get(b["agent_id"])
        if a is not None:
            briefs.append({"agent": a.ref(), "instructions": b["instructions"], "attachments": refs(b.get("attachments", []))})
    return {
        "id": mission.id, "goal": mission.goal, "process": mission.process, "status": mission.status,
        "outcome": mission.outcome, "briefs": briefs, "turns_used": mission.turns_used,
        "turn_budget": mission.turn_budget, "summary": mission.summary,
        "attachments": refs(json.loads(mission.attachments_json or "[]")),
    }
