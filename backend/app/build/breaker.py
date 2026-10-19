"""Circuit breaker (Section 14.5): loops, repeated failures and turn caps.

Within a turn, an agent that repeats the same action LOOP_REPEAT times or
hits the same tool error ERROR_REPEAT times is stopped. Across turns,
FAILED_TURNS failed turns in a row count the same way. Each such strike
escalates: 1 = steer (a note telling the agent what it is repeating),
2 = pause (held until the manager resumes it; Ace and the manager are told),
3 = stop (its mail is dropped and Ace is told to reassign its tasks).
A per-agent turn cap per mission pauses the agent too.
"""

from collections import Counter
from dataclasses import dataclass, field

LOOP_REPEAT = 4
ERROR_REPEAT = 3
FAILED_TURNS = 3

LEVELS = ("steer", "pause", "stop")


@dataclass
class TurnWatch:
    """Watches one turn's steps; `tripped` holds the reason once it is looping."""

    actions: Counter[str] = field(default_factory=Counter)
    errors: Counter[str] = field(default_factory=Counter)
    tripped: str | None = None

    def see(self, entry: dict) -> str | None:
        if self.tripped:
            return None
        kind = entry.get("kind")
        if kind == "tool_use":
            sig = f"{entry.get('tool')} {str(entry.get('text', ''))[:200]}".strip()
            self.actions[sig] += 1
            if self.actions[sig] >= LOOP_REPEAT:
                self.tripped = f"repeated `{sig[:120]}` {self.actions[sig]} times in one turn"
        elif kind == "tool_result" and entry.get("is_error"):
            sig = " ".join(str(entry.get("text", "")).split())[:200]
            if sig:
                self.errors[sig] += 1
                if self.errors[sig] >= ERROR_REPEAT:
                    self.tripped = f"hit the same error {self.errors[sig]} times: {sig[:140]}"
        return self.tripped


class Breaker:
    def __init__(self) -> None:
        self.strikes: dict[str, int] = {}
        self.failed: dict[str, int] = {}  # failed turns in a row
        self.held: dict[str, tuple[str, str]] = {}  # agent id -> (level, reason)
        self.mission_turns: Counter[tuple[str, str]] = Counter()  # (mission, agent) -> turns

    def strike(self, agent_id: str) -> str:
        n = self.strikes.get(agent_id, 0) + 1
        self.strikes[agent_id] = n
        return LEVELS[min(n, len(LEVELS)) - 1]

    def turn_failed(self, agent_id: str) -> bool:
        """Count a failed turn; True when it is the FAILED_TURNS-th in a row."""
        n = self.failed.get(agent_id, 0) + 1
        self.failed[agent_id] = n
        if n >= FAILED_TURNS:
            self.failed[agent_id] = 0
            return True
        return False

    def turn_ok(self, agent_id: str) -> None:
        self.failed[agent_id] = 0

    def hold(self, agent_id: str, level: str, reason: str) -> None:
        self.held[agent_id] = (level, reason)

    def release(self, agent_id: str) -> bool:
        """Lift the hold. Strikes stay: after a pause, the next loop stops the agent."""
        self.failed.pop(agent_id, None)
        return self.held.pop(agent_id, None) is not None

    def is_held(self, agent_id: str) -> bool:
        return agent_id in self.held

    def reset(self, agent_ids: list[str]) -> None:
        """A new mission: a clean slate."""
        for a in agent_ids:
            self.release(a)
            self.strikes.pop(a, None)
