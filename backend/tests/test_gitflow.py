"""Git workflow (14.6): a worktree and branches per agent, merges into main, conflicts back to the author."""

import subprocess
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.build import gitflow
from app.db import get_engine
from app.models import Agent, Project
from tests.test_missions import Scripted, Turn, events, setup_team, start, team_client, use, wait_mission_end  # noqa: F401

pytestmark = pytest.mark.skipif(not gitflow.available(), reason="git is not installed")


def sh(cwd: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True).stdout


def repo(tmp_path: Path) -> Path:
    root = tmp_path / "proj"
    root.mkdir()
    sh(root, "init", "-q", "-b", "main")
    (root / ".aceternal").mkdir()
    (root / ".aceternal" / ".gitignore").write_text("*\n")
    return root


def test_branches_commits_merges_and_conflicts(tmp_path: Path) -> None:
    root = repo(tmp_path)
    dev = gitflow.create_worktree(root, "Dev", "aaaa1111")  # a brand-new repo gets a first commit
    assert dev == ".aceternal/worktrees/dev-aaaa" and (root / dev).is_dir()
    assert gitflow.main_branch(root) == "main"

    branch, notes = gitflow.start_task(root, dev, "Dev", "aaaa1111", "T1", [])
    assert branch == "aceternal/dev-aaaa/T1" and notes == []
    (root / dev / "app.py").write_text("print('hi')\n")
    assert gitflow.finish_task(root, dev, "Dev", "T1", "Write app") is True
    assert gitflow.finish_task(root, dev, "Dev", "T1", "Write app") is False  # nothing new
    assert "T1: Write app" in sh(root / dev, "log", "-1", "--format=%s")

    # The Tester's branch for T2 starts with T1's work merged in.
    tess = gitflow.create_worktree(root, "Tess", "bbbb2222")
    b2, notes = gitflow.start_task(root, tess, "Tess", "bbbb2222", "T2", [branch])
    assert notes == [] and (root / tess / "app.py").read_text() == "print('hi')\n"
    (root / tess / "test_app.py").write_text("def test(): pass\n")
    gitflow.finish_task(root, tess, "Tess", "T2", "Test app")

    assert not (root / "app.py").exists()  # nothing reaches main before the merge
    for b in (branch, b2):
        assert gitflow.merge_into_main(root, b, f"Merge {b}").ok
    assert (root / "app.py").exists() and (root / "test_app.py").exists()

    # Two agents change the same line: the second merge conflicts and is aborted (main stays clean).
    for who, aid, text in (("Ann", "cccc3333", "A\n"), ("Bob", "dddd4444", "B\n")):
        wt = gitflow.create_worktree(root, who, aid)
        gitflow.start_task(root, wt, who, aid, "T9", [])
        (root / wt / "app.py").write_text(text)
        gitflow.finish_task(root, wt, who, "T9", "Change app")
    assert gitflow.merge_into_main(root, "aceternal/ann-cccc/T9", "Merge Ann").ok
    bad = gitflow.merge_into_main(root, "aceternal/bob-dddd/T9", "Merge Bob")
    assert not bad.ok and bad.conflicts == ["app.py"]
    assert sh(root, "status", "--porcelain").strip() == "" and (root / "app.py").read_text() == "A\n"
    assert not gitflow.merge_into_main(root, "aceternal/nope/T1", "x").ok


def test_who_gets_a_worktree(team_client: TestClient) -> None:
    use(team_client, Scripted({}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"), ("Rhea", "reviewer"), ("Tess", "tester"))
    by = {n: a["workdir"] for n, a in agents.items()}
    assert by["Ace"] == "" and by["Rhea"] == ""  # the integrator and the reviewer work on main
    assert by["Dev"].startswith(".aceternal/worktrees/dev-") and by["Tess"].startswith(".aceternal/worktrees/tess-")
    assert (Path(project["path"]) / by["Dev"]).is_dir()
    # A folder that is not a git repository: everyone works in it.
    folder = Path(project["path"]).parent / "plain"
    folder.mkdir()
    plain = team_client.post("/api/projects/open", json={"path": str(folder)}).json()
    dev = team_client.post(f"/api/projects/{plain['id']}/agents", json={"name": "Dev", "role": "developer"}).json()
    assert dev["workdir"] == ""


def _worktree(agent: Agent) -> Path:
    with Session(get_engine()) as session:
        project = session.get(Project, agent.project_id)
        assert project is not None
        return Path(project.path) / agent.workdir


def test_mission_branches_flow_into_main(team_client: TestClient) -> None:
    seen: dict[str, Any] = {}

    async def ace(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Write app", assignee="Dev")
            await turn.call("create_task", title="Test app", assignee="Tess", depends_on=["T1"])
        elif "final report" in turn.prompt:
            await turn.call("send_message", to="manager", text="Merged.")
        return "ok"

    async def dev(turn: Turn) -> str:
        await turn.call("update_task", id="T1", status="doing")
        (_worktree(turn.agent) / "app.py").write_text("def greet():\n    return 'hi'\n")
        await turn.call("update_task", id="T1", status="done")
        return "built"

    async def tess(turn: Turn) -> str:
        if "is unblocked" not in turn.prompt:
            return "waiting"
        await turn.call("update_task", id="T2", status="doing")
        wt = _worktree(turn.agent)
        seen["tess_sees_app"] = (wt / "app.py").exists()  # the dependency's branch was merged in
        (wt / "test_app.py").write_text("from app import greet\n\ndef test(): assert greet() == 'hi'\n")
        await turn.call("update_task", id="T2", status="done")
        return "tested"

    async def rhea(turn: Turn) -> str:
        if "Every task of the mission is done" in turn.prompt:
            seen["review"] = await turn.call("submit_review", verdict="approve")
        return "ok"

    use(team_client, Scripted({"Ace": ace, "Dev": dev, "Tess": tess, "Rhea": rhea}))
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"), ("Tess", "tester"), ("Rhea", "reviewer"))
    mission = start(team_client, project)
    done = wait_mission_end(team_client, mission["id"])
    assert done["outcome"] == "success"
    assert seen["tess_sees_app"] is True
    assert "2 branch(es) merged into main" in seen["review"]
    root = Path(project["path"])
    assert (root / "app.py").exists() and (root / "test_app.py").exists()
    merges = [(e["payload"]["ref"], e["payload"]["ok"]) for e in events(team_client, project, "merge_completed")]
    assert merges == [("T1", True), ("T2", True)]
    log = sh(root, "log", "--format=%s")
    assert "Merge T1: Write app" in log and "T2: Test app" in log
    tasks = sorted(team_client.get(f"/api/projects/{project['id']}/tasks").json(), key=lambda t: t["number"])
    assert [t["status"] for t in tasks] == ["done", "done"]


def test_a_conflict_goes_back_to_its_author(team_client: TestClient) -> None:
    seen: dict[str, Any] = {}

    async def ace(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Version A", assignee="Ann")
            await turn.call("create_task", title="Version B", assignee="Bob")
        return "ok"

    def coder(ref: str, text: str) -> Any:
        async def run(turn: Turn) -> str:
            if "does not merge into main" in turn.prompt:
                seen["told"] = turn.prompt
                return "will fix"
            if ref not in turn.prompt:
                return "nothing"
            await turn.call("update_task", id=ref, status="doing")
            (_worktree(turn.agent) / "config.txt").write_text(text)
            await turn.call("update_task", id=ref, status="done")
            return "done"
        return run

    async def rhea(turn: Turn) -> str:
        if "Every task of the mission is done" in turn.prompt and "review" not in seen:
            seen["review"] = await turn.call("submit_review", verdict="approve")
        return "ok"

    use(team_client, Scripted({"Ace": ace, "Ann": coder("T1", "A\n"), "Bob": coder("T2", "B\n"), "Rhea": rhea}))
    project, _ = setup_team(team_client, ("Ace", "ace"), ("Ann", "developer"), ("Bob", "developer"), ("Rhea", "reviewer"))
    start(team_client, project)
    from tests.test_missions import wait_until

    wait_until(lambda: "told" in seen, timeout=20)
    assert "did not merge into main" in seen["review"]
    assert "conflicts in config.txt" in seen["told"] and "git merge main" in seen["told"]
    merges = [(e["payload"]["ref"], e["payload"]["ok"]) for e in events(team_client, project, "merge_completed")]
    assert merges == [("T1", True), ("T2", False)]
    t2 = next(t for t in team_client.get(f"/api/projects/{project['id']}/tasks").json() if t["number"] == 2)
    assert t2["status"] == "doing"  # reopened for its author
    mission = team_client.get(f"/api/projects/{project['id']}/missions").json()[0]
    # Not approved: it keeps running (or, as here where Bob never fixes it, ends as stalled), never "success".
    assert mission["outcome"] != "success"
    assert (Path(project["path"]) / "config.txt").read_text() == "A\n"


def test_straight_to_done_is_committed_and_the_reviewer_is_told_where(team_client: TestClient) -> None:
    seen: dict[str, Any] = {}

    async def ace(turn: Turn) -> str:
        if "MISSION BRIEF" in turn.prompt:
            await turn.call("create_task", title="Write calc", assignee="Dev")
            await turn.call("create_task", title="Review calc", assignee="Rhea", depends_on=["T1"])
        return "ok"

    async def dev(turn: Turn) -> str:
        if "T1" not in turn.prompt:
            return "nothing"
        (_worktree(turn.agent) / "calc.py").write_bytes(b"def add(a, b):\n    return a + b\n")
        await turn.call("update_task", id="T1", status="done")  # never moved to doing: no task branch made
        return "done"

    async def rhea(turn: Turn) -> str:
        seen.setdefault("prompt", turn.prompt)
        return "ok"

    use(team_client, Scripted({"Ace": ace, "Dev": dev, "Rhea": rhea}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"), ("Rhea", "reviewer"))
    start(team_client, project)
    from tests.test_missions import wait_until

    wait_until(lambda: "prompt" in seen, timeout=20)
    t1 = next(t for t in team_client.get(f"/api/projects/{project['id']}/tasks").json() if t["number"] == 1)
    root = Path(project["path"])
    branch = sh(root / agents["Dev"]["workdir"], "branch", "--show-current").strip()
    assert "T1: Write calc" in sh(root / agents["Dev"]["workdir"], "log", "-1", "--format=%s")  # committed
    assert sh(root / agents["Dev"]["workdir"], "status", "--porcelain").strip() == ""
    # The reviewer is told where the work is before it reaches main.
    assert f"branch {branch}" in seen["prompt"] and "dev-" in seen["prompt"] and "git diff main...<branch>" in seen["prompt"]
    assert t1["status"] == "done"
