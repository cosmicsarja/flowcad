"""
core/meta_client.py
────────────────────
Meta Model API client (`https://api.meta.ai/v1`, OpenAI-compatible).
Supports Muse models (`muse-spark-1.3`, `muse-wonder-1.0`, `muse-ember-1.1`).
"""
from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

logger = logging.getLogger(__name__)

_meta_client = None
_active_model: str | None = None

_FALLBACK_MODELS = [
    "muse-spark-1.3",
    "muse-wonder-1.0",
    "muse-ember-1.1",
    "muse-spark-1.2",
]


def _client():
    global _meta_client
    if _meta_client is None:
        from openai import OpenAI
        from core.config import settings

        key = (settings.meta_api_key or os.environ.get("META_API_KEY", "")).strip()
        if not key:
            raise RuntimeError("META_API_KEY is not set. Add it to backend/.env")
        _meta_client = OpenAI(api_key=key, base_url="https://api.meta.ai/v1")
    return _meta_client


def _extract_json(raw: str) -> str:
    raw = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]+?)\s*```", raw)
    if fence:
        candidate = fence.group(1).strip()
        if candidate.startswith("{"):
            return candidate
    start = raw.find("{")
    if start == -1:
        raise ValueError(f"No JSON object in Meta response (first 240 chars): {raw[:240]}")
    depth = 0
    for i, ch in enumerate(raw[start:], start=start):
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return raw[start : i + 1]
    raise ValueError("Unmatched braces — Meta JSON object was truncated")


def call_meta(
    system: str,
    user: str,
    max_tokens: int = 4096,
    retries: int = 2,
) -> dict[str, Any]:
    """Call Meta Model API and parse a JSON object response."""
    global _active_model
    from core.config import settings

    preferred = _active_model or settings.meta_model or _FALLBACK_MODELS[0]
    candidates = [preferred] + [m for m in _FALLBACK_MODELS if m != preferred]
    last_err: Exception | None = None

    for model in candidates:
        for _ in range(retries):
            try:
                resp = _client().chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    max_tokens=max_tokens,
                    temperature=0.1,
                )
                raw = resp.choices[0].message.content or ""
                parsed = json.loads(_extract_json(raw))
                if _active_model != model:
                    logger.info("Meta AI: using model %s", model)
                    _active_model = model
                return parsed
            except Exception as exc:
                err = str(exc)
                last_err = exc
                # Billing / auth issues affect all models equally — fail fast
                if "402" in err or "billing" in err.lower() or "401" in err:
                    raise RuntimeError(f"Meta AI unavailable: {err[:180]}") from exc
                logger.warning("Meta model %s failed (%s) — trying next", model, err[:160])
                break

    raise RuntimeError(f"All Meta AI models failed: {last_err}")


def active_model_name() -> str:
    return _active_model or _FALLBACK_MODELS[0]
