"""App settings persisted in SQLite (the engine choice survives restarts and browsers)."""

import json
from typing import Any, Literal

from pydantic import BaseModel
from sqlmodel import Session

from app.db import get_engine
from app.models import AppSetting, utcnow

ENGINE_KEY = "engine"


class EngineSetting(BaseModel):
    engine: Literal["claude", "ollama"]
    ollama_model: str | None = None


def get_setting(key: str) -> Any | None:
    with Session(get_engine()) as session:
        row = session.get(AppSetting, key)
        return json.loads(row.value_json) if row else None


def set_setting(key: str, value: Any) -> None:
    with Session(get_engine()) as session:
        row = session.get(AppSetting, key) or AppSetting(key=key, value_json="null")
        row.value_json = json.dumps(value)
        row.updated_at = utcnow()
        session.add(row)
        session.commit()


def get_engine_setting() -> EngineSetting | None:
    raw = get_setting(ENGINE_KEY)
    # An old "demo" choice (removed) counts as not set up: setup runs again.
    if not raw or raw.get("engine") not in ("claude", "ollama"):
        return None
    return EngineSetting.model_validate(raw)
