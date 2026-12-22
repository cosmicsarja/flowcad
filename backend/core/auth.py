"""
core/auth.py
────────────
Zero-trust Supabase JWT verifier + private team access code guard for FastAPI.
Checks `user.app_metadata["team_verified"]` (server-only via service role key —
NEVER trusts user-editable `user_metadata`!).
"""
from __future__ import annotations

import hashlib
import logging
import time
from typing import Optional

from fastapi import Header, HTTPException

from core import supabase_client as db

logger = logging.getLogger(__name__)

_CACHE_TTL_S = 30.0
# token_sha256 -> (user_id, team_verified, expires_at_monotonic)
_TOKEN_CACHE: dict[str, tuple[str, bool, float]] = {}


def _extract_bearer(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    token = parts[1].strip()
    if len(token.split(".")) != 3:
        return None
    return token


def invalidate_token_cache_for_user(user_id: str) -> None:
    """Clear cached JWT entries for a user immediately after team verification changes."""
    stale_keys = [k for k, (uid, _, _) in _TOKEN_CACHE.items() if uid == user_id]
    for k in stale_keys:
        _TOKEN_CACHE.pop(k, None)


def get_verified_user(authorization: Optional[str]) -> Optional[tuple[str, bool]]:
    """Return `(user_id, team_verified)` for a valid Supabase JWT, or None."""
    token = _extract_bearer(authorization)
    if not token:
        return None

    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.monotonic()
    cached = _TOKEN_CACHE.get(digest)
    if cached and cached[2] > now:
        return (cached[0], cached[1])

    client = db._get_client()
    if client is None:
        return None

    try:
        res = client.auth.get_user(token)
        user = getattr(res, "user", None)
        uid = getattr(user, "id", None)
        if uid:
            app_meta = getattr(user, "app_metadata", None) or {}
            team_verified = isinstance(app_meta, dict) and app_meta.get("team_verified") is True
            _TOKEN_CACHE[digest] = (str(uid), team_verified, now + _CACHE_TTL_S)
            if len(_TOKEN_CACHE) > 256:
                oldest = sorted(_TOKEN_CACHE.items(), key=lambda kv: kv[1][2])[:64]
                for k, _ in oldest:
                    _TOKEN_CACHE.pop(k, None)
            return (str(uid), team_verified)
    except Exception as exc:
        logger.debug("JWT verification failed: %s", exc)
    return None


def get_verified_user_id(authorization: Optional[str]) -> Optional[str]:
    """Return verified Supabase user UUID from `Authorization: Bearer <jwt>`, or None."""
    pair = get_verified_user(authorization)
    return pair[0] if pair else None


def require_authenticated_user(authorization: Optional[str] = Header(None)) -> str:
    """FastAPI dependency: requires a valid signed-in Supabase user (pre-code-gate ok)."""
    pair = get_verified_user(authorization)
    if not pair:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please sign in to FlowCAD.",
        )
    return pair[0]


def require_team_member(authorization: Optional[str] = Header(None)) -> str:
    """FastAPI dependency: requires valid Supabase JWT AND verified team access code."""
    pair = get_verified_user(authorization)
    if not pair:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please sign in to FlowCAD.",
        )
    uid, team_verified = pair
    if not team_verified:
        raise HTTPException(
            status_code=403,
            detail="Team access code verification required.",
        )
    return uid
