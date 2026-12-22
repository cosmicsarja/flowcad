"""
routers/team_auth.py
────────────────────
Private teammate secret-code verification endpoints.
Stores `team_verified: true` in Supabase `auth.users.app_metadata` (server-only,
never editable by clients via `user_metadata`!), with constant-time comparison
and per-user brute-force rate limiting.
"""
from __future__ import annotations

import hmac
import logging
import os
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import supabase_client as db
from core.auth import (
    get_verified_user,
    invalidate_token_cache_for_user,
    require_authenticated_user,
)
from core.config import settings
from fastapi import Header
from typing import Optional

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["team-auth"])

_MAX_ATTEMPTS = 5
_LOCK_WINDOW_S = 15 * 60.0  # 15 minutes
# user_id -> list of failed attempt monotonic timestamps
_FAILED_ATTEMPTS: dict[str, list[float]] = {}


def _expected_code() -> str:
    return (settings.team_access_code or os.environ.get("TEAM_ACCESS_CODE", "")).strip()


class VerifyCodeRequest(BaseModel):
    code: str = Field(..., min_length=1, max_length=32)


@router.get("/status")
def team_auth_status(authorization: Optional[str] = Header(None)):
    pair = get_verified_user(authorization)
    if not pair:
        raise HTTPException(status_code=401, detail="Authentication required.")
    uid, team_verified = pair
    return {
        "user_id": uid,
        "team_verified": team_verified,
        "code_configured": bool(_expected_code()),
    }


@router.post("/verify-team-code")
def verify_team_code(
    body: VerifyCodeRequest,
    user_id: str = Depends(require_authenticated_user),
):
    expected = _expected_code()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Team access code is not configured on the server (set TEAM_ACCESS_CODE).",
        )

    now = time.monotonic()
    recent = [t for t in _FAILED_ATTEMPTS.get(user_id, []) if now - t < _LOCK_WINDOW_S]
    if len(recent) >= _MAX_ATTEMPTS:
        retry_mins = max(1, int((_LOCK_WINDOW_S - (now - recent[0])) // 60) + 1)
        raise HTTPException(
            status_code=429,
            detail=f"Too many incorrect attempts. Try again in {retry_mins} minute(s).",
        )

    provided = body.code.strip()
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        recent.append(now)
        _FAILED_ATTEMPTS[user_id] = recent
        remaining = max(0, _MAX_ATTEMPTS - len(recent))
        if remaining == 0:
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect attempts. Account locked from code entry for 15 minutes.",
            )
        raise HTTPException(
            status_code=403,
            detail=f"Incorrect secret code. {remaining} attempt(s) remaining.",
        )

    client = db._get_client()
    if client is None:
        raise HTTPException(status_code=503, detail="Supabase admin client is not configured.")

    try:
        current = client.auth.admin.get_user_by_id(user_id)
        existing_app_meta = getattr(getattr(current, "user", None), "app_metadata", None) or {}
        if not isinstance(existing_app_meta, dict):
            existing_app_meta = {}
        merged = {**existing_app_meta, "team_verified": True}
        client.auth.admin.update_user_by_id(user_id, {"app_metadata": merged})
    except Exception as exc:
        logger.error("Failed to mark user %s team_verified: %s", user_id, exc)
        raise HTTPException(
            status_code=500,
            detail="Could not save team verification status. Ensure SUPABASE_SERVICE_ROLE_KEY is set on the backend.",
        ) from exc

    _FAILED_ATTEMPTS.pop(user_id, None)
    invalidate_token_cache_for_user(user_id)
    logger.info("Teammate verified access code for user_id=%s", user_id)
    return {"ok": True, "team_verified": True}
