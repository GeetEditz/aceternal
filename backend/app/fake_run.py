"""Scripted fake runs: realistic event sequences with no LLM calls.

A script is a plain list of `Step`s (wait, then emit one event). Generating it
is pure and deterministic for a given seed, so it can be unit-tested without
any timing; `replay.play` turns it into a live event stream.

The story is benchmark 1 (library management system) in both process models,
so the two can be compared side by side in Race mode:

- Waterfall: every phase runs once over the full scope; bugs surface only after
  the whole system is built and have to travel back up to the Developer.
- Agile: a prioritised backlog delivered in 3 sprints; bugs are caught and fixed
  inside the sprint they were introduced in.
"""

import random
from dataclasses import dataclass, field
from typing import Any

from app.events import AgentRole, ProcessMode

AGENTS: tuple[AgentRole, ...] = ("analyst", "architect", "developer", "tester", "reviewer")
WATERFALL_PHASES = ("requirements", "design", "implementation", "testing", "review")


@dataclass(frozen=True)
class Step:
    delay_s: float  # wait before emitting, at 1x speed
    type: str
    payload: dict[str, Any]


@dataclass
class _Script:
    """Builder that keeps a running scoreboard while appending steps."""

    rng: random.Random
    steps: list[Step] = field(default_factory=list)
    clock_s: float = 0.0
    llm_calls: int = 0
    bugs_open: int = 0
    fix_rounds: int = 0
    sprint: int | None = None
    tests_passed: int | None = None
    tests_failed: int | None = None
    coverage: float | None = None
    quality_score: float | None = None

    # -- primitives ---------------------------------------------------------

    def emit(self, event_type: str, payload: dict[str, Any], delay: float = 0.3) -> None:
        delay = round(delay, 2)
        self.steps.append(Step(delay, event_type, payload))
        self.clock_s += delay

    def wait(self, lo: float, hi: float) -> float:
        return self.rng.uniform(lo, hi)

    def commit_hash(self) -> str:
        return f"{self.rng.getrandbits(28):07x}"

    # -- agent behaviour ----------------------------------------------------

    def status(self, agent: AgentRole, status: str, delay: float = 0.3) -> None:
        self.emit("agent_status", {"agent": agent, "status": status}, delay)

    def start_turn(self, agent: AgentRole) -> None:
        """One agent turn = one `claude -p` run in the real system."""
        self.llm_calls += 1
        self.status(agent, "thinking", self.wait(0.4, 0.9))

    def tool(self, agent: AgentRole, tool: str, args: str, result: str,
             think: tuple[float, float] = (1.0, 2.5), dur: tuple[float, float] = (0.8, 1.8)) -> None:
        self.status(agent, "tool", self.wait(*think))
        self.emit("tool_call", {"agent": agent, "tool": tool, "args_summary": args}, 0.2)
        self.emit("tool_result", {"agent": agent, "tool": tool, "result_summary": result}, self.wait(*dur))
        self.status(agent, "thinking", 0.3)

    def read(self, agent: AgentRole, path: str) -> None:
        self.tool(agent, "read_file", path, f"read {path}", think=(0.6, 1.2), dur=(0.3, 0.7))

    def write(self, agent: AgentRole, path: str, additions: int, deletions: int = 0) -> None:
        self.tool(agent, "write_file", path, f"wrote {path} (+{additions} -{deletions})",
                  think=(2.0, 4.5), dur=(0.4, 0.9))
        self.emit("file_changed", {"path": path, "agent": agent, "commit": self.commit_hash(),
                                   "additions": additions, "deletions": deletions}, 0.3)

    def say(self, sender: AgentRole, to: str, summary: str, full_text: str) -> None:
        self.emit("agent_message", {"from": sender, "to": to, "summary": summary,
                                    "full_text": full_text}, self.wait(1.0, 2.0))

    def run_tests(self, passed: int, failed: int, coverage: float) -> None:
        self.tool("tester", "run_tests", "pytest --cov (sandbox)",
                  f"{passed} passed, {failed} failed, coverage {coverage:.0f}%",
                  think=(1.0, 2.0), dur=(3.0, 5.0))
        self.tests_passed, self.tests_failed, self.coverage = passed, failed, coverage
        self.emit("tests_result", {"passed": passed, "failed": failed, "coverage": coverage}, 0.4)
        self.metrics()

    def quality(self, pylint: float, complexity: float, loc: int) -> None:
        self.tool("reviewer", "quality_report", "pylint + radon",
                  f"pylint {pylint:.1f}/10, avg complexity {complexity:.1f}, {loc} LOC",
                  think=(1.0, 2.0), dur=(2.0, 3.5))
        self.quality_score = pylint
        self.metrics()

    def bug_found(self, bug_id: str, description: str, test_name: str) -> None:
        self.bugs_open += 1
        self.emit("bug_found", {"id": bug_id, "description": description, "test_name": test_name},
                  self.wait(0.6, 1.2))

    def bug_fixed(self, bug_id: str) -> None:
        self.bugs_open -= 1
        self.emit("bug_fixed", {"id": bug_id}, self.wait(0.5, 1.0))

    def backlog(self, items: list[tuple[str, str, int]], status: dict[str, str]) -> None:
        self.emit("backlog_updated", {"items": [
            {"id": i, "title": t, "status": status.get(i, "todo"), "priority": p} for i, t, p in items
        ]}, self.wait(0.6, 1.2))

    def snapshot(self) -> dict[str, Any]:
        return {
            "tests_passed": self.tests_passed, "tests_failed": self.tests_failed,
            "coverage": self.coverage, "quality_score": self.quality_score,
            "bugs_open": self.bugs_open, "fix_rounds": self.fix_rounds, "sprint": self.sprint,
            "llm_calls": self.llm_calls, "elapsed_s": round(self.clock_s, 1),
        }

    def metrics(self) -> None:
        self.emit("metrics_update", {"metrics": self.snapshot()}, 0.2)

    def finish(self, outcome: str = "success") -> list[Step]:
        for agent in AGENTS:
            self.status(agent, "done", 0.15)
        self.emit("run_completed", {"metrics": self.snapshot(), "outcome": outcome}, 1.0)
        return self.steps

    def begin(self, task: str, mode: ProcessMode) -> None:
        self.emit("run_started", {"task": task, "mode": mode}, 0.0)
        for agent in AGENTS:
            self.status(agent, "idle", 0.05)
        self.metrics()


# ---------------------------------------------------------------------------
# Story content (benchmark 1: library management system)
# ---------------------------------------------------------------------------

REQUIREMENTS = [
    "R1 Add and remove books (ISBN, title, author, number of copies)",
    "R2 Register members with a unique member ID",
    "R3 Borrow a book if a copy is available; max 3 books per member",
    "R4 Return a book; returning a book that is not on loan raises an error",
    "R5 Overdue fine of 0.50 per day after a 14-day loan period",
    "R6 Search books by title or author (case-insensitive)",
]

BUGS = {
    "fine": ("Fine is charged on the due date itself (off-by-one day)", "test_no_fine_on_due_date"),
    "limit": ("A member can borrow a 4th book; the 3-book limit is not enforced",
              "test_borrow_limit_is_three"),
    "return": ("Returning a book that was never borrowed does not raise", "test_return_unborrowed_raises"),
    "remove": ("Removing a book with copies on loan silently succeeds", "test_cannot_remove_loaned_book"),
    "search": ("Search is case-sensitive: 'dune' does not find 'Dune'", "test_search_ignores_case"),
}


def waterfall_script(task: str, seed: int | None = None) -> list[Step]:
    s = _Script(random.Random(seed))
    s.begin(task, "waterfall")

    # Phase 1: requirements, the full scope up front.
    s.emit("phase_changed", {"phase": "requirements"}, 0.8)
    s.start_turn("analyst")
    s.write("analyst", "REQUIREMENTS.md", 64)
    s.say("analyst", "architect", "Requirements signed off: 6 requirements, 17 acceptance criteria",
          f"Task: {task}\n\n" + "\n".join(REQUIREMENTS) +
          "\n\nAll requirements are frozen for this release. Change requests go through the manager.")
    s.status("analyst", "done")
    s.metrics()

    # Phase 2: design for the whole system.
    s.emit("phase_changed", {"phase": "design"}, 1.0)
    s.start_turn("architect")
    s.read("architect", "REQUIREMENTS.md")
    s.write("architect", "DESIGN.md", 88)
    s.say("architect", "developer", "Design complete: 4 modules, Library facade over Catalog and Loans",
          "Modules:\n- library/models.py: Book, Member, Loan dataclasses\n"
          "- library/catalog.py: Catalog (add/remove/search)\n"
          "- library/loans.py: LoanService (borrow/return, 3-book limit)\n"
          "- library/fines.py: calculate_fine(loan, today)\n"
          "Errors: LibraryError hierarchy. No I/O; pure in-memory domain.")
    s.status("architect", "done")
    s.metrics()

    # Phase 3: implementation of everything at once.
    s.emit("phase_changed", {"phase": "implementation"}, 1.0)
    s.start_turn("developer")
    s.read("developer", "DESIGN.md")
    for path, adds in [("library/models.py", 42), ("library/catalog.py", 58),
                       ("library/loans.py", 71), ("library/fines.py", 24)]:
        s.write("developer", path, adds)
    s.say("developer", "tester", "Implementation complete: 4 modules, 195 lines, ready for testing",
          "All six requirements are implemented per DESIGN.md. Handing over the full build.")
    s.status("developer", "done")
    s.metrics()

    # Phase 4: testing, written independently from the requirements.
    s.emit("phase_changed", {"phase": "testing"}, 1.0)
    s.start_turn("tester")
    s.read("tester", "REQUIREMENTS.md")
    s.write("tester", "tests/test_catalog.py", 46)
    s.write("tester", "tests/test_loans.py", 63)
    s.write("tester", "tests/test_fines.py", 38)
    s.run_tests(passed=14, failed=3, coverage=71.0)
    for n, key in enumerate(["fine", "limit", "return"], start=1):
        s.bug_found(f"BUG-{n}", *BUGS[key])
    s.metrics()
    s.say("tester", "developer", "Bug report: 3 failing acceptance tests (R3, R4, R5)",
          "BUG-1 test_no_fine_on_due_date: fine charged on day 14\n"
          "BUG-2 test_borrow_limit_is_three: 4th borrow accepted\n"
          "BUG-3 test_return_unborrowed_raises: no LibraryError raised\n"
          "Found only now because testing starts after the full build (late feedback).")
    s.status("tester", "idle")

    # Fix rounds: each round goes back up the Tower to the Developer.
    rounds = [
        (["BUG-1", "BUG-3"], [("library/fines.py", 3, 2), ("library/loans.py", 6, 1)], (16, 1, 82.0)),
        (["BUG-2"], [("library/loans.py", 4, 2)], (17, 0, 88.0)),
    ]
    for fixed, edits, (passed, failed, cov) in rounds:
        s.fix_rounds += 1
        s.emit("phase_changed", {"phase": "implementation"}, 1.2)
        s.start_turn("developer")
        s.read("developer", "library/loans.py")
        for path, adds, dels in edits:
            s.write("developer", path, adds, dels)
        s.say("developer", "tester", f"Fix round {s.fix_rounds}: addressed {', '.join(fixed)}",
              f"Patched {', '.join(p for p, _, _ in edits)}. Please re-run the suite.")
        s.status("developer", "done")
        s.metrics()

        s.emit("phase_changed", {"phase": "testing"}, 1.0)
        s.start_turn("tester")
        s.run_tests(passed=passed, failed=failed, coverage=cov)
        for bug in fixed:
            s.bug_fixed(bug)
        s.metrics()
        verdict = "All 17 tests pass" if failed == 0 else f"{failed} test still failing: BUG-2 open"
        s.say("tester", "developer" if failed else "reviewer", f"Re-test after round {s.fix_rounds}: {verdict}",
              f"{passed} passed, {failed} failed, coverage {cov:.0f}%.")
        s.status("tester", "done" if failed == 0 else "idle")

    # Phase 5: review of the finished product.
    s.emit("phase_changed", {"phase": "review"}, 1.0)
    s.start_turn("reviewer")
    s.read("reviewer", "library/loans.py")
    s.quality(pylint=8.7, complexity=3.1, loc=203)
    s.emit("review_verdict", {"verdict": "approve", "reasons": [
        "All 17 acceptance tests pass; coverage 88%",
        "pylint 8.7/10, average complexity 3.1",
        "Design followed; errors use the LibraryError hierarchy",
    ]}, s.wait(1.5, 2.5))
    s.say("reviewer", "manager", "Release approved after 2 fix rounds",
          "The build is approved. Three defects were found late, after the full build, "
          "and needed two round trips back to implementation.")
    return s.finish("success")


BACKLOG = [
    ("B1", "Book catalogue: add and remove books", 1),
    ("B2", "Member registration", 2),
    ("B3", "Borrow books with a 3-book limit", 3),
    ("B4", "Return books and overdue fines", 4),
    ("B5", "Search by title or author", 5),
    ("B6", "Member statement with outstanding fines", 6),
]


def agile_script(task: str, seed: int | None = None) -> list[Step]:
    s = _Script(random.Random(seed))
    s.begin(task, "agile")
    status: dict[str, str] = {}
    titles = {i: t for i, t, _ in BACKLOG}

    # Backlog creation: the Analyst slices the task into prioritised user stories.
    s.emit("phase_changed", {"phase": "backlog"}, 0.8)
    s.start_turn("analyst")
    s.write("analyst", "BACKLOG.md", 48)
    s.backlog(BACKLOG, status)
    s.say("analyst", "team", "Product backlog ready: 6 user stories, highest value first",
          f"Task: {task}\n\n" + "\n".join(f"{i} (P{p}) {t}" for i, t, p in BACKLOG))
    s.status("analyst", "idle")
    s.metrics()

    # (sprint items, bugs found in-sprint, files, tests after first run, review verdict)
    sprints: list[dict[str, Any]] = [
        {"items": ["B1", "B2"], "bugs": ["remove"], "files": [("library/models.py", 30), ("library/catalog.py", 41)],
         "tests": (7, 1, 79.0), "after_fix": (8, 0, 86.0), "verdict": "approve", "rejected": []},
        {"items": ["B3", "B4"], "bugs": ["limit", "fine"], "files": [("library/loans.py", 64), ("library/fines.py", 22)],
         "tests": (11, 2, 77.0), "after_fix": (13, 0, 84.0), "verdict": "reject", "rejected": ["B4"],
         "approval": True},
        {"items": ["B4", "B5", "B6"], "bugs": ["search"],
         "files": [("library/fines.py", 9), ("library/catalog.py", 18), ("library/statements.py", 33)],
         "tests": (18, 1, 85.0), "after_fix": (19, 0, 91.0), "verdict": "approve", "rejected": []},
    ]
    standups = [
        {"analyst": "Backlog groomed; B1 and B2 have acceptance criteria",
         "architect": "Sketching models and the catalogue slice",
         "developer": "Starting B1 once the slice design lands",
         "tester": "Writing catalogue tests straight from the criteria",
         "reviewer": "Will review the first increment at sprint end"},
        {"analyst": "Clarified loan period (14 days) and fine rate for B4",
         "architect": "Adding LoanService on top of the sprint 1 models",
         "developer": "B1/B2 shipped; picking up borrow limit next",
         "tester": "Sprint 1 suite green; extending to loans and fines",
         "reviewer": "Sprint 1 approved; watching fine-calculation complexity"},
        {"analyst": "B4 carried over; B5 and B6 are small",
         "architect": "Search stays in Catalog; statements get their own module",
         "developer": "Refactoring calculate_fine as the reviewer asked",
         "tester": "Adding the missing fine-cap test first",
         "reviewer": "Expecting the B4 rework to drop complexity below 5"},
    ]

    bug_no = 0
    for n, sp in enumerate(sprints, start=1):
        s.sprint = n
        items: list[str] = sp["items"]

        # Sprint planning + stand-up huddle.
        s.emit("phase_changed", {"phase": "sprint planning"}, 1.2)
        s.emit("sprint_started", {"sprint": n, "backlog_items": items}, 0.8)
        for i in items:
            status[i] = "doing"
        s.backlog(BACKLOG, status)
        s.emit("phase_changed", {"phase": "standup"}, 0.8)
        s.emit("standup", {"updates": [{"agent": a, "update": u} for a, u in standups[n - 1].items()]},
               s.wait(2.0, 3.0))
        s.metrics()

        # Design just this slice.
        s.emit("phase_changed", {"phase": "design"}, 1.0)
        s.start_turn("architect")
        s.write("architect", "DESIGN.md", 18 + 4 * len(items), 2 if n > 1 else 0)
        s.say("architect", "developer", f"Slice design for {', '.join(items)}",
              "\n".join(f"- {i}: {titles[i]}" for i in items))
        s.status("architect", "idle")

        # Build the increment.
        s.emit("phase_changed", {"phase": "implementation"}, 0.8)
        s.start_turn("developer")
        if sp.get("approval"):
            s.status("developer", "blocked", 1.0)
            s.emit("approval_request", {
                "agent": "developer", "action": "Add dependency python-dateutil",
                "reason": "Due-date arithmetic for loans; new dependencies need manager approval",
            }, 0.5)
            s.say("developer", "manager", "Waiting for approval to add python-dateutil",
                  "B4 needs calendar-aware due dates. Requesting approval before touching requirements.txt.")
            s.status("developer", "thinking", s.wait(4.0, 6.0))
            s.say("developer", "team", "Approval granted: adding python-dateutil",
                  "Manager approved the dependency. Continuing with B4.")
            s.write("developer", "requirements.txt", 1)
        for path, adds in sp["files"]:
            s.write("developer", path, adds)
        s.say("developer", "tester", f"Increment {n} ready: {', '.join(items)}",
              "Code for this sprint's stories is committed. Ready for tests.")
        s.status("developer", "idle")

        # Test the increment; quick fixes pair Developer and Tester in-sprint.
        s.emit("phase_changed", {"phase": "testing"}, 0.8)
        s.start_turn("tester")
        s.write("tester", f"tests/test_sprint{n}.py", 30 + 10 * len(items))
        s.run_tests(*sp["tests"])
        ids = []
        for key in sp["bugs"]:
            bug_no += 1
            ids.append(f"BUG-{bug_no}")
            s.bug_found(ids[-1], *BUGS[key])
        s.metrics()
        s.say("tester", "developer", f"Quick fix needed: {', '.join(ids)}",
              "\n".join(f"{b} {BUGS[k][1]}: {BUGS[k][0]}" for b, k in zip(ids, sp["bugs"])))
        s.status("tester", "idle")

        s.fix_rounds += 1
        s.start_turn("developer")
        s.write("developer", sp["files"][0][0], 5, 2)
        s.say("developer", "tester", f"Patched {', '.join(ids)}", "Small fix, same sprint. Re-run please.")
        s.status("developer", "idle")
        s.start_turn("tester")
        s.run_tests(*sp["after_fix"])
        for b in ids:
            s.bug_fixed(b)
        s.metrics()
        s.status("tester", "idle")

        # Sprint review.
        s.emit("phase_changed", {"phase": "sprint review"}, 1.0)
        s.start_turn("reviewer")
        s.quality(pylint=[8.1, 7.6, 8.9][n - 1], complexity=[2.4, 5.8, 3.0][n - 1], loc=[71, 162, 228][n - 1])
        rejected: list[str] = sp["rejected"]
        reasons = (["B4: calculate_fine complexity 11; acceptance criterion 'fine is capped' has no test",
                    "B3 accepted: borrow limit tests pass"]
                   if rejected else [f"Increment {n} meets its acceptance criteria",
                                     f"Coverage {sp['after_fix'][2]:.0f}%, no open bugs"])
        s.emit("review_verdict", {"verdict": sp["verdict"], "reasons": reasons}, s.wait(1.5, 2.5))
        done = [i for i in items if i not in rejected]
        for i in done:
            status[i] = "done"
        for i in rejected:
            status[i] = "todo"
        s.backlog(BACKLOG, status)
        s.say("reviewer", "team", f"Sprint {n} review: {len(done)} done"
              + (f", {', '.join(rejected)} back to backlog" if rejected else ""),
              "\n".join(reasons))
        s.status("reviewer", "idle")
        for a in ("analyst", "architect", "developer", "tester"):
            s.status(a, "idle", 0.1)
        s.emit("sprint_ended", {"sprint": n, "backlog_items": done}, 1.0)
        s.metrics()

    return s.finish("success")


def build_script(mode: ProcessMode, task: str, seed: int | None = None) -> list[Step]:
    return waterfall_script(task, seed) if mode == "waterfall" else agile_script(task, seed)
