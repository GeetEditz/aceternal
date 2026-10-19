"""The Preview station (Section 14.8): a dev server an agent asked for, run by Aceternal.

An agent calls `start_preview(command, port)`. After the manager approves it
(the usual approval dialog; the deny list applies), Aceternal starts the
command itself in the agent's folder, so the server outlives the agent's
turn. As soon as the port answers (or the server prints its URL) a
`preview_ready` event puts "Open preview" in the UI; `preview_stopped`
follows when it is stopped or exits. Servers are stopped with their project
and when the backend shuts down.
"""

import asyncio
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.events import broadcaster

READY_TIMEOUT_S = 90
URL_RE = re.compile(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})[^\s'\"]*")


def shell_command(command: str) -> list[str]:
    """Run like the agents' Bash tool: Git Bash on Windows, /bin/sh elsewhere."""
    if sys.platform == "win32":
        bash = git_bash()
        if bash:
            return [bash, "-lc", command]
        return ["cmd.exe", "/c", command]
    return ["/bin/sh", "-c", command]


def git_bash() -> str | None:
    """Git for Windows' bash (never WSL's bash.exe): found from git.exe, whichever folder it is in."""
    git = shutil.which("git")
    if not git:
        return None
    for parent in Path(git).resolve().parents:
        for candidate in (parent / "bin" / "bash.exe", parent / "usr" / "bin" / "bash.exe"):
            if candidate.is_file() and "system32" not in str(candidate).lower():
                return str(candidate)
    return None


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


@dataclass
class Preview:
    id: str
    project_id: str
    run_id: str
    agent: dict[str, Any]
    command: str
    cwd: str
    port: int | None
    url: str | None = None
    status: str = "starting"  # starting | ready | stopped | failed
    # Answers on this computer's network address too (not only 127.0.0.1)?
    exposed: bool = False
    started_at: float = field(default_factory=time.time)
    log: list[str] = field(default_factory=list)
    proc: subprocess.Popen[bytes] | None = field(default=None, repr=False)

    def view(self) -> dict[str, Any]:
        return {"id": self.id, "agent": self.agent, "command": self.command, "port": self.port, "url": self.url,
                "status": self.status, "started_at": self.started_at, "exposed": self.exposed}


class PreviewManager:
    def __init__(self) -> None:
        self.previews: dict[str, Preview] = {}

    def for_project(self, project_id: str) -> list[Preview]:
        return [p for p in self.previews.values() if p.project_id == project_id]

    async def start(self, *, project_id: str, run_id: str, agent: dict[str, Any], command: str, cwd: Path,
                    port: int | None) -> Preview:
        # One preview per agent: a new one replaces the old.
        for old in [p for p in self.for_project(project_id) if p.agent["id"] == agent["id"] and p.status in ("starting", "ready")]:
            await self.stop(old.id, "replaced by a new preview")
        env = dict(os.environ)
        env["HOST"] = "127.0.0.1"  # dev servers that read HOST stay on this computer
        if port:
            env["PORT"] = str(port)  # many dev servers read it
        p = Preview(id=uuid.uuid4().hex[:10], project_id=project_id, run_id=run_id, agent=agent, command=command,
                    cwd=str(cwd), port=port)
        try:
            p.proc = subprocess.Popen(shell_command(command), cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                                      | getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except OSError as exc:
            p.status = "failed"
            p.log.append(str(exc))
            self.previews[p.id] = p
            return p
        self.previews[p.id] = p
        loop = asyncio.get_running_loop()

        def pump() -> None:
            assert p.proc is not None and p.proc.stdout is not None
            for raw in p.proc.stdout:
                line = raw.decode("utf-8", "replace").rstrip()
                p.log.append(line)
                del p.log[:-200]
                m = URL_RE.search(line)
                if m and p.port is None:
                    p.port = int(m.group(1))
            loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._exited(p)))

        threading.Thread(target=pump, daemon=True).start()
        asyncio.ensure_future(self._watch(p))
        return p

    async def _watch(self, p: Preview) -> None:
        deadline = time.monotonic() + READY_TIMEOUT_S
        while time.monotonic() < deadline and p.status == "starting":
            if p.port and await asyncio.to_thread(port_open, p.port):
                from app.build.localhost import reachable_from_network

                p.status = "ready"
                p.url = f"http://localhost:{p.port}"
                p.exposed = await asyncio.to_thread(reachable_from_network, p.port)
                await broadcaster.emit(p.run_id, "preview_ready", {"agent": p.agent, "url": p.url, "command": p.command})
                return
            if p.proc is not None and p.proc.poll() is not None:
                return  # _exited reports it
            await asyncio.sleep(0.4)
        if p.status == "starting":
            await self.stop(p.id, f"no server answered within {READY_TIMEOUT_S} s")

    async def _exited(self, p: Preview) -> None:
        if p.status in ("stopped", "failed"):
            return
        was_ready = p.status == "ready"
        p.status = "stopped" if was_ready else "failed"
        tail = next((line for line in reversed(p.log) if line.strip()), "")
        await broadcaster.emit(p.run_id, "preview_stopped", {
            "agent": p.agent, "url": p.url or "", "reason": "the server exited" + (f": {tail[:200]}" if tail else ""),
        })

    async def stop(self, preview_id: str, reason: str = "stopped by the manager") -> bool:
        p = self.previews.get(preview_id)
        if p is None or p.status in ("stopped", "failed"):
            return False
        p.status = "stopped"
        if p.proc is not None and p.proc.poll() is None:
            await asyncio.to_thread(_kill_tree, p.proc)
        await broadcaster.emit(p.run_id, "preview_stopped", {"agent": p.agent, "url": p.url or "", "reason": reason})
        return True

    async def stop_project(self, project_id: str) -> None:
        for p in self.for_project(project_id):
            await self.stop(p.id, "the project was removed")

    async def shutdown(self) -> None:
        for p in list(self.previews.values()):
            if p.proc is not None and p.proc.poll() is None:
                await asyncio.to_thread(_kill_tree, p.proc)


def _kill_tree(proc: subprocess.Popen[bytes]) -> None:
    from app.claude_runner import _kill_tree as kill

    kill(proc)
