"""A fake `claude -p` that coordinates through the real team MCP server over HTTP.

It reads --mcp-config (the team server URL with this agent's token) and
--append-system-prompt (who it is), then acts like a well-behaved teammate
for its role, calling MCP tools with JSON-RPC exactly as Claude Code does.
The Developer also needs `npm install`, which is not on the safe list, so it
asks through the permission-prompt tool (approval) and waits for the manager.
Prints a stream-json transcript and a final result.
"""

import json
import re
import sys
import urllib.request

ARGS = sys.argv[1:]


def arg(flag: str) -> str | None:
    return ARGS[ARGS.index(flag) + 1] if flag in ARGS else None


URL = json.loads(arg("--mcp-config") or "{}")["mcpServers"]["team"]["url"]
SYSTEM = arg("--append-system-prompt") or ""
PROMPT = sys.stdin.read()
NAME = re.search(r"You are (\w+)", SYSTEM).group(1)  # type: ignore[union-attr]
_id = 0


def out(obj: dict) -> None:
    print(json.dumps(obj), flush=True)


def rpc(method: str, params: dict | None = None) -> dict:
    global _id
    _id += 1
    body = json.dumps({"jsonrpc": "2.0", "id": _id, "method": method, "params": params or {}}).encode()
    req = urllib.request.Request(URL, data=body, headers={"Content-Type": "application/json",
                                                          "Accept": "application/json, text/event-stream"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read())


def tool(name: str, **arguments: object) -> str:
    out({"type": "assistant", "message": {"content": [
        {"type": "tool_use", "id": f"t{_id}", "name": f"mcp__team__{name}", "input": arguments}]}})
    result = rpc("tools/call", {"name": name, "arguments": arguments})["result"]
    text = result["content"][0]["text"]
    out({"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": f"t{_id}", "content": text, "is_error": result["isError"]}]}})
    return text


def main() -> None:
    sid = arg("--resume") or arg("--session-id")
    rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "fake"}})
    names = {t["name"] for t in rpc("tools/list")["result"]["tools"]}
    out({"type": "system", "subtype": "init", "session_id": sid, "model": "fake",
         "tools": ["Read", "Write", "Bash", *sorted(f"mcp__team__{n}" for n in names)]})
    reply = "nothing to do"

    if "create_task" in names and "MISSION BRIEF" in PROMPT:
        tool("create_task", title="Write app.js", description="Greeting app", assignee="developer")
        tool("create_task", title="Test app.js", assignee="tester", depends_on=["T1"])
        tool("send_message", to="team", text="Plan: T1 build, T2 test. Go!")
        reply = "Planned T1 and T2."
    elif "final report" in PROMPT:
        tool("send_message", to="manager", text="Mission done: app.js built and tested, review approved.")
        reply = "Reported."
    elif "submit_review" in names and "Every task of the mission is done" in PROMPT:
        tool("submit_review", verdict="approve", note="Clean and tested.")
        reply = "Approved."
    elif "New task for you" in PROMPT and "Write app.js" in PROMPT:
        tool("update_task", id="T1", status="doing")
        decision = json.loads(tool("approval", tool_name="Bash", input={"command": "npm install express"}))
        tool("update_task", id="T1", status="done", note=f"npm install: {decision['behavior']}")
        tool("send_message", to="tester", text="T1 app.js is ready to test")
        reply = "Built app.js."
    elif "is unblocked" in PROMPT:
        tool("update_task", id="T2", status="doing")
        tool("update_task", id="T2", status="done", note="all green")
        reply = "Tested."

    out({"type": "assistant", "message": {"content": [{"type": "text", "text": reply}]}})
    out({"type": "result", "subtype": "success", "is_error": False, "result": reply, "session_id": sid,
         "total_cost_usd": 0.0, "num_turns": 1, "duration_ms": 5, "usage": {}})


if __name__ == "__main__":
    main()
