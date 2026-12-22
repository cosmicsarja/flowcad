"""
services/llm_client.py
───────────────────────
Central LLM dispatcher.

Priority:
  1. Groq  (GROQ_API_KEY set)  — free, fast, open-source Llama 3.3 70B
  2. Gemini (GEMINI_API_KEY set) — fallback

All existing services call call_llm() unchanged.
"""
from __future__ import annotations

import logging
import os
from typing import Any

logger = logging.getLogger(__name__)


def call_llm(
    system_prompt: str,
    user_prompt: str,
    max_tokens: int = 4096,
) -> dict[str, Any]:
    """
    Dispatch to the best available LLM provider with automatic fallback.
    Priority: Gemini (strong EDA reasoning) → Groq (fast live fallback) → Meta AI (Muse).
    """
    from core.config import settings

    gemini_key = (settings.gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    groq_key = (settings.groq_api_key or os.environ.get("GROQ_API_KEY", "")).strip()
    meta_key = (settings.meta_api_key or os.environ.get("META_API_KEY", "")).strip()

    errors: list[str] = []

    if gemini_key:
        try:
            logger.info("LLM: using Gemini (Groq fallback=%s, Meta fallback=%s)", bool(groq_key), bool(meta_key))
            from core.gemini_client import call_gemini
            gemini_retries = 2 if (groq_key or meta_key) else 5
            return call_gemini(system=system_prompt, user=user_prompt, max_tokens=max_tokens, retries=gemini_retries)
        except Exception as exc:
            logger.warning("Gemini failed (%s) — trying fallback provider", exc)
            errors.append(f"Gemini: {exc}")

    if groq_key:
        try:
            logger.info("LLM: using Groq fallback")
            from core.groq_client import call_groq
            return call_groq(system=system_prompt, user=user_prompt, max_tokens=max_tokens, retries=3)
        except Exception as exc:
            logger.warning("Groq failed (%s) — trying Meta AI if configured", exc)
            errors.append(f"Groq: {exc}")

    if meta_key:
        try:
            logger.info("LLM: using Meta AI fallback")
            from core.meta_client import call_meta
            return call_meta(system=system_prompt, user=user_prompt, max_tokens=max_tokens, retries=2)
        except Exception as exc:
            logger.warning("Meta AI failed (%s)", exc)
            errors.append(f"Meta AI: {exc}")

    if errors:
        raise RuntimeError("All configured LLM providers failed — " + " | ".join(errors))

    raise RuntimeError(
        "No LLM API key found. Set GEMINI_API_KEY, GROQ_API_KEY, or META_API_KEY in backend/.env"
    )
