"""Can an agent's model see images?

Claude models can. For Ollama models we ask Ollama: POST /api/show {"model"}
returns "capabilities", e.g. ["completion", "vision"] (Ollama API docs). The
answer is cached per model; if Ollama cannot be reached we say "unknown"
(None) rather than guess.
"""

import time

import httpx

from app.config import get_settings
from app.models import Agent

CACHE_S = 300
_cache: dict[str, tuple[float, bool | None]] = {}


async def ollama_has_vision(model: str) -> bool | None:
    hit = _cache.get(model)
    if hit and time.monotonic() - hit[0] < CACHE_S:
        return hit[1]
    try:
        async with httpx.AsyncClient(base_url=get_settings().ollama_base_url, timeout=4) as client:
            res = await client.post("/api/show", json={"model": model})
        if res.status_code == 404:
            value: bool | None = False  # not installed: it cannot see anything
        else:
            res.raise_for_status()
            value = "vision" in (res.json().get("capabilities") or [])
    except (httpx.HTTPError, ValueError):
        value = None
    _cache[model] = (time.monotonic(), value)
    return value


async def can_see_images(agent: Agent) -> bool | None:
    if agent.engine != "ollama":
        return True
    return await ollama_has_vision(agent.model)


def warning(agent: Agent) -> str:
    return (f"{agent.name}'s model can't see images. Send text only, or switch this agent to Claude / a vision model.")
