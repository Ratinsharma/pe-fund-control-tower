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
    """Immutable runtime settings for close execution, fee checks, and local-first AI."""

    project_root: Path = field(default_factory=_default_root)
    data_dir: Path = field(default_factory=lambda: _default_root() / "data")
    artifacts_dir: Path = field(default_factory=lambda: _default_root() / "artifacts")
    pecheck_db_path: Path = field(
        default_factory=lambda: _default_root() / "artifacts" / "fund_state.pecheck"
    )
    workspace_sandbox_dir: Path = field(
        default_factory=lambda: Path(
            os.environ.get("CALIPER_WORKSPACE_DIR", str(_default_root() / "workspace"))
        )
    )
    materiality_threshold: Decimal = Decimal("5.00")
    fee_rounding_tolerance_per_lp: Decimal = Decimal("0.05")
    fee_rounding_tolerance_fund: Decimal = Decimal("0.50")
    sla_breach_days: int = 5
    llm_provider: str = field(
        default_factory=lambda: os.environ.get("LLM_PROVIDER", "none").strip().lower()
    )
    ollama_base_url: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    )
    ollama_model: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_MODEL", "qwen2.5:7b-instruct")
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
        (self.artifacts_dir / "exception_reports").mkdir(parents=True, exist_ok=True)
        (self.data_dir / "notices").mkdir(parents=True, exist_ok=True)
        (self.data_dir / "feeds").mkdir(parents=True, exist_ok=True)


def get_settings() -> Settings:
    return Settings()
