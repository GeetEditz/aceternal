"""The one place that launches Claude Code (Section 3A).

Every agent turn is one non-interactive run:

    claude -p --output-format stream-json --verbose
           (--session-id <uuid> | --resume <uuid>) --model <m> ...   < prompt on stdin

Agents never build CLI commands themselves; they describe a turn with a
`TurnSpec` and receive translated session entries through a callback.

The stream is read on a background thread (works with any asyncio event loop
on Windows), each JSON line is translated into our own `session_entry`
payloads, and the final `result` line becomes a `TurnResult`.
"""

import asyncio
import base64
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

Engine = Literal["claude", "ollama"]

# Build Mode tools. `--restricted` confines the file tools to the working
# directory and ignores the host's user/project settings. Bash is available,
# but until the approval system lands (H3) only the commands allowed by
# `TurnSpec.allowed_tools` run; anything else is denied automatically.
BUILD_TOOLS: tuple[str, ...] = ("Read", "Edit", "Write", "Glob", "Grep", "Bash")
H1_BUILD_TOOLS = BUILD_TOOLS

MAX_RESULT_CHARS = 2000
# Images go in as base64 content blocks on stdin (--input-format stream-json).
# Claude Code caps piped stdin at 10 MB, so inline at most this much; images
# beyond it are still listed by path in the prompt for the Read tool.
MAX_INLINE_IMAGE_BYTES = 6 * 1024 * 1024
# Claude Code retries failed API calls itself (up to ~10 times with growing
# delays). Server errors (5xx) rarely recover, so stop after this many and
# report the error; rate limits (429) are left to Claude Code's own backoff.
MAX_SERVER_ERROR_RETRIES = 3


@dataclass(frozen=True)
class TurnSpec:
    prompt: str
    cwd: Path
    session_id: str
    resume: bool  # False on the very first turn of a session
    model: str
    engine: Engine = "claude"
    append_system_prompt: str | None = None
    tools: Sequence[str] = BUILD_TOOLS
    # Permission rules that run without asking (e.g. "mcp__team", "Bash(git status)").
    allowed_tools: Sequence[str] = ()
    # JSON for --mcp-config (the team MCP server); None = no MCP servers.
    mcp_config: str | None = None
    # MCP tool that answers permission prompts (e.g. "mcp__team__approval");
    # None = anything not allowed is denied automatically.
    permission_prompt_tool: str | None = None
    # Stream text as it is written (--include-partial-messages).
    stream_partial: bool = False
    # How long a pending approval may keep an MCP call open (ms).
    mcp_tool_timeout_ms: int = 960_000
    # Images to show the model this turn: (media type, file path).
    images: Sequence[tuple[str, Path]] = ()
    # Extra folders the file tools may read (e.g. the attachments, for agents in a worktree).
    add_dirs: Sequence[Path] = ()
    timeout_s: float = 600
    ollama_base_url: str = "http://localhost:11434"


@dataclass
class TurnResult:
    ok: bool
    text: str = ""
    session_id: str | None = None
    cost_usd: float = 0.0
    num_turns: int = 0
    duration_ms: int = 0
    usage: dict[str, Any] = field(default_factory=dict)
    error: str | None = None


# A session entry without agent_id (the caller adds it).
Entry = dict[str, Any]
OnEntry = Callable[[Entry], Awaitable[None]]
# Live-only text as the model writes it: (block kind "text" | "thinking", delta).
OnDelta = Callable[[str, str], Awaitable[None]]


def find_claude(configured: str = "") -> str | None:
    return configured or shutil.which("claude")


def build_command(spec: TurnSpec, claude_cmd: Sequence[str]) -> list[str]:
    """`claude_cmd` is the executable (normally just [path to claude])."""
    cmd = [
        *claude_cmd, "-p",
        *(["--input-format", "stream-json"] if spec.images else []),
        "--output-format", "stream-json", "--verbose",
        "--model", spec.model,
        "--restricted",
        "--strict-mcp-config",
        "--tools", ",".join(spec.tools),
        "--permission-mode", "acceptEdits",
    ]
    if spec.permission_prompt_tool:
        cmd += ["--permission-prompts", "host", "--permission-prompt-tool", spec.permission_prompt_tool]
    else:
        cmd += ["--permission-prompts", "none"]
    if spec.stream_partial:
        cmd += ["--include-partial-messages"]
    for d in spec.add_dirs:
        cmd += ["--add-dir", str(d)]
    if spec.mcp_config:
        cmd += ["--mcp-config", spec.mcp_config]
    if spec.allowed_tools:
        # One argv entry per rule (as tested with the real CLI): rules contain spaces.
        cmd += ["--allowedTools", *spec.allowed_tools]
    cmd += ["--resume", spec.session_id] if spec.resume else ["--session-id", spec.session_id]
    if spec.append_system_prompt:
        cmd += ["--append-system-prompt", spec.append_system_prompt]
    return cmd


def stdin_payload(spec: TurnSpec) -> bytes:
    """Plain prompt text, or (with images) one stream-json user message with image blocks."""
    if not spec.images:
        return spec.prompt.encode("utf-8")
    content: list[dict[str, Any]] = [{"type": "text", "text": spec.prompt}]
    budget = MAX_INLINE_IMAGE_BYTES
    for media_type, path in spec.images:
        try:
            data = path.read_bytes()
        except OSError:
            continue  # gone since it was attached; the prompt still names it
        if len(data) * 4 // 3 > budget:
            continue
        budget -= len(data) * 4 // 3
        content.append({"type": "image", "source": {"type": "base64", "media_type": media_type,
                                                    "data": base64.b64encode(data).decode("ascii")}})
    msg = {"type": "user", "message": {"role": "user", "content": content}}
    return (json.dumps(msg) + "\n").encode("utf-8")


def build_env(spec: TurnSpec) -> dict[str, str]:
    """Environment for the agent subprocess only; never changes our own process."""
    env = dict(os.environ)
    if spec.mcp_config:
        env["MCP_TOOL_TIMEOUT"] = str(spec.mcp_tool_timeout_ms)
    if spec.engine == "ollama":
        env["ANTHROPIC_BASE_URL"] = spec.ollama_base_url
        env["ANTHROPIC_AUTH_TOKEN"] = "ollama"
        env["ANTHROPIC_API_KEY"] = ""
    return env


# ---------------------------------------------------------------------------
# stream-json -> session entries
# ---------------------------------------------------------------------------


def _short_path(value: str, cwd: Path) -> str:
    try:
        return str(Path(value).resolve().relative_to(cwd.resolve()))
    except (ValueError, OSError):
        return value


def summarize_tool_input(name: str, tool_input: dict[str, Any], cwd: Path) -> str:
    for key in ("file_path", "path", "notebook_path"):
        if isinstance(tool_input.get(key), str):
            return _short_path(tool_input[key], cwd)
    for key in ("command", "pattern", "url", "query"):
        if isinstance(tool_input.get(key), str):
            return tool_input[key]
    return json.dumps(tool_input, ensure_ascii=False)[:300]


def _tool_result_text(content: Any) -> str:
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        text = "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
    else:
        text = json.dumps(content, ensure_ascii=False)
    if len(text) > MAX_RESULT_CHARS:
        text = text[:MAX_RESULT_CHARS] + f"\n… ({len(text) - MAX_RESULT_CHARS} more chars)"
    return text


def translate(msg: dict[str, Any], cwd: Path) -> list[Entry]:
    """Turn one stream-json message into zero or more session entries."""
    kind = msg.get("type")
    if kind == "system":
        if msg.get("subtype") == "init":
            tools = ", ".join(msg.get("tools", []))
            return [{"kind": "system", "text": f"session ready · {msg.get('model', '?')} · tools: {tools}"}]
        if msg.get("subtype") == "api_retry":
            status = msg.get("error_status")
            detail = f" after HTTP {status} {msg.get('error', '')}".rstrip() if status else ""
            return [{"kind": "system", "text": f"API retry {msg.get('attempt', '?')}/{msg.get('max_retries', '?')}{detail}"}]
        return []
    if kind == "assistant":
        entries: list[Entry] = []
        for block in msg.get("message", {}).get("content", []):
            btype = block.get("type")
            if btype == "text" and block.get("text", "").strip():
                entries.append({"kind": "text", "text": block["text"]})
            elif btype == "thinking" and block.get("thinking", "").strip():
                entries.append({"kind": "thinking", "text": block["thinking"]})
            elif btype == "tool_use":
                entries.append({
                    "kind": "tool_use", "tool": block.get("name"), "tool_use_id": block.get("id"),
                    "text": summarize_tool_input(block.get("name", ""), block.get("input", {}), cwd),
                })
        return entries
    if kind == "user":
        content = msg.get("message", {}).get("content", [])
        if not isinstance(content, list):
            return []
        return [
            {"kind": "tool_result", "tool_use_id": b.get("tool_use_id"),
             "text": _tool_result_text(b.get("content")), "is_error": bool(b.get("is_error"))}
            for b in content if isinstance(b, dict) and b.get("type") == "tool_result"
        ]
    if kind == "result":
        # Commands the permission rules did not allow (they need the manager's approval).
        out: list[Entry] = []
        for d in msg.get("permission_denials") or []:
            tool_input = d.get("tool_input") or {}
            what = summarize_tool_input(d.get("tool_name", ""), tool_input, cwd)
            out.append({"kind": "system", "text": f"blocked, needs your approval: {what}",
                        "tool": d.get("tool_name"), "is_error": True,
                        "data": {"denied": {"tool": d.get("tool_name"), "input": what}}})
        return out
    return []


def result_from(msg: dict[str, Any]) -> TurnResult:
    is_error = bool(msg.get("is_error")) or msg.get("subtype") != "success"
    return TurnResult(
        ok=not is_error,
        text=str(msg.get("result") or ""),
        session_id=msg.get("session_id"),
        cost_usd=float(msg.get("total_cost_usd") or 0.0),
        num_turns=int(msg.get("num_turns") or 0),
        duration_ms=int(msg.get("duration_ms") or 0),
        usage=msg.get("usage") or {},
        error=(str(msg.get("result") or msg.get("subtype")) if is_error else None),
    )


# ---------------------------------------------------------------------------
# Process handling
# ---------------------------------------------------------------------------


def _kill_tree(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.kill()


async def run_turn(
    spec: TurnSpec,
    on_entry: OnEntry,
    *,
    claude_cmd: Sequence[str],
    cancel: asyncio.Event | None = None,
    on_delta: OnDelta | None = None,
    extra_time: Callable[[], float] | None = None,
) -> TurnResult:
    """Run one agent turn, streaming entries to `on_entry` as they arrive.

    Never raises for agent-side problems (bad exit, timeout, cancel, invalid
    JSON); those come back as `TurnResult(ok=False, error=...)` so one failing
    agent cannot crash the run.
    """
    cmd = build_command(spec, claude_cmd)
    loop = asyncio.get_running_loop()
    lines: asyncio.Queue[bytes | None] = asyncio.Queue()
    stderr_tail: list[str] = []

    try:
        proc = subprocess.Popen(
            cmd, cwd=spec.cwd, env=build_env(spec),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError as exc:
        return TurnResult(ok=False, error=f"could not start Claude Code: {exc}")

    def pump_stdout() -> None:
        assert proc.stdout is not None
        for raw in proc.stdout:
            loop.call_soon_threadsafe(lines.put_nowait, raw)
        loop.call_soon_threadsafe(lines.put_nowait, None)

    def pump_stderr() -> None:
        assert proc.stderr is not None
        for raw in proc.stderr:
            stderr_tail.append(raw.decode("utf-8", "replace").rstrip())
            del stderr_tail[:-20]

    def feed_stdin() -> None:
        assert proc.stdin is not None
        try:
            proc.stdin.write(stdin_payload(spec))
            proc.stdin.close()
        except OSError:
            pass

    for target in (pump_stdout, pump_stderr, feed_stdin):
        threading.Thread(target=target, daemon=True).start()

    deadline = time.monotonic() + spec.timeout_s
    result: TurnResult | None = None
    stop_reason: str | None = None
    eof = False
    server_errors = 0
    try:
        while True:
            if cancel is not None and cancel.is_set():
                stop_reason = "stopped by the manager"
                break
            # Time spent waiting for the manager (approvals) does not count.
            remaining = deadline + (extra_time() if extra_time else 0) - time.monotonic()
            if remaining <= 0:
                stop_reason = f"timed out after {spec.timeout_s:.0f}s"
                break
            try:
                raw = await asyncio.wait_for(lines.get(), timeout=min(remaining, 0.25))
            except asyncio.TimeoutError:
                continue
            if raw is None:
                eof = True
                break
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue  # non-JSON noise on stdout
            if msg.get("type") == "result":
                result = result_from(msg)
            if msg.get("type") == "stream_event":
                ev = msg.get("event") or {}
                delta = ev.get("delta") or {}
                if on_delta is not None and ev.get("type") == "content_block_delta":
                    if delta.get("type") == "text_delta" and delta.get("text"):
                        await on_delta("text", delta["text"])
                    elif delta.get("type") == "thinking_delta" and delta.get("thinking"):
                        await on_delta("thinking", delta["thinking"])
                continue
            if msg.get("type") == "system" and msg.get("subtype") == "api_retry":
                try:
                    status = int(msg.get("error_status") or 0)
                except (TypeError, ValueError):
                    status = 0
                if status >= 500:
                    server_errors += 1
                    if server_errors >= MAX_SERVER_ERROR_RETRIES:
                        for entry in translate(msg, spec.cwd):
                            await on_entry(entry)
                        stop_reason = (f"the model server keeps failing (HTTP {status}, {server_errors} retries)"
                                       + (": check that Ollama is installed correctly and can run the model"
                                          if spec.engine == "ollama" else ""))
                        break
            for entry in translate(msg, spec.cwd):
                await on_entry(entry)
    finally:
        if not eof:  # stopped, timed out, or a callback raised
            await asyncio.to_thread(_kill_tree, proc)
        exit_code = await asyncio.to_thread(proc.wait)

    if stop_reason is not None:
        return TurnResult(ok=False, error=stop_reason)
    if result is None:
        detail = " | ".join(stderr_tail[-3:]) or f"exit code {exit_code}"
        return TurnResult(ok=False, error=f"Claude Code ended without a result: {detail}")
    return result
