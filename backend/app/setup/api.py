"""Setup and settings endpoints (first-run "Choose your engine")."""

from typing import Any, Literal

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.claude_runner import find_claude
from app.config import get_settings
from app.setup import checks
from app.setup.store import ENGINE_KEY, EngineSetting, get_engine_setting, set_setting

router = APIRouter(prefix="/api")


def get_setup_env() -> checks.SetupEnv:
    """Real environment; tests override this dependency with fakes."""
    s = get_settings()
    claude = find_claude(s.claude_bin)
    return checks.SetupEnv(
        claude_cmd=[claude] if claude else None,
        ollama_url=s.ollama_base_url.rstrip("/"),
        ollama_min_version=s.ollama_min_version,
        claude_model=s.claude_model,
        work_dir=s.runs_dir,
    )


# --- settings ----------------------------------------------------------------------


class SettingsView(BaseModel):
    configured: bool
    engine: Literal["claude", "ollama"] | None
    ollama_model: str | None
    claude_model: str


@router.get("/settings", response_model=SettingsView)
def read_settings() -> SettingsView:
    saved = get_engine_setting()
    return SettingsView(configured=saved is not None, engine=saved.engine if saved else None,
                        ollama_model=saved.ollama_model if saved else None, claude_model=get_settings().claude_model)


@router.put("/settings/engine", response_model=SettingsView)
def save_engine(req: EngineSetting) -> SettingsView:
    set_setting(ENGINE_KEY, req.model_dump())
    return read_settings()


# --- checks ------------------------------------------------------------------------


@router.get("/setup/info")
def setup_info() -> dict[str, Any]:
    os_name = checks.detect_os()
    return {
        "os": os_name,
        "claude_install": checks.CLAUDE_INSTALL[os_name],
        "claude_login": checks.CLAUDE_LOGIN,
        "ollama_install": checks.OLLAMA_INSTALL[os_name],
        "ollama_min_version": get_settings().ollama_min_version,
        "recommended_models": checks.recommended_models(os_name),
        "memory": _memory_view(),
    }


def _memory_view() -> dict[str, Any]:
    from app import hardware

    m = hardware.memory()
    return {"ram_gb": round(m.ram_total_gb, 1), "vram_gb": round(m.vram_total_gb, 1), "unified": m.unified}


@router.get("/setup/cli")
async def setup_cli(env: checks.SetupEnv = Depends(get_setup_env)) -> dict[str, Any]:
    return await checks.check_cli(env)


@router.get("/setup/auth")
async def setup_auth(env: checks.SetupEnv = Depends(get_setup_env)) -> dict[str, Any]:
    return await checks.check_auth(env)


@router.get("/setup/ollama")
async def setup_ollama(env: checks.SetupEnv = Depends(get_setup_env)) -> dict[str, Any]:
    return await checks.check_ollama(env)


@router.get("/setup/ollama/models")
async def setup_models(env: checks.SetupEnv = Depends(get_setup_env)) -> dict[str, Any]:
    return await checks.list_models(env)


class PullRequest(BaseModel):
    model: str = Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9._:/-]+$")


@router.post("/setup/ollama/pull")
async def setup_pull(req: PullRequest, env: checks.SetupEnv = Depends(get_setup_env)) -> StreamingResponse:
    return StreamingResponse(checks.pull_model(env, req.model), media_type="application/x-ndjson")


class TestTurnRequest(BaseModel):
    engine: Literal["claude", "ollama"]
    model: str | None = None


@router.post("/setup/test")
async def setup_test(req: TestTurnRequest, env: checks.SetupEnv = Depends(get_setup_env)) -> dict[str, Any]:
    return await checks.test_turn(env, req.engine, req.model)
