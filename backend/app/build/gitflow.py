"""Git workflow (Section 14.6): a worktree and branches per agent, merges into main.

- At hire, Developers, Testers, Analysts and Architects get their own worktree
  at <project>/.aceternal/worktrees/<slug> (the .aceternal folder is
  gitignored) on branch aceternal/<slug>/home. The lead (the integrator) and the
  Reviewer work in the project folder on the main branch. Agents whose Claude
  Code session already started keep their folder: a session belongs to the
  folder it was started in.
- When an agent starts a task, its worktree switches to a fresh branch
  aceternal/<slug>/T<n> from main, with the branches of the tasks it depends
  on merged in (so the Tester has the Developer's code before main does).
- When the task is done, Aceternal commits whatever the agent left uncommitted.
- When the mission's final review approves, every finished task branch is
  merged into main in task order. A conflict aborts that merge, reopens the
  task and tells its author which files clash.

Only Aceternal runs these git commands (never the agents' generated code).
Projects that are not git repositories, or machines without git, keep every
agent in the project folder.
"""

import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

WORKTREE_ROLES = {"developer", "tester", "analyst", "architect"}
AUTHOR_EMAIL = "agent@aceternal.local"


class GitError(RuntimeError):
    pass


@dataclass(frozen=True)
class MergeResult:
    ok: bool
    branch: str
    conflicts: list[str]
    detail: str = ""


def git(cwd: Path, *args: str, check: bool = True, timeout: float = 60) -> subprocess.CompletedProcess[str]:
    try:
        res = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=timeout,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise GitError(f"git {' '.join(args)} failed: {exc}") from exc
    if check and res.returncode != 0:
        raise GitError((res.stderr or res.stdout).strip()[:500] or f"git {args[0]} failed")
    return res


def available() -> bool:
    return shutil.which("git") is not None


def is_repo(path: Path) -> bool:
    if not available() or not (path / ".git").exists():
        return False
    return git(path, "rev-parse", "--is-inside-work-tree", check=False).stdout.strip() == "true"


def slug(name: str, agent_id: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "agent"
    return f"{base}-{agent_id[:4]}"


def main_branch(root: Path) -> str:
    """The branch the project folder is on (main, master, ...)."""
    name = git(root, "rev-parse", "--abbrev-ref", "HEAD", check=False).stdout.strip()
    if name and name != "HEAD":
        return name
    return git(root, "symbolic-ref", "--short", "HEAD", check=False).stdout.strip() or "main"


def ensure_first_commit(root: Path) -> None:
    """Worktrees need a commit to branch from; a brand-new repository gets an empty one."""
    if git(root, "rev-parse", "--verify", "HEAD", check=False).returncode != 0:
        git(root, "-c", f"user.name=Aceternal", "-c", f"user.email={AUTHOR_EMAIL}",
            "commit", "--allow-empty", "-q", "-m", "Aceternal: start")


def wants_worktree(role: str) -> bool:
    return role in WORKTREE_ROLES


def create_worktree(root: Path, name: str, agent_id: str) -> str:
    """Create the agent's worktree; returns its path relative to the project folder."""
    ensure_first_commit(root)
    s = slug(name, agent_id)
    rel = f".aceternal/worktrees/{s}"
    target = root / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    # Its own starting branch; task branches sit next to it (aceternal/<slug>/T<n>).
    git(root, "worktree", "add", "-q", "-B", f"aceternal/{s}/home", str(target), main_branch(root))
    return rel


def _commit_all(cwd: Path, message: str, author: str) -> bool:
    git(cwd, "add", "-A")
    if not git(cwd, "status", "--porcelain").stdout.strip():
        return False
    git(cwd, "-c", f"user.name={author} (Aceternal)", "-c", f"user.email={AUTHOR_EMAIL}", "commit", "-q", "-m", message)
    return True


def start_task(root: Path, workdir: str, agent_name: str, agent_id: str, ref: str, dep_branches: list[str]) -> tuple[str, list[str]]:
    """Switch the worktree to a fresh task branch from main, with dependencies merged in.

    Returns (branch, notes): notes say what could not be merged (a conflict), for the agent.
    """
    cwd = root / workdir
    branch = f"aceternal/{slug(agent_name, agent_id)}/{ref}"
    _commit_all(cwd, "work in progress (saved by Aceternal before switching tasks)", agent_name)
    git(cwd, "checkout", "-q", "-B", branch, main_branch(root))
    notes = []
    for dep in dep_branches:
        res = git(cwd, "-c", f"user.name={agent_name} (Aceternal)", "-c", f"user.email={AUTHOR_EMAIL}",
                  "merge", "--no-edit", "-q", dep, check=False)
        if res.returncode != 0:
            files = conflicted(cwd)
            git(cwd, "merge", "--abort", check=False)
            notes.append(f"could not merge {dep} (conflicts in {', '.join(files) or 'some files'})")
    return branch, notes


def finish_task(root: Path, workdir: str, agent_name: str, ref: str, title: str) -> bool:
    """Commit what the agent left uncommitted on its task branch. True if there was anything."""
    return _commit_all(root / workdir, f"{ref}: {title}", agent_name)


def current_branch(root: Path, workdir: str) -> str:
    return git(root / workdir, "branch", "--show-current").stdout.strip()


def conflicted(cwd: Path) -> list[str]:
    out = git(cwd, "diff", "--name-only", "--diff-filter=U", check=False).stdout
    return [line for line in out.splitlines() if line.strip()]


def merge_into_main(root: Path, branch: str, message: str) -> MergeResult:
    """Merge a task branch into the project folder's branch (no fast-forward, so history shows the task)."""
    if git(root, "rev-parse", "--verify", branch, check=False).returncode != 0:
        return MergeResult(ok=False, branch=branch, conflicts=[], detail="branch not found")
    res = git(root, "-c", "user.name=Aceternal", "-c", f"user.email={AUTHOR_EMAIL}",
              "merge", "--no-ff", "--no-edit", "-m", message, branch, check=False)
    if res.returncode == 0:
        return MergeResult(ok=True, branch=branch, conflicts=[])
    files = conflicted(root)
    git(root, "merge", "--abort", check=False)
    detail = (res.stderr or res.stdout).strip()[:300]
    return MergeResult(ok=False, branch=branch, conflicts=files, detail=detail)


def prune(root: Path) -> None:
    """Forget worktrees whose folders are gone (after a project is removed from Aceternal)."""
    if is_repo(root):
        git(root, "worktree", "prune", check=False)
