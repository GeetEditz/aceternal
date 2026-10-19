"""The team MCP server (Section 14.3), served by the backend itself.

MCP "Streamable HTTP" transport with plain JSON responses: Claude Code POSTs
JSON-RPC messages to /mcp/team/<token>; the token identifies the agent (so
the lead alone sees create_task). Tool calls run in this process and go
straight to the orchestrator. A call may stay open for a while: the approval
tool waits for the manager.
"""

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response

from app import __version__
from app.build.team import ToolError

router = APIRouter()

SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")


def _result(msg_id: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _error(msg_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


async def _handle(request: Request, agent_id: str, msg: dict[str, Any]) -> dict[str, Any] | None:
    supervisor = request.app.state.supervisor
    method = msg.get("method")
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    if msg_id is None:  # a notification (e.g. notifications/initialized)
        return None
    if method == "initialize":
        asked = params.get("protocolVersion")
        return _result(msg_id, {
            "protocolVersion": asked if asked in SUPPORTED_VERSIONS else SUPPORTED_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "aceternal-team", "version": __version__},
            "instructions": "Team tools for coordinating with your teammates and the task board.",
        })
    if method == "ping":
        return _result(msg_id, {})
    if method == "tools/list":
        return _result(msg_id, {"tools": supervisor.team.specs_for(agent_id)})
    if method == "tools/call":
        name = str(params.get("name", ""))
        args = params.get("arguments") or {}
        try:
            text = await supervisor.team.call(agent_id, name, args)
            return _result(msg_id, {"content": [{"type": "text", "text": text}], "isError": False})
        except ToolError as exc:
            return _result(msg_id, {"content": [{"type": "text", "text": f"Error: {exc}"}], "isError": True})
    return _error(msg_id, -32601, f"method not found: {method}")


@router.post("/mcp/team/{token}")
async def team_mcp(token: str, request: Request) -> Response:
    agent_id = request.app.state.supervisor.agent_for_token(token)
    if agent_id is None:
        raise HTTPException(404, "unknown agent token")
    try:
        body = await request.json()
    except ValueError:
        return JSONResponse(_error(None, -32700, "parse error"), status_code=400)
    if isinstance(body, list):
        replies = [r for m in body if isinstance(m, dict) and (r := await _handle(request, agent_id, m))]
        return JSONResponse(replies) if replies else Response(status_code=202)
    reply = await _handle(request, agent_id, body)
    return JSONResponse(reply) if reply is not None else Response(status_code=202)


@router.get("/mcp/team/{token}")
def team_mcp_stream(token: str) -> Response:
    # No server-initiated stream: allowed by the transport spec.
    return Response(status_code=405)


@router.delete("/mcp/team/{token}")
def team_mcp_close(token: str) -> Response:
    return Response(status_code=200)
