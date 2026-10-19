"""Projects: create a new folder (+ git init) or open an existing one (Section 14.1)."""

import re
import shutil
import subprocess
import uuid
from pathlib import Path

from sqlmodel import Session, select

from app.models import Project, Run, utcnow

ACETERNAL_DIR = ".aceternal"


class ProjectError(ValueError):
    pass


def slugify(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", name.strip()).strip("-.")
    if not slug:
        raise ProjectError("project name must contain letters or digits")
    return slug


def ensure_aceternal_dir(path: Path) -> None:
    """Per-project state folder. It ignores itself, so the user's .gitignore stays untouched."""
    folder = path / ACETERNAL_DIR
    folder.mkdir(exist_ok=True)
    gitignore = folder / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text("*\n", encoding="utf-8")


def remove_aceternal_dir(path: Path) -> None:
    """Delete only Aceternal's own folder inside a project; user files stay."""
    folder = (path / ACETERNAL_DIR).resolve()
    if folder.name == ACETERNAL_DIR and folder.parent == path.resolve() and folder.is_dir():
        shutil.rmtree(folder, ignore_errors=True)
        from app.build.gitflow import prune

        prune(path.resolve())  # the agents' worktrees lived in there


def _register(session: Session, name: str, path: Path) -> Project:
    run = Run(id=uuid.uuid4().hex[:12], task=name, mode="free", kind="build", status="open",
              engine="mixed", model=None)
    project = Project(id=uuid.uuid4().hex[:12], name=name, path=str(path), run_id=run.id)
    session.add(run)
    session.add(project)
    session.commit()
    session.refresh(project)
    return project


def create_project(session: Session, name: str, parent_dir: Path) -> Project:
    path = (parent_dir / slugify(name)).resolve()
    if path.exists() and any(path.iterdir()):
        raise ProjectError(f"folder already exists and is not empty: {path}")
    path.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(["git", "init", "-q", "-b", "main"], cwd=path, check=True, capture_output=True)
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ProjectError(f"git init failed: {exc}") from exc
    ensure_aceternal_dir(path)
    return _register(session, name, path)


def open_project(session: Session, raw_path: str) -> Project:
    path = Path(raw_path).expanduser()
    if not path.is_absolute():
        raise ProjectError("please give an absolute folder path")
    path = path.resolve()
    if not path.is_dir():
        raise ProjectError(f"folder not found: {path}")
    existing = session.exec(select(Project).where(Project.path == str(path))).first()
    ensure_aceternal_dir(path)
    if existing:
        existing.last_opened_at = utcnow()
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing
    return _register(session, path.name, path)
