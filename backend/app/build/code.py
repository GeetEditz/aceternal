"""Code view API (Section 14.6): file tree, each agent's branch, diffs per branch and per commit.

Read-only. Everything comes from git (`git ls-tree`, `git show`, `git log`,
`git diff`), so it shows exactly what each branch holds. Refs and paths are
checked before they reach git (no options, no paths outside the repository).
Folders that are not git repositories get a plain file listing instead.
"""

import os
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.build import gitflow
from app.db import get_session
from app.models import Agent, Project, Task

router = APIRouter(prefix="/api")

MAX_FILE_BYTES = 400_000
MAX_DIFF_CHARS = 600_000
SKIP_DIRS = {".git", ".aceternal", "node_modules", "__pycache__", ".venv", "venv", "dist", "build", ".pytest_cache"}
REF_RE = re.compile(r"^(?!-)(?!.*\.\.)[A-Za-z0-9._/@^~-]{1,200}$")
SHA_RE = re.compile(r"^[0-9a-f]{7,40}$")


def _project(session: Session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "project not found")
    return project


def _root(project: Project) -> Path:
    return Path(project.path)


def _ref(root: Path, ref: str | None) -> str:
    """A ref that exists (default: the project folder's branch)."""
    ref = ref or gitflow.main_branch(root)
    if not REF_RE.match(ref):
        raise HTTPException(400, "invalid ref")
    if gitflow.git(root, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}", check=False).returncode != 0:
        raise HTTPException(404, f"no branch or commit {ref}")
    return ref


def _path(path: str) -> str:
    p = path.replace("\\", "/").strip("/")
    if not p or p.startswith("-") or any(part in ("..", "") for part in p.split("/")) or ":" in p:
        raise HTTPException(400, "invalid path")
    return p


def _git(root: Path, *args: str) -> str:
    try:
        return gitflow.git(root, *args).stdout
    except gitflow.GitError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/projects/{project_id}/code/branches")
def branches(project_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    """main first, then each agent's branches (with who and which task)."""
    project = _project(session, project_id)
    root = _root(project)
    if not gitflow.is_repo(root) or gitflow.git(root, "rev-parse", "--verify", "HEAD", check=False).returncode != 0:
        return {"git": False, "main": None, "branches": []}
    main = gitflow.main_branch(root)
    agents = list(session.exec(select(Agent).where(Agent.project_id == project_id)).all())
    by_slug = {gitflow.slug(a.name, a.id): a for a in agents}
    tasks = {t.branch: t for t in session.exec(select(Task).where(Task.project_id == project_id)).all() if t.branch}
    out = []
    fmt = "%(refname:short)%00%(objectname:short)%00%(committerdate:iso-strict)%00%(subject)"
    for line in _git(root, "for-each-ref", "--sort=-committerdate", f"--format={fmt}", "refs/heads").splitlines():
        name, head, date, subject = (line.split("\x00") + ["", "", "", ""])[:4]
        agent, task = None, tasks.get(name)
        m = re.match(r"^aceternal/([^/]+)/(.+)$", name)
        if m:
            a = by_slug.get(m.group(1))
            agent = a.ref() if a else None
        counts = gitflow.git(root, "rev-list", "--left-right", "--count", f"{main}...{name}", check=False).stdout.split()
        behind, ahead = (int(counts[0]), int(counts[1])) if len(counts) == 2 else (0, 0)
        out.append({"name": name, "head": head, "date": date, "subject": subject, "agent": agent,
                    "task": {"id": task.id, "ref": f"T{task.number}", "title": task.title} if task else None,
                    "ahead": ahead, "behind": behind, "main": name == main})
    out.sort(key=lambda b: (not b["main"], b["agent"] is None, b["name"]))
    return {"git": True, "main": main, "branches": out}


def _walk(root: Path) -> list[str]:
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for f in sorted(filenames):
            files.append(Path(dirpath, f).relative_to(root).as_posix())
            if len(files) >= 5000:
                return files
    return files


@router.get("/projects/{project_id}/code/tree")
def tree(project_id: str, ref: str | None = None, session: Session = Depends(get_session)) -> dict[str, Any]:
    project = _project(session, project_id)
    root = _root(project)
    if not gitflow.is_repo(root) or gitflow.git(root, "rev-parse", "--verify", "HEAD", check=False).returncode != 0:
        return {"ref": None, "files": _walk(root)}
    r = _ref(root, ref)
    files = [f for f in _git(root, "ls-tree", "-r", "--name-only", r).splitlines() if f]
    return {"ref": r, "files": files}


def _is_binary(data: bytes) -> bool:
    return b"\x00" in data[:8000]


@router.get("/projects/{project_id}/code/file")
def file(project_id: str, path: str, ref: str | None = None, session: Session = Depends(get_session)) -> dict[str, Any]:
    project = _project(session, project_id)
    root = _root(project)
    p = _path(path)
    if gitflow.is_repo(root) and gitflow.git(root, "rev-parse", "--verify", "HEAD", check=False).returncode == 0:
        r = _ref(root, ref)
        try:
            res = gitflow.git(root, "show", f"{r}:{p}")
        except gitflow.GitError as exc:
            raise HTTPException(404, f"{p} is not on {r}") from exc
        data = res.stdout.encode("utf-8", "replace")
    else:
        full = (root / p).resolve()
        if not full.is_relative_to(root.resolve()) or not full.is_file():
            raise HTTPException(404, "file not found")
        data = full.read_bytes()
    if _is_binary(data):
        return {"path": p, "binary": True, "text": "", "truncated": False, "size": len(data)}
    truncated = len(data) > MAX_FILE_BYTES
    return {"path": p, "binary": False, "text": data[:MAX_FILE_BYTES].decode("utf-8", "replace"),
            "truncated": truncated, "size": len(data)}


@router.get("/projects/{project_id}/code/commits")
def commits(project_id: str, ref: str | None = None, only_branch: bool = True, limit: int = 50,
            session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    """Commits on a branch: by default only those not on main (what the agent did)."""
    project = _project(session, project_id)
    root = _root(project)
    if not gitflow.is_repo(root):
        return []
    r = _ref(root, ref)
    main = gitflow.main_branch(root)
    span = f"{main}..{r}" if only_branch and r != main else r
    fmt = "%H%x00%h%x00%an%x00%aI%x00%s"
    out = []
    raw = _git(root, "log", f"-n{max(1, min(limit, 200))}", f"--format={fmt}", "--shortstat", span)
    for block in re.split(r"\n(?=[0-9a-f]{40}\x00)", raw.strip()):
        if not block.strip():
            continue
        head, _, stat = block.partition("\n")
        parts = head.split("\x00")
        if len(parts) < 5:
            continue
        m = re.search(r"(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?", stat)
        out.append({"sha": parts[0], "short": parts[1], "author": parts[2], "date": parts[3], "subject": parts[4],
                    "files": int(m.group(1)) if m else 0, "additions": int(m.group(2) or 0) if m else 0,
                    "deletions": int(m.group(3) or 0) if m else 0})
    return out


def parse_diff(text: str) -> list[dict[str, Any]]:
    """A unified diff split per file: path, status, +/- counts and the patch."""
    files = []
    for chunk in re.split(r"^(?=diff --git )", text, flags=re.M):
        if not chunk.startswith("diff --git "):
            continue
        m = re.match(r"diff --git a/(.+?) b/(.+)$", chunk.splitlines()[0])
        old, new = (m.group(1), m.group(2)) if m else ("", "")
        status = "modified"
        if "\nnew file mode" in chunk:
            status = "added"
        elif "\ndeleted file mode" in chunk:
            status = "deleted"
        elif "\nrename from" in chunk:
            status = "renamed"
        body = chunk.split("\n@@", 1)
        patch = "@@" + body[1] if len(body) > 1 else ""
        adds = sum(1 for line in patch.splitlines() if line.startswith("+") and not line.startswith("+++"))
        dels = sum(1 for line in patch.splitlines() if line.startswith("-") and not line.startswith("---"))
        files.append({"path": new if status != "deleted" else old, "old_path": old, "status": status,
                      "additions": adds, "deletions": dels, "binary": "Binary files" in chunk and not patch,
                      "patch": patch})
    return files


@router.get("/projects/{project_id}/code/diff")
def diff(project_id: str, ref: str | None = None, commit: str | None = None,
         session: Session = Depends(get_session)) -> dict[str, Any]:
    """What a branch changes compared with main (`main...branch`), or what one commit changed."""
    project = _project(session, project_id)
    root = _root(project)
    if not gitflow.is_repo(root):
        raise HTTPException(400, "this project is not a git repository")
    if commit:
        if not SHA_RE.match(commit):
            raise HTTPException(400, "invalid commit")
        text = _git(root, "show", "--format=", "--patch", "--find-renames", commit)
        title = _git(root, "log", "-1", "--format=%h %s", commit).strip()
    else:
        r = _ref(root, ref)
        main = gitflow.main_branch(root)
        text = _git(root, "diff", "--find-renames", f"{main}...{r}") if r != main else ""
        title = f"{r} compared with {main}"
    truncated = len(text) > MAX_DIFF_CHARS
    return {"title": title, "files": parse_diff(text[:MAX_DIFF_CHARS]), "truncated": truncated}
