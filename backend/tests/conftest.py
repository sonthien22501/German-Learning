from __future__ import annotations

from pathlib import Path

import pytest

from app.services import gemini_client as gemini_mod


@pytest.fixture(autouse=True)
def _isolate_gemini_client_state(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """Reset Gemini 429 cooldown and isolate host OpenCode config between tests."""
    gemini_mod.reset_gemini_quota_cooldown()
    monkeypatch.setattr(gemini_mod, "_OPENCODE_CONFIG_PATH", tmp_path / "missing-opencode.json")
    monkeypatch.delenv("FALLBACK_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_API_KEY", raising=False)
    monkeypatch.delenv("FALLBACK_LLM_MODEL", raising=False)
    monkeypatch.delenv("ALLOW_RIVER_FALLBACK", raising=False)
    monkeypatch.setattr(
        "app.services.subtitle_service._FREE_SUBTITLE_FALLBACK_ENABLED", False, raising=False
    )
    yield
    gemini_mod.reset_gemini_quota_cooldown()
