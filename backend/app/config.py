"""Application settings, loaded from environment variables / the `.env` file.

Every setting is documented in `.env.example` at the repository root.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field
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
    # OLLAMA_URL (spec 3B) or OLLAMA_BASE_URL
    ollama_base_url: str = Field("http://localhost:11434", validation_alias=AliasChoices("ollama_url", "ollama_base_url"))
    # Oldest Ollama with the Anthropic-compatible API Claude Code needs.
    ollama_min_version: str = "0.14.0"
    # Folder served at / in production (`npm run build` output); missing = dev mode.
    frontend_dist: Path = REPO_ROOT / "frontend" / "dist"
    ollama_model: str = "qwen3-coder"

    # --- Safety limits (Section 2.8) ---
    max_fix_rounds: int = 5
    max_sprints: int = 4
    max_llm_calls_per_run: int = 60
    agent_turn_timeout_s: int = 600
    # Local models are much slower: a single Ollama turn may take this long.
    ollama_turn_timeout_s: int = 1800
    tool_timeout_s: int = 120

    # --- Build Mode (Section 14) ---
    # Where "New project" creates folders by default.
    projects_dir: Path = Path.home() / "AceternalProjects"
    # Max agents running a turn at the same time (laptop + usage limits).
    max_concurrent_agents: int = 3
    # Ollama agents at the same time (local models share this PC's memory).
    max_concurrent_ollama_agents: int = 1
    # Path to the Claude Code CLI; empty = look it up on PATH.
    claude_bin: str = ""
    # Where agents reach this backend (the team MCP server lives at /mcp/team/...).
    api_url: str = "http://127.0.0.1:8000"
    # How long an agent waits for the manager to approve a command.
    approval_timeout_s: int = 900
    # Default turn budget of a mission (all agents' turns together).
    mission_turn_budget: int = 60
    # Turns one agent may take in one mission before the circuit breaker pauses it.
    agent_turn_cap: int = 20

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
