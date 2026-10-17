"""Application settings, loaded from environment variables / the `.env` file.

Every setting is documented in `.env.example` at the repository root.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Agent engine (Section 3A) ---
    aceternal_engine: Literal["claude", "ollama"] = "claude"
    claude_model: str = "sonnet"
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3-coder"

    # --- Safety limits (Section 2.8) ---
    max_fix_rounds: int = 5
    max_sprints: int = 4
    max_llm_calls_per_run: int = 60
    agent_turn_timeout_s: int = 600
    tool_timeout_s: int = 120

    # --- Storage ---
    database_url: str = f"sqlite:///{(REPO_ROOT / 'backend' / 'aceternal.db').as_posix()}"
    runs_dir: Path = REPO_ROOT / "backend" / "runs"

    # --- Server ---
    cors_origins: list[str] = ["http://localhost:5173"]
    # Enables /api/dev/* endpoints (manual event injection). Disable for demos.
    dev_mode: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
