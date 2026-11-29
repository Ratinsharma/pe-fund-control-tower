"""LLM provider abstraction: zero-key DeterministicReplayProvider + optional live AnthropicClaudeProvider."""

from __future__ import annotations

import logging
from typing import Protocol

from pe_control_tower.config import Settings

logger = logging.getLogger(__name__)


class LLMProvider(Protocol):
    name: str

    def generate_text(self, system_prompt: str, user_prompt: str, fallback: str) -> str:
        ...


class DeterministicReplayProvider:
    """Zero-key, 100% reproducible offline provider for CI, tests, and live interview demos."""

    name: str = "replay (zero-key deterministic)"

    def generate_text(self, system_prompt: str, user_prompt: str, fallback: str) -> str:
        return fallback


class AnthropicClaudeProvider:
    """Live Claude API provider with automatic safe fallback to deterministic replay."""

    def __init__(self, api_key: str, model: str = "claude-sonnet-4-5") -> None:
        self.name = f"anthropic ({model})"
        self._api_key = api_key
        self._model = model

    def generate_text(self, system_prompt: str, user_prompt: str, fallback: str) -> str:
        try:
            import anthropic

            client = anthropic.Anthropic(api_key=self._api_key)
            resp = client.messages.create(
                model=self._model,
                max_tokens=900,
                temperature=0.0,
                system=system_prompt,
                messages=[{"role": "user", "content": user_prompt}],
            )
            parts = [blk.text for blk in resp.content if getattr(blk, "type", "") == "text"]
            text = "\n".join(parts).strip()
            return text if text else fallback
        except Exception as exc:  # pragma: no cover - network/key dependent
            logger.warning("Anthropic call failed (%s); falling back to deterministic replay.", exc)
            return fallback


def get_llm_provider(settings: Settings) -> LLMProvider:
    if settings.llm_provider == "anthropic" and settings.anthropic_api_key:
        return AnthropicClaudeProvider(
            api_key=settings.anthropic_api_key,
            model=settings.anthropic_model,
        )
    return DeterministicReplayProvider()
