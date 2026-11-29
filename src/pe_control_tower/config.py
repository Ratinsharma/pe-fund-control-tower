"""Configuration for the PE Fund Control Tower."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path


def _default_root() -> Path:
    return Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    """Immutable runtime settings for close execution, controls, and LLM provider."""

    project_root: Path = field(default_factory=_default_root)
    data_dir: Path = field(default_factory=lambda: _default_root() / "data")
    artifacts_dir: Path = field(default_factory=lambda: _default_root() / "artifacts")
    materiality_threshold: Decimal = Decimal("5.00")
    sla_breach_days: int = 5
    llm_provider: str = field(
        default_factory=lambda: os.environ.get("LLM_PROVIDER", "replay").strip().lower()
    )
    anthropic_model: str = field(
        default_factory=lambda: os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-5")
    )
    anthropic_api_key: str | None = field(
        default_factory=lambda: os.environ.get("ANTHROPIC_API_KEY")
    )

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        (self.artifacts_dir / "ilpa_statements").mkdir(parents=True, exist_ok=True)
        (self.data_dir / "notices").mkdir(parents=True, exist_ok=True)
        (self.data_dir / "feeds").mkdir(parents=True, exist_ok=True)


def get_settings() -> Settings:
    return Settings()
