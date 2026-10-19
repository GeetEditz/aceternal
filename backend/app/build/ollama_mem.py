"""Keep Ollama from running this PC out of memory.

Before an Ollama agent's turn: unload any *other* model Ollama holds (one
model at a time), then check that the model fits in the memory that is free
right now; if it does not, the turn does not start. After the turn: a short
keep-alive, so the model leaves memory soon when nobody uses it. (The
orchestrator also lets only one Ollama agent run at a time.)
"""

import httpx

from app import hardware
from app.config import get_settings

KEEP_ALIVE = "2m"


def _client(timeout: float = 10) -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=get_settings().ollama_base_url, timeout=timeout)


def _same(a: str, b: str) -> bool:
    norm = lambda s: s if ":" in s else f"{s}:latest"  # noqa: E731
    return norm(a) == norm(b)


async def loaded() -> list[dict]:
    try:
        async with _client() as c:
            res = await c.get("/api/ps")
        return list(res.json().get("models") or [])
    except (httpx.HTTPError, ValueError):
        return []


async def size_gb(model: str) -> float | None:
    try:
        async with _client() as c:
            res = await c.get("/api/tags")
        for m in res.json().get("models", []):
            if _same(m.get("name", ""), model):
                return float(m.get("size") or 0) / 1e9 or None
    except (httpx.HTTPError, ValueError):
        pass
    return None


async def unload(model: str) -> None:
    try:
        async with _client(30) as c:
            await c.post("/api/generate", json={"model": model, "keep_alive": 0})
    except httpx.HTTPError:
        pass


async def keep_alive_short(model: str) -> None:
    """Only for a model that is loaded (a request for an unloaded one would load it)."""
    if not any(_same(m.get("name", ""), model) for m in await loaded()):
        return
    try:
        async with _client(30) as c:
            await c.post("/api/generate", json={"model": model, "keep_alive": KEEP_ALIVE})
    except httpx.HTTPError:
        pass


async def prepare(model: str) -> str | None:
    """Make room for `model` and check it fits. Returns why it can't run now, or None."""
    others = [m.get("name", "") for m in await loaded() if not _same(m.get("name", ""), model)]
    for name in others:
        await unload(name)
    if any(_same(m.get("name", ""), model) for m in await loaded()):
        return None  # already in memory
    size = await size_gb(model)
    if size is None:
        return None  # unknown size (or Ollama unreachable): the turn itself will say what is wrong
    if hardware.fit(size) == "too_large":
        return (f"uses {model} ({size:.1f} GB), which is too large for this PC: switch it to Claude or to a "
                "smaller model (the setup checklist marks what fits)")
    ok, need, free = hardware.fits_now(size)
    if not ok:
        return (f"needs about {need:.1f} GB of memory for {model}, but only {free:.1f} GB is free right now: "
                "close other programs (or switch it to Claude), then resume it")
    return None
