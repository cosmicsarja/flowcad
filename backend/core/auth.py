"""
core/auth.py
────────────
Lightweight, zero-trust Supabase JWT verifier for FastAPI endpoints.
Never trusts raw client-supplied user_id strings for authorization when a
Bearer token is present; verifies tokens directly via Supabase Auth with
a short TTL cache so high-frequency workspace polls stay snappy.
"""
from __future__ import annotations

import hashlib
import logging
import time
from typing import Optional

from core import supabase_client as db

logger = logging.getLogger(__name__)

_CACHE_TTL_S = 30.0
_TOKEN_CACHE: dict[str, tuple[str, float]] = {}


def get_verified_user_id(authorization: Optional[str]) -> Optional[str]:
    """Return verified Supabase user UUID from `Authorization: Bearer <jwt>`, or None."""
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    if len(token.split(".")) != 3:
        return None

    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.monotonic()
    cached = _TOKEN_CACHE.get(digest)
    if cached and cached[1] > now:
        return cached[0]

    client = db._get_client()
    if client is None:
        return None

    try:
        res = client.auth.get_user(token)
        uid = getattr(getattr(res, "user", None), "id", None)
        if uid:
            _TOKEN_CACHE[digest] = (str(uid), now + _CACHE_TTL_S)
            # Keep cache bounded
            if len(_TOKEN_CACHE) > 256:
                oldest = sorted(_TOKEN_CACHE.items(), key=lambda kv: kv[1][1])[:64]
                for k, _ in oldest:
                    _TOKEN_CACHE.pop(k, None)
            return str(uid)
    except Exception as exc:
        logger.debug("JWT verification failed: %s", exc)
    return None
