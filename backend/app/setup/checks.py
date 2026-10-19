"""First-run engine setup checks (spec 3B): Claude Code CLI, login, Ollama, models, a test turn.

Safety: nothing here installs anything. Install commands are only *returned* for
the UI to show with a Copy button. The single action the app takes itself is
pulling an Ollama model when the user clicks Download. Login status is reduced
to a yes/no: no account details or credentials ever leave this module.
"""

import asyncio
import json
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import httpx

from app.claude_runner import TurnSpec, run_turn

Status = Literal["ok", "missing", "outdated", "error"]
OS = Literal["windows", "macos", "linux"]

TEST_PROMPT = "Reply with only: OK"


@dataclass
class SetupEnv:
    """Everything the checks touch; tests swap in fakes."""

    claude_cmd: list[str] | None
    ollama_url: str
    ollama_min_version: str
    claude_model: str
    work_dir: Path
    transport: httpx.AsyncBaseTransport | None = None
    test_timeout_s: float = 180

    def http(self, timeout: float = 4) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.ollama_url, timeout=timeout, transport=self.transport)


def detect_os() -> OS:
    system = platform.system().lower()
    return "windows" if system.startswith("win") else "macos" if system == "darwin" else "linux"


# Official commands (code.claude.com/docs/en/setup, ollama.com/download), shown, never run.
CLAUDE_INSTALL: dict[OS, list[dict[str, str]]] = {
    "windows": [
        {"label": "PowerShell", "command": "irm https://claude.ai/install.ps1 | iex"},
        {"label": "Command Prompt (CMD)",
         "command": "curl -fsSL https://claude.ai/install.cmd -o install.cmd && install.cmd && del install.cmd"},
        {"label": "or WinGet", "command": "winget install Anthropic.ClaudeCode"},
    ],
    "macos": [
        {"label": "Terminal", "command": "curl -fsSL https://claude.ai/install.sh | bash"},
        {"label": "or Homebrew", "command": "brew install --cask claude-code"},
    ],
    "linux": [{"label": "Terminal", "command": "curl -fsSL https://claude.ai/install.sh | bash"}],
}
CLAUDE_LOGIN = {"label": "Terminal", "command": "claude"}
OLLAMA_INSTALL: dict[OS, list[dict[str, str]]] = {
    "windows": [{"label": "Download the installer", "url": "https://ollama.com/download/OllamaSetup.exe"}],
    "macos": [{"label": "Download the app", "url": "https://ollama.com/download/Ollama.dmg"}],
    "linux": [{"label": "Terminal", "command": "curl -fsSL https://ollama.com/install.sh | sh"}],
}

# Verified on ollama.com/library (2026-10). Sizes are download sizes; RAM is a rough guide.
# Ollama's Claude Code guide asks for a 64k+ context window, so models are listed
# best-fit first; qwen2.5-coder (32K max) is kept only as a small-machine fallback.
# Sizes/contexts verified on ollama.com/library (2026-10).
RECOMMENDED_MODELS: list[dict[str, Any]] = [
    {"name": "qwen3:8b", "size": "5.2 GB", "size_gb": 5.2, "ram": "8 GB+ RAM, or a 6-8 GB GPU", "context": "40K",
     "note": "Small model with real tool calling: the best fit for laptops. Set a 16K+ context in Ollama.",
     "badges": ["tools", "thinking"]},
    {"name": "qwen3:4b", "size": "2.6 GB", "size_gb": 2.6, "ram": "6 GB+ RAM, or a 4 GB GPU", "context": "40K",
     "note": "Smallest model that can still call tools; quick, but weaker on bigger tasks.", "badges": ["tools", "thinking"]},
    {"name": "muse-glimmer", "size": "18 GB", "size_gb": 18.2, "ram": "24 GB VRAM or 32 GB+ unified memory", "context": "128K",
     "note": "Meta's open agent model (Apache 2.0): tuned for tool use and long tasks; Ollama lists Claude Code support.",
     "badges": ["tools", "thinking", "vision"],
     # Not stated on ollama.com ("latest release"); 0.32.7 is the reported first version.
     "min_ollama": "0.32.7",
     "mac_name": "muse-glimmer:30b-mlx", "mac_size": "19 GB"},
    {"name": "gpt-oss:20b", "size": "14 GB", "size_gb": 14.0, "ram": "16 GB+ RAM", "context": "128K",
     "note": "Enough context for Claude Code, good balance of quality and speed.", "badges": ["tools", "thinking"]},
    {"name": "qwen3-coder:30b", "size": "19 GB", "size_gb": 19.0, "ram": "24-32 GB RAM or a strong GPU", "context": "256K",
     "note": "Strong local coder; needs a powerful machine.", "badges": ["tools"]},
    {"name": "qwen2.5-coder:7b", "size": "4.7 GB", "size_gb": 4.7, "ram": "8 GB+ RAM", "context": "32K",
     "note": "Not recommended: in our tests it wrote tool calls as text instead of making them, so it cannot work.",
     "badges": ["tools"]},
]


def recommended_models(os_name: OS, mem: "hardware.Memory | None" = None) -> list[dict[str, Any]]:
    """Per-OS tags (on Apple Silicon Muse Glimmer runs fastest on Ollama's MLX engine), each marked
    by how well it fits this PC's RAM / GPU memory; the best fits come first."""
    from app import hardware

    m_ = mem or hardware.memory()
    order = {"fast": 0, "ok": 1, "tight": 2, "too_large": 3}
    out = []
    for m in RECOMMENDED_MODELS:
        item = {k: v for k, v in m.items() if k not in ("mac_name", "mac_size")}
        if os_name == "macos" and "mac_name" in m:
            item["name"], item["size"] = m["mac_name"], m["mac_size"]
            item["note"] += " Uses Ollama's MLX engine on Apple Silicon."
        f = hardware.fit(float(m["size_gb"]), m_)
        item["fit"], item["fit_label"] = f, hardware.FIT_LABEL[f]
        out.append(item)
    out.sort(key=lambda x: order[x["fit"]])
    return out


def parse_version(text: str) -> tuple[int, ...] | None:
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text)
    return tuple(int(x) for x in m.groups()) if m else None


async def _run(cmd: list[str], timeout: float = 20) -> subprocess.CompletedProcess[str]:
    return await asyncio.to_thread(
        subprocess.run, cmd, capture_output=True, text=True, timeout=timeout,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


# --- Claude Code -----------------------------------------------------------------


async def check_cli(env: SetupEnv) -> dict[str, Any]:
    if not env.claude_cmd:
        return {"status": "missing", "detail": "Claude Code CLI not found on PATH"}
    try:
        out = await _run([*env.claude_cmd, "--version"])
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"status": "missing", "detail": f"could not run claude: {exc}"}
    version = parse_version(out.stdout)
    if out.returncode != 0 or version is None:
        return {"status": "error", "detail": (out.stderr or out.stdout).strip()[:200] or "unexpected output"}
    return {"status": "ok", "version": ".".join(map(str, version)), "detail": out.stdout.strip()[:120]}


async def check_auth(env: SetupEnv) -> dict[str, Any]:
    if not env.claude_cmd:
        return {"status": "missing", "detail": "Install Claude Code first"}
    try:
        out = await _run([*env.claude_cmd, "auth", "status"])
        logged_in = bool(json.loads(out.stdout).get("loggedIn"))
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError, AttributeError):
        return {"status": "error", "detail": "could not read login status"}
    # Only a yes/no leaves this function: never account names, emails or tokens.
    return {"status": "ok" if logged_in else "missing",
            "detail": "Logged in" if logged_in else "Not logged in"}


# --- Ollama ------------------------------------------------------------------------


async def check_ollama(env: SetupEnv) -> dict[str, Any]:
    try:
        async with env.http() as client:
            res = await client.get("/api/version")
            res.raise_for_status()
            version_text = str(res.json().get("version", ""))
    except (httpx.HTTPError, ValueError):
        return {"status": "missing", "url": env.ollama_url, "detail": f"Ollama is not reachable at {env.ollama_url}"}
    version = parse_version(version_text)
    minimum = parse_version(env.ollama_min_version) or (0, 0, 0)
    if version is None or version < minimum:
        return {"status": "outdated", "url": env.ollama_url, "version": version_text,
                "detail": f"Ollama {version_text or '?'} is older than {env.ollama_min_version}"}
    return {"status": "ok", "url": env.ollama_url, "version": version_text, "detail": f"Ollama {version_text}"}


async def list_models(env: SetupEnv) -> dict[str, Any]:
    try:
        async with env.http() as client:
            res = await client.get("/api/tags")
            res.raise_for_status()
            models = res.json().get("models", [])
    except (httpx.HTTPError, ValueError):
        return {"status": "error", "models": [], "detail": "Ollama is not reachable"}
    from app import hardware

    mem = hardware.memory()
    items = []
    for m in models:
        size_gb = float(m.get("size") or 0) / 1e9
        f = hardware.fit(size_gb, mem) if size_gb else "ok"
        items.append({"name": m.get("name") or m.get("model"), "size": m.get("size"), "fit": f,
                      "fit_label": hardware.FIT_LABEL[f]})
    return {"status": "ok" if items else "missing", "models": items,
            "detail": f"{len(items)} model(s) downloaded" if items else "No models downloaded yet"}


async def pull_model(env: SetupEnv, model: str) -> AsyncIterator[bytes]:
    """Proxy Ollama's streamed /api/pull progress as JSON lines (the only action we take)."""
    try:
        async with env.http(timeout=None) as client, client.stream("POST", "/api/pull", json={"model": model}) as res:
            if res.status_code != 200:
                yield (json.dumps({"error": f"Ollama returned {res.status_code}"}) + "\n").encode()
                return
            async for line in res.aiter_lines():
                if line.strip():
                    yield (line.strip() + "\n").encode()
    except httpx.HTTPError as exc:
        yield (json.dumps({"error": f"pull failed: {exc}"}) + "\n").encode()


async def probe_model(env: SetupEnv, model: str) -> str | None:
    """Ask Ollama for one token. Returns Ollama's error text, or None if it works.

    Catches broken installs (e.g. a missing llama-server) in seconds, before a
    Claude Code turn would sit in its retry loop.
    """
    try:
        async with env.http(timeout=180) as client:
            res = await client.post("/api/generate", json={"model": model, "prompt": "OK", "stream": False,
                                                          "options": {"num_predict": 1}})
    except httpx.TimeoutException:
        size = await _model_size_gb(env, model)
        ram = system_memory_gb()
        need = f" (it needs about {size:.0f} GB; this computer has {ram:.0f} GB of RAM)" if size and ram else ""
        return (f"TOO_BIG:{model} did not answer within 3 minutes: it is probably too big for this computer's "
                f"memory{need}. Pick a smaller model")
    except httpx.HTTPError as exc:
        return f"Ollama did not answer: {exc}"
    if res.status_code == 200:
        return None
    try:
        err = str(res.json().get("error", "")) or res.text
    except ValueError:
        err = res.text
    return err.split(" (checked:")[0][:240]


# --- Test turn ---------------------------------------------------------------------


async def test_turn(env: SetupEnv, engine: Literal["claude", "ollama"], model: str | None) -> dict[str, Any]:
    if not env.claude_cmd:
        return {"status": "missing", "detail": "Install Claude Code first"}
    if engine == "ollama" and not model:
        return {"status": "missing", "detail": "Pick a model first"}
    if engine == "ollama" and model:
        problem = await probe_model(env, model)
        if problem and problem.startswith("TOO_BIG:"):
            return {"status": "error", "detail": problem[len("TOO_BIG:"):] + ".", "seconds": 0}
        if problem:
            return {"status": "error", "detail": f"Ollama could not run {model}: {problem}. Update or reinstall Ollama, then check again.",
                    "seconds": 0}
    env.work_dir.mkdir(parents=True, exist_ok=True)
    cwd = Path(tempfile.mkdtemp(prefix="setup-test-", dir=env.work_dir))
    spec = TurnSpec(
        prompt=TEST_PROMPT, cwd=cwd, session_id=str(uuid.uuid4()), resume=False,
        model=model if engine == "ollama" and model else env.claude_model,
        engine=engine, tools=(), timeout_s=env.test_timeout_s, ollama_base_url=env.ollama_url,
    )
    started = time.monotonic()

    async def ignore(_: dict[str, Any]) -> None:
        return None

    result = await run_turn(spec, ignore, claude_cmd=env.claude_cmd)
    shutil.rmtree(cwd, ignore_errors=True)
    seconds = round(time.monotonic() - started, 1)
    if not result.ok:
        return {"status": "error", "detail": result.error or "the test turn failed", "seconds": seconds}
    if engine == "ollama" and model:
        from app.build.vision import MIN_CONTEXT, context_advice, ollama_context_length

        ctx = await ollama_context_length(model)
        if ctx is not None and ctx < MIN_CONTEXT:
            return {"status": "warning", "reply": result.text.strip()[:200], "seconds": seconds, "context": ctx,
                    "detail": f"Replied in {seconds}s, but: {context_advice(ctx)}",
                    "fix": {"windows": f"setx OLLAMA_CONTEXT_LENGTH {MIN_CONTEXT}",
                            "mac": f"launchctl setenv OLLAMA_CONTEXT_LENGTH {MIN_CONTEXT}",
                            "linux": f"systemctl edit ollama  # add: Environment=OLLAMA_CONTEXT_LENGTH={MIN_CONTEXT}"}}
    return {"status": "ok", "reply": result.text.strip()[:200], "seconds": seconds,
            "detail": f"Replied in {seconds}s"}


async def _model_size_gb(env: SetupEnv, model: str) -> float | None:
    try:
        async with env.http() as client:
            res = await client.get("/api/tags")
        for m in res.json().get("models", []):
            if m.get("name") == model:
                return float(m.get("size") or 0) / 1e9 or None
    except (httpx.HTTPError, ValueError):
        pass
    return None


def system_memory_gb() -> float | None:
    """Total RAM, without extra packages."""
    try:
        if sys.platform == "win32":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            return stat.ullTotalPhys / 1e9
        import os

        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1e9
    except (OSError, ValueError, AttributeError):
        return None
