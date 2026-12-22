"""routers/edit.py — POST /apply-edit & POST /projects/{project_id}/chat"""
from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from models import ApplyEditInput, ApplyEditOutput
from services.chat_copilot import chat_with_project
from services.edit_commander import apply_edit

logger = logging.getLogger(__name__)
router = APIRouter(tags=["pipeline"])


class ProjectChatInput(BaseModel):
    message: str
    design_state: Optional[dict[str, Any]] = None


class ProjectChatOutput(BaseModel):
    mode: str
    reply: str
    actions: list[str] = []
    updated_design_state: Optional[dict[str, Any]] = None
    verification: Optional[dict[str, Any]] = None


@router.post("/apply-edit", response_model=ApplyEditOutput)
def endpoint_apply_edit(body: ApplyEditInput):
    """Stage 9 — parse an edit command, apply it, and re-verify."""
    try:
        return apply_edit(body)
    except ValueError as e:
        raise HTTPException(422, detail=str(e))
    except Exception as e:
        logger.exception("apply-edit failed")
        raise HTTPException(500, detail=str(e))


@router.post("/projects/{project_id}/chat", response_model=ProjectChatOutput)
def endpoint_project_chat(project_id: str, body: ProjectChatInput):
    """Interactive Gemini-powered PCB Copilot: answer questions, apply edits, re-route & re-verify."""
    msg = (body.message or "").strip()
    if not msg:
        raise HTTPException(422, detail="Message cannot be empty")

    # Resolve latest design_state from local store / Supabase when not sent
    from routers.projects import _mem_get, _write_design_state
    from core import supabase_client as db

    ds = body.design_state
    if not ds:
        row = _mem_get(project_id)
        if not row:
            rows = db.select("projects", {"id": project_id})
            if rows:
                row = rows[0]
        if row:
            ds = row.get("design_state") or {}
    if not ds:
        raise HTTPException(404, detail="No active design state found for this project")

    try:
        result = chat_with_project(project_id, msg, ds)
        if result["mode"] == "edit" and result.get("updated_design_state"):
            _write_design_state(project_id, result["updated_design_state"])
        return ProjectChatOutput(**result)
    except Exception as e:
        logger.exception("project chat failed")
        raise HTTPException(500, detail=str(e))
