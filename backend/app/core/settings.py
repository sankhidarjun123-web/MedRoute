"""Settings read from environment variables or a `.env` file at the repository root.

Nothing here is required: with no `.env` at all the system runs fully, using its
built-in explanations instead of Gemini.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core.params import DATA_DIR, REPO_ROOT


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env", env_prefix="MEDROUTE_", extra="ignore"
    )

    # Optional. Without a key, explanations stay in their built-in wording and the
    # assistant answers a fixed set of questions.
    gemini_api_key: str | None = Field(
        default=None, validation_alias=AliasChoices("GEMINI_API_KEY", "MEDROUTE_GEMINI_API_KEY")
    )
    gemini_model: str = "gemini-3.5-flash-lite"
    llm_timeout_seconds: float = Field(default=8.0, gt=0)

    database_url: str = f"sqlite:///{(DATA_DIR / 'medroute.sqlite3').as_posix()}"
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    seed: int = 2026
    forecaster: str = "xgb"  # "xgb", "seasonal" or "persistence"
    severity: str = "model"  # "model" (falls back to rules if untrained) or "rules"
    speed: float = Field(default=0.25, gt=0, le=20)  # simulated minutes per real second
    background_ambulances: bool = True
    assistant_requests_per_minute: int = Field(default=20, gt=0)

    # Set these environment variables to allow trusted staff to enroll accounts.
    hospital_invite_code: str | None = None
    ambulance_invite_code: str | None = None
    dispatcher_invite_code: str | None = None
    auth_secret: str | None = None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
