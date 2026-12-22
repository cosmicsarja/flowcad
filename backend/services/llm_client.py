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
    Dispatch to the best available LLM provider with true automatic fallback.
    Priority: Gemini (large JSON / strong EDA reasoning) → Groq (fast fallback).
    """
    from core.config import settings

    gemini_key = (settings.gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    groq_key = (settings.groq_api_key or os.environ.get("GROQ_API_KEY", "")).strip()

    errors: list[str] = []

    if gemini_key:
        try:
            logger.info("LLM: using Gemini")
            from core.gemini_client import call_gemini
            return call_gemini(system=system_prompt, user=user_prompt, max_tokens=max_tokens, retries=5)
        except Exception as exc:
            logger.warning("Gemini failed (%s) — trying fallback provider if available", exc)
            errors.append(f"Gemini: {exc}")

    if groq_key:
        try:
            logger.info("LLM: using Groq")
            from core.groq_client import call_groq
            return call_groq(system=system_prompt, user=user_prompt, max_tokens=max_tokens, retries=5)
        except Exception as exc:
            logger.warning("Groq failed (%s)", exc)
            errors.append(f"Groq: {exc}")

    if errors:
        raise RuntimeError("All configured LLM providers failed — " + " | ".join(errors))

    raise RuntimeError(
        "No LLM API key found. Set GEMINI_API_KEY (preferred) or GROQ_API_KEY in backend/.env"
    )
