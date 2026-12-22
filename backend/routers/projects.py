"""
routers/projects.py
────────────────────
POST /projects/{project_id}/generate
  Orchestrates all 8 pipeline stages for a project stored in Supabase.
  • Checks monthly generation limit (default 5) → 429 if exceeded
  • Writes design_state back to Supabase after every stage
  • Writes `layout` and `glb_url` into design_state after Stage 6
  • Snapshots completed state to project_versions
  • Increments profiles.generations_this_month on success

GET  /projects/{project_id}/artifacts/board.glb
  Serves the exported GLB 3D model for the project.

POST /projects/{project_id}/reroute
  Re-runs layout_extractor for the project and updates design_state.layout.

DEV NOTE:
  If Supabase is not configured or there is no logged-in user,
  pass ?user_id=<uuid> to override, or set DEV_USER_ID in .env.
  The pipeline still runs; Supabase writes are best-effort.
"""
from __future__ import annotations

import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Header, Query, BackgroundTasks
from fastapi.responses import FileResponse

from core import supabase_client as db
from core.auth import get_verified_user_id
from core.config import settings
from models.pipeline import (
    GenerationStatus,
    GenerateProjectInput,
    ProjectRow,
    BoardConstraints,
    LayoutOutput,
    RequirementsOutput,
    ArchitectureOutput,
    ComponentsOutput,
    SchematicOutput,
)

# Services
from services.requirement_extractor import extract_requirements
from services.architecture_generator import generate_architecture
from services.component_selector import select_components
from services.schematic_generator import generate_schematic
from services.pcb_generator import generate_pcb
from services.placer_router import place_and_route
from services.verifier import verify
from services.exporter import export_design
from services.layout_extractor import extract_layout

# Input models for chaining
from models.pipeline import (
    ComponentsInput,
    SchematicInput,
    PcbInput,
    PlaceRouteInput,
    VerifyInput,
    ExportInput,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["projects"])

WORK_DIR = Path(os.environ.get("WORK_DIR", settings.work_dir if hasattr(settings, "work_dir") else "./tmp"))

# ─────────────────────────────────────────────────────────────────────────────
# File-backed project store — survives uvicorn hot-reloads
# Stored at: tmp/local_projects.json
# ─────────────────────────────────────────────────────────────────────────────
import json as _json
import threading as _threading

_STORE_LOCK = _threading.Lock()
_STORE_PATH = Path("./tmp/local_projects.json")


def _store_load() -> dict:
    try:
        if _STORE_PATH.exists():
            return _json.loads(_STORE_PATH.read_text())
    except Exception:
        pass
    return {}


def _store_save(data: dict) -> None:
    try:
        _STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
        _STORE_PATH.write_text(_json.dumps(data))
    except Exception as exc:
        logger.warning("Local project store write failed: %s", exc)


def _mem_set(project_id: str, patch: dict) -> None:
    """Upsert project data into file-backed store (thread-safe)."""
    with _STORE_LOCK:
        store = _store_load()
        if project_id not in store:
            store[project_id] = {}
        store[project_id].update(patch)
        _store_save(store)


def _mem_get(project_id: str) -> dict | None:
    """Get project from file-backed store."""
    with _STORE_LOCK:
        return _store_load().get(project_id)

# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _resolve_user_id(override: Optional[str]) -> Optional[str]:
    """Pick user_id from: request override → DEV_USER_ID env → None."""
    return override or settings.dev_user_id or None


def _is_valid_uuid(val: Optional[str]) -> bool:
    if not val:
        return False
    try:
        uuid.UUID(str(val))
        return True
    except ValueError:
        return False


def _check_usage_limit(user_id: Optional[str]) -> None:
    """
    If user_id is known, load their profile and raise 429 if they've hit
    the free-tier monthly limit. Silently passes when Supabase is offline.
    """
    if not _is_valid_uuid(user_id):
        return
    rows = db.select("profiles", {"id": user_id})
    if not rows:
        return  # profile not found — allow (will be created on success)
    profile = rows[0]

    # Auto-reset counter if we've rolled into a new calendar month
    reset_at_raw = profile.get("month_reset_at")
    if reset_at_raw:
        reset_dt = datetime.fromisoformat(reset_at_raw.replace("Z", "+00:00"))
        current_month_start = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        reset_month_start = reset_dt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        if current_month_start > reset_month_start:
            db.update("profiles", {"id": user_id}, {
                "generations_this_month": 0,
                "month_reset_at": _now_iso(),
            })
            return

    count = profile.get("generations_this_month", 0)
    limit = settings.free_tier_monthly_limit
    if count >= limit:
        raise HTTPException(
            status_code=429,
            detail={
                "error": "monthly_limit_reached",
                "message": (
                    f"You've used {count}/{limit} free generations this month. "
                    "Upgrade to continue, or wait until next month."
                ),
                "used": count,
                "limit": limit,
            },
        )


import concurrent.futures

_DB_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=2, thread_name_prefix="supabase_sync")


def _async_db_update(table: str, match: dict, patch: dict) -> None:
    def _run():
        try:
            db.update(table, match, patch)
        except Exception as exc:
            logger.debug("Async Supabase update to %s failed: %s", table, exc)
    _DB_POOL.submit(_run)


def _async_db_upsert(table: str, row: dict) -> None:
    def _run():
        try:
            db.upsert(table, row)
        except Exception as exc:
            logger.debug("Async Supabase upsert to %s failed: %s", table, exc)
    _DB_POOL.submit(_run)


def _set_project_status(project_id: str, status: GenerationStatus, extra: dict | None = None) -> None:
    """Update project status + optional extra fields in Supabase and memory."""
    data: dict = {"status": status.value, "updated_at": _now_iso()}
    if extra:
        data.update(extra)
    _mem_set(project_id, data)  # always write to memory
    _async_db_update("projects", {"id": project_id}, data)  # async best-effort Supabase


def _extract_project_summary_fields(design_state: dict) -> dict:
    """Derive top-level summary columns from design_state for fast listing."""
    patch: dict = {}
    lay = design_state.get("layout") or {}
    bw = lay.get("board_w_mm") or (design_state.get("board") or {}).get("w")
    bh = lay.get("board_h_mm") or (design_state.get("board") or {}).get("h")
    if isinstance(bw, (int, float)) and bw > 0:
        patch["board_width_mm"] = round(float(bw), 3)
    if isinstance(bh, (int, float)) and bh > 0:
        patch["board_height_mm"] = round(float(bh), 3)
    layers = lay.get("layers")
    if layers in (1, 2, 4, 6, 8):
        patch["layers"] = int(layers)
    bom_total = design_state.get("bom_total")
    if isinstance(bom_total, (int, float)):
        patch["bom_total_usd"] = round(float(bom_total), 4)
        patch["bom_total_inr"] = round(float(bom_total) * 84.0, 2)
    conf = design_state.get("confidence")
    if isinstance(conf, (int, float)):
        patch["confidence_score"] = max(0, min(100, int(round(conf))))
    if design_state.get("drc_note") is not None:
        patch["drc_note"] = design_state.get("drc_note")
    if design_state.get("glb_url"):
        patch["glb_url"] = design_state.get("glb_url")
    if design_state.get("stage"):
        patch["active_stage"] = design_state.get("stage")
    if design_state.get("last_error") is not None:
        patch["last_error"] = design_state.get("last_error")
    return patch


def _write_design_state(project_id: str, design_state: dict) -> None:
    """Persist current pipeline progress to memory and Supabase (best-effort)."""
    now_str = _now_iso()
    summary = _extract_project_summary_fields(design_state)
    payload = {
        "design_state": design_state,
        "updated_at": now_str,
        **summary,
    }
    _mem_set(project_id, payload)  # always
    _async_db_update("projects", {"id": project_id}, payload)


def _glb_path(project_id: str) -> Path:
    """Canonical path where the exporter writes board.glb."""
    return WORK_DIR / project_id / "export" / "board.glb"


def _glb_url(project_id: str) -> str:
    """Relative URL the frontend will use to fetch the GLB."""
    return f"/projects/{project_id}/artifacts/board.glb"


# ─────────────────────────────────────────────────────────────────────────────
# Orchestration endpoint
# ─────────────────────────────────────────────────────────────────────────────

from pydantic import BaseModel

class CreateProjectInput(BaseModel):
    prompt: str
    user_id: Optional[str] = None
    name: Optional[str] = "New Project"

@router.post("/projects", response_model=ProjectRow)
def create_project(body: CreateProjectInput):
    """Creates a new project row in Supabase and returns it."""
    project_id = str(uuid.uuid4())
    resolved_user = _resolve_user_id(body.user_id)

    # Check usage limit before creating project
    _check_usage_limit(resolved_user)

    data = {
        "id": project_id,
        "prompt": body.prompt,
        "name": body.name,
        "status": GenerationStatus.pending.value,
        "design_state": {},
    }
    if resolved_user:
        data["user_id"] = resolved_user

    inserted = db.insert("projects", data)
    if isinstance(inserted, list) and inserted:
        return ProjectRow(**inserted[0])
    if isinstance(inserted, dict):
        return ProjectRow(**inserted)
    return ProjectRow(**data)

def _run_pipeline(
    project_id: str,
    body: GenerateProjectInput,
    resolved_user: Optional[str],
    design_state: dict,
):
    """
    Executes the actual pipeline stages in the background.
    """
    try:
        # ── Clean previous artifacts for this project to ensure fresh files ───
        proj_dir = WORK_DIR / project_id
        if proj_dir.exists():
            import shutil
            export_dir = proj_dir / "export"
            if export_dir.exists():
                shutil.rmtree(export_dir, ignore_errors=True)
            for f in proj_dir.glob("board.*"):
                try:
                    f.unlink(missing_ok=True)
                except Exception:
                    pass
            for f in proj_dir.glob("schematic.*"):
                try:
                    f.unlink(missing_ok=True)
                except Exception:
                    pass

        # ── Stage 1: Requirements ────────────────────────────────────────────
        logger.info("[%s] Stage 1 — extracting requirements for prompt: %s", project_id, body.prompt)
        reqs = extract_requirements(body.prompt, project_id=project_id)
        design_state["requirements"] = reqs.model_dump()
        design_state["stages_done"] = ["requirements"]
        design_state["stage"] = "architecture"
        _write_design_state(project_id, design_state)

        # ── Stage 2: Architecture ─────────────────────────────────────────────
        logger.info("[%s] Stage 2 — architecture", project_id)
        arch = generate_architecture(reqs)
        design_state["architecture"] = arch.model_dump(by_alias=True)
        design_state["stages_done"].append("architecture")
        design_state["stage"] = "components"
        _write_design_state(project_id, design_state)

        # ── Stage 3: Components ───────────────────────────────────────────────
        logger.info("[%s] Stage 3 — components", project_id)
        comps = select_components(ComponentsInput(architecture=arch, requirements=reqs))
        design_state["components"] = comps.model_dump()
        design_state["bom_total"] = comps.bom_total
        design_state["stages_done"].append("components")
        design_state["stage"] = "schematic"
        _write_design_state(project_id, design_state)

        # ── Stage 4: Schematic / Netlist ──────────────────────────────────────
        logger.info("[%s] Stage 4 — schematic", project_id)
        netlist = generate_schematic(SchematicInput(components=comps, architecture=arch))
        design_state["netlist"] = netlist.model_dump()
        design_state["nets"] = [n.model_dump() for n in netlist.nets]
        design_state["parts"] = netlist.parts
        design_state["stages_done"].append("schematic")
        design_state["stage"] = "placement"
        _write_design_state(project_id, design_state)

        # ── Stage 5: Placement ────────────────────────────────────────────────
        logger.info("[%s] Stage 5 — placement", project_id)
        board_c = reqs.board_constraints
        pcb = generate_pcb(PcbInput(
            netlist_path=netlist.netlist_path,
            board_constraints=board_c,
            project_id=project_id,
        ))
        design_state["pcb"] = pcb.model_dump()
        design_state["board"] = pcb.board
        design_state["stages_done"].append("placement")
        design_state["stage"] = "routing"
        _write_design_state(project_id, design_state)

        # ── Stage 6: Routing & Layout ─────────────────────────────────────────
        logger.info("[%s] Stage 6 — place-and-route", project_id)
        routed = place_and_route(PlaceRouteInput(
            pcb_path=pcb.pcb_path,
            board_constraints=board_c,
            project_id=project_id,
        ))
        design_state["routed_pcb"] = routed.model_dump()

        logger.info("[%s] Layout extraction", project_id)
        layout_out = extract_layout(
            pcb_path=routed.pcb_path,
            netlist_data=design_state.get("netlist"),
            components_data=design_state.get("components"),
            board_constraints=board_c.model_dump(),
            project_id=project_id,
        )
        design_state["layout"] = layout_out.model_dump()
        design_state["stages_done"].append("routing")
        design_state["stage"] = "verification"
        _write_design_state(project_id, design_state)

        # ── Stage 7: Verification ─────────────────────────────────────────────
        logger.info("[%s] Stage 7 — verify", project_id)
        verification = verify(VerifyInput(
            pcb_path=routed.pcb_path,
            netlist_path=netlist.netlist_path,
            project_id=project_id,
            layout_data=design_state.get("layout"),
            netlist_data=design_state.get("netlist"),
            components_data=design_state.get("components"),
        ))
        design_state["verification"] = verification.model_dump()
        design_state["checks"] = [c.model_dump() for c in verification.checks]
        design_state["confidence"] = verification.confidence
        design_state["drc_note"] = verification.drc_note
        design_state["stages_done"].append("verification")
        design_state["stage"] = "3d"
        _write_design_state(project_id, design_state)

        # ── Stage 8: 3D View ──────────────────────────────────────────────────
        logger.info("[%s] Stage 8 — 3d model export", project_id)
        try:
            from services.exporter import _export_glb
            early_glb = _glb_path(project_id)
            early_glb.parent.mkdir(parents=True, exist_ok=True)
            _export_glb(routed.pcb_path, str(early_glb))
            logger.info("[%s] 3D GLB export complete: %s", project_id, early_glb)
        except Exception as glb_err:
            logger.warning("[%s] 3D GLB export failed (%s)", project_id, glb_err)

        gen_timestamp = int(time.time() * 1000)
        design_state["glb_url"] = f"{_glb_url(project_id)}?v={gen_timestamp}"
        design_state["stages_done"].append("3d")
        design_state["stage"] = "export"
        _write_design_state(project_id, design_state)

        # ── Stage 9: Export ───────────────────────────────────────────────────
        logger.info("[%s] Stage 9 — export fabrication files", project_id)
        export = export_design(ExportInput(
            pcb_path=routed.pcb_path,
            netlist_path=netlist.netlist_path,
            components=comps,
            verification=verification,
            project_id=project_id,
        ))
        design_state["export"] = export.model_dump()
        design_state["stages_done"].append("export")
        design_state["stage"] = "done"
        _write_design_state(project_id, design_state)

    except HTTPException as e:
        # Don't re-raise in background tasks, just record the failure
        logger.exception("[%s] Pipeline failed with HTTP Exception", project_id)
        design_state["last_error"] = str(e.detail)
        _set_project_status(project_id, GenerationStatus.failed, {
            "design_state": design_state,
        })
        return
    except Exception as exc:
        logger.exception("[%s] Pipeline failed", project_id)
        design_state["last_error"] = str(exc)
        _set_project_status(project_id, GenerationStatus.failed, {
            "design_state": design_state,
        })
        return

    # ── Success: finalise project row ─────────────────────────────────────────
    _set_project_status(project_id, GenerationStatus.done, {
        "design_state": design_state,
        "name": _short_project_name(body.prompt, reqs.microcontroller or ""),
    })

    # Async snapshot to project_versions and profile update
    def _async_post_gen():
        try:
            rows = db.select("projects", {"id": project_id})
            current_version = 1
            if rows:
                versions = db.select("project_versions", {"project_id": project_id}, limit=100)
                if versions:
                    current_version = max((v.get("version_num", 0) for v in versions), default=0) + 1
            db.insert("project_versions", {
                "project_id": project_id,
                "version_num": current_version,
                "design_state": design_state,
            })

            if _is_valid_uuid(resolved_user):
                p_rows = db.select("profiles", {"id": resolved_user})
                if p_rows:
                    count = p_rows[0].get("generations_this_month", 0)
                    db.update("profiles", {"id": resolved_user}, {
                        "generations_this_month": count + 1,
                    })
                else:
                    db.insert("profiles", {
                        "id": resolved_user,
                        "generations_this_month": 1,
                        "month_reset_at": _now_iso(),
                    })
        except Exception as exc:
            logger.debug("[%s] Async post-generation snapshot failed (non-fatal): %s", project_id, exc)

    _DB_POOL.submit(_async_post_gen)

    logger.info(
        "[%s] Generation complete — confidence %d%%, %d stages done",
        project_id, design_state.get("confidence", 0), len(design_state["stages_done"]),
    )

@router.post("/projects/{project_id}/generate", response_model=ProjectRow)
def generate_project(
    project_id: str,
    body: GenerateProjectInput,
    background_tasks: BackgroundTasks,
    user_id: Optional[str] = Query(None, description="Override user_id for dev/testing"),
    authorization: Optional[str] = Header(None),
):
    """
    Orchestrate all 8 pipeline stages for the given project in the background.
    Returns immediately so cloud load balancers do not timeout the connection.
    Writes incremental progress to Supabase after each stage.
    """
    verified_uid = get_verified_user_id(authorization)
    resolved_user = verified_uid or _resolve_user_id(user_id or body.user_id)

    # ── 1. Check usage limit ─────────────────────────────────────────────────
    _check_usage_limit(resolved_user)

    # ── 2. Ensure project exists and mark as generating ──────────────────────
    generation_id = str(uuid.uuid4())
    proj_data = {
        "id": project_id,
        "prompt": body.prompt,
        "name": body.name or "New Project",
        "status": GenerationStatus.generating.value,
        "user_id": resolved_user,
        "updated_at": _now_iso(),
    }
    _mem_set(project_id, proj_data)  # always write to memory first
    _async_db_upsert("projects", proj_data)  # async best-effort Supabase
    design_state: dict = {
        "prompt": body.prompt,
        "generation_id": generation_id,
        "stage": "requirements",
        "stages_done": [],
        "last_error": None,
    }
    _mem_set(project_id, {"design_state": design_state})

    # Queue the heavy lifting
    background_tasks.add_task(_run_pipeline, project_id, body, resolved_user, design_state)

    return ProjectRow(
        id=project_id,
        user_id=resolved_user,
        name=body.name or "New Project",
        status=GenerationStatus.generating,
        design_state=design_state,
        prompt=body.prompt,
        updated_at=datetime.now(timezone.utc),
    )


# ── Convenience: create a new project and immediately generate ────────────────

@router.post("/projects/new", response_model=ProjectRow, status_code=201)
def create_and_generate(
    body: GenerateProjectInput,
    background_tasks: BackgroundTasks,
    user_id: Optional[str] = Query(None),
):
    """
    Create a new project (auto-generates a UUID) and run the full pipeline.
    Shortcut for clients that don't have a pre-created project row.
    """
    project_id = str(uuid.uuid4())
    resolved_user = _resolve_user_id(user_id or body.user_id)

    # Insert stub row so downstream Supabase writes have a foreign key target
    stub = {
        "id": project_id,
        "user_id": resolved_user,
        "name": "Generating…",
        "status": GenerationStatus.pending.value,
        "prompt": body.prompt,
        "design_state": {},
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    _mem_set(project_id, stub)  # always write to memory
    _async_db_upsert("projects", stub)  # async best-effort Supabase

    # Delegate to the main orchestration handler
    return generate_project(project_id, body, background_tasks, user_id=user_id)



# ── LIST saved projects (merges Supabase + local fallback) ──────────────────

_STOP_WORDS = {
    "a", "an", "the", "build", "design", "create", "make", "generate", "me",
    "simple", "basic", "complete", "full", "custom", "pcb", "board", "circuit",
    "module", "using", "based", "with", "for", "and", "that", "to", "of", "on",
    "in", "my", "new", "small", "compact", "professional", "project", "please",
}


def _short_project_name(prompt: str, mcu: str = "") -> str:
    """Derive a clean 2–3 word project title from the prompt or MCU."""
    raw = (prompt or "").strip()
    if raw:
        primary = re.split(r"\b(?:with|using|including|featuring|that)\b|[,.;:]", raw, maxsplit=1, flags=re.I)[0]
        words = [w for w in re.findall(r"[A-Za-z0-9.+-]+", primary) if w.lower() not in _STOP_WORDS]
        if not words:
            words = [w for w in re.findall(r"[A-Za-z0-9.+-]+", raw) if w.lower() not in _STOP_WORDS]
        if words:
            fmt = []
            for w in words[:3]:
                if any(ch.isdigit() for ch in w) or w.upper() in {
                    "LED", "PCB", "USB", "DC", "AC", "RF", "BLE", "GPS", "PWM",
                    "I2C", "SPI", "OLED", "LCD", "MCU", "IOT", "PSU", "BMS",
                    "PID", "ESC", "DAC", "ADC", "PD",
                }:
                    fmt.append(w.upper())
                else:
                    fmt.append(w.capitalize())
            return " ".join(fmt)[:28]
    if mcu and mcu.strip():
        return f"{mcu.strip()} Board"[:28]
    return "PCB Design"


def _clean_display_name(raw_name: str, prompt: str, mcu: str = "") -> str:
    name = (raw_name or "").strip()
    if not name or name.lower() in {"design", "untitled pcb", "new project", "pcb"}:
        return _short_project_name(prompt, mcu)
    return name[:32]


def _extract_preview_layout(ds: dict) -> dict | None:
    """Return a tiny 3D-isometric preview snapshot from design_state.layout."""
    layout = ds.get("layout") or {}
    placement = layout.get("placement") or []
    routing = layout.get("routing") or []
    holes = layout.get("mounting_holes") or []
    if not placement and not layout.get("board_w_mm"):
        return None
    bw = float(layout.get("board_w_mm") or (ds.get("board") or {}).get("w") or 60)
    bh = float(layout.get("board_h_mm") or (ds.get("board") or {}).get("h") or 45)
    layers = int(layout.get("layers") or (ds.get("meta") or {}).get("layers") or 2)
    return {
        "board_w_mm": bw,
        "board_h_mm": bh,
        "layers": layers,
        "placement": [
            {
                "ref": str(c.get("ref") or ""),
                "name": str(c.get("name") or ""),
                "footprint": str(c.get("footprint") or ""),
                "x_mm": round(float(c.get("x_mm") or 0), 2),
                "y_mm": round(float(c.get("y_mm") or 0), 2),
                "w_mm": round(float(c.get("w_mm") or 2.0), 2),
                "h_mm": round(float(c.get("h_mm") or 1.6), 2),
                "layer": str(c.get("layer") or "F.Cu"),
            }
            for c in placement[:40]
        ],
        "routing": [
            {
                "x1_mm": round(float(s.get("x1_mm") or 0), 2),
                "y1_mm": round(float(s.get("y1_mm") or 0), 2),
                "x2_mm": round(float(s.get("x2_mm") or 0), 2),
                "y2_mm": round(float(s.get("y2_mm") or 0), 2),
                "layer": str(s.get("layer") or "F.Cu"),
            }
            for s in routing[:48]
        ],
        "mounting_holes": [
            {
                "x_mm": round(float(h.get("x_mm") or 0), 2),
                "y_mm": round(float(h.get("y_mm") or 0), 2),
                "drill_mm": round(float(h.get("drill_mm") or 2.0), 2),
            }
            for h in holes[:8]
        ],
    }


@router.get("/projects")
def list_projects(
    limit: int = Query(50, ge=1, le=200),
    authorization: Optional[str] = Header(None),
):
    """Return saved projects scoped to the verified signed-in user (or guest/public when signed out)."""
    auth_user_id = get_verified_user_id(authorization)
    by_id: dict[str, dict] = {}
    owner_by_id: dict[str, Optional[str]] = {}

    # 1. Supabase (authoritative when configured)
    rows = db.select("v_project_summaries", {}, limit=limit)
    if rows is None:
        rows = db.select("projects", {}, limit=limit)
    if rows:
        for r in rows:
            pid = r.get("id")
            if not pid or r.get("is_archived"):
                continue
            row_uid = r.get("user_id")
            owner_by_id[pid] = str(row_uid) if row_uid else None
            # Per-user scoping: signed-in sees own projects; guest sees non-UUID / public projects
            if auth_user_id:
                if owner_by_id[pid] != auth_user_id:
                    continue
            else:
                if _is_valid_uuid(owner_by_id[pid]) and not r.get("is_public"):
                    continue
            raw_name = r.get("display_name") or r.get("name") or r.get("title") or ""
            clean_name = _clean_display_name(raw_name, r.get("prompt") or "")
            by_id[pid] = {
                "id": pid,
                "user_id": owner_by_id[pid],
                "name": clean_name,
                "title": clean_name,
                "prompt": r.get("prompt") or "",
                "status": r.get("status") or "draft",
                "board_width_mm": float(r.get("board_width_mm") or 60),
                "board_height_mm": float(r.get("board_height_mm") or 45),
                "layers": int(r.get("layers") or 2),
                "confidence_score": int(r.get("confidence_score") or 0),
                "bom_total_usd": float(r.get("bom_total_usd") or 0),
                "bom_total_inr": float(r.get("bom_total_inr") or 0),
                "part_count": int(r.get("part_count") or 0),
                "net_count": int(r.get("net_count") or 0),
                "version_count": int(r.get("version_count") or 0),
                "is_public": bool(r.get("is_public")),
                "share_enabled": bool(r.get("share_enabled")),
                "updated_at": r.get("updated_at") or r.get("created_at") or _now_iso(),
                "created_at": r.get("created_at") or _now_iso(),
            }

    def _live_counts_and_summary(ds: dict) -> dict:
        lay = ds.get("layout") or {}
        comps = (ds.get("components") or {}).get("components") or []
        placement = lay.get("placement") or []
        part_count = len(placement) or len(comps) or len(ds.get("parts") or [])
        net_index = lay.get("net_index") or {}
        netlist_nets = (ds.get("netlist") or {}).get("nets") or []
        net_count = len(net_index) or len(netlist_nets) or len(ds.get("nets") or [])
        summary = _extract_project_summary_fields(ds)
        return {
            "part_count": part_count,
            "net_count": net_count,
            **summary,
        }

    # 2. Local file-backed store (ensures in-flight / offline / edited counts stay exact + fast previews)
    with _STORE_LOCK:
        local = _store_load()
    for pid, r in local.items():
        ds = r.get("design_state") or {}
        preview = _extract_preview_layout(ds)
        live = _live_counts_and_summary(ds)
        if pid in by_id:
            if live["part_count"]:
                by_id[pid]["part_count"] = live["part_count"]
            if live["net_count"]:
                by_id[pid]["net_count"] = live["net_count"]
            if live.get("board_width_mm"):
                by_id[pid]["board_width_mm"] = float(live["board_width_mm"])
            if live.get("board_height_mm"):
                by_id[pid]["board_height_mm"] = float(live["board_height_mm"])
            if live.get("layers"):
                by_id[pid]["layers"] = int(live["layers"])
            if live.get("confidence_score"):
                by_id[pid]["confidence_score"] = int(live["confidence_score"])
            if live.get("bom_total_usd") is not None:
                by_id[pid]["bom_total_usd"] = float(live["bom_total_usd"])
                by_id[pid]["bom_total_inr"] = float(live["bom_total_inr"])
            if ds.get("stage") == "done":
                by_id[pid]["status"] = "done"
            if preview:
                by_id[pid]["preview"] = preview
            continue
        raw_name = r.get("name") or r.get("title") or ""
        clean_name = _clean_display_name(raw_name, r.get("prompt") or "")
        local_uid = str(r.get("user_id")) if r.get("user_id") else None
        # Match the same per-user visibility rules for local-only cache rows
        if auth_user_id:
            if local_uid != auth_user_id:
                continue
        else:
            if _is_valid_uuid(local_uid) and not r.get("is_public"):
                continue
        by_id[pid] = {
            "id": pid,
            "user_id": local_uid,
            "name": clean_name,
            "title": clean_name,
            "prompt": r.get("prompt") or "",
            "status": "done" if ds.get("stage") == "done" else (r.get("status") or "draft"),
            "board_width_mm": float(live.get("board_width_mm") or r.get("board_width_mm") or 60),
            "board_height_mm": float(live.get("board_height_mm") or r.get("board_height_mm") or 45),
            "layers": int(live.get("layers") or r.get("layers") or 2),
            "confidence_score": int(live.get("confidence_score") or r.get("confidence_score") or 0),
            "bom_total_usd": float(live.get("bom_total_usd") if live.get("bom_total_usd") is not None else (r.get("bom_total_usd") or 0)),
            "bom_total_inr": float(live.get("bom_total_inr") if live.get("bom_total_inr") is not None else (r.get("bom_total_inr") or 0)),
            "part_count": live["part_count"],
            "net_count": live["net_count"],
            "version_count": 0,
            "is_public": bool(r.get("is_public")),
            "share_enabled": bool(r.get("share_enabled")),
            "updated_at": r.get("updated_at") or r.get("created_at") or _now_iso(),
            "created_at": r.get("created_at") or _now_iso(),
            "preview": preview,
        }

    # 3. For any Supabase rows missing a cached preview, fetch their design_state layout once
    missing_preview = [pid for pid, item in by_id.items() if not item.get("preview")]
    sb_client = db._get_client()
    if missing_preview and sb_client:
        try:
            resp = (
                sb_client.table("projects")
                .select("id, design_state")
                .in_("id", missing_preview[:limit])
                .execute()
            )
            for row in (resp.data or []):
                pid = row.get("id")
                ds = row.get("design_state")
                if pid in by_id and isinstance(ds, dict):
                    pv = _extract_preview_layout(ds)
                    if pv:
                        by_id[pid]["preview"] = pv
        except Exception as exc:
            logger.debug("Preview fetch skipped: %s", exc)

    items = sorted(by_id.values(), key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    return {"projects": items[:limit], "total": len(items)}


# ── DELETE project ───────────────────────────────────────────────────────────

@router.delete("/projects/{project_id}")
def delete_project(project_id: str, authorization: Optional[str] = Header(None)):
    """Delete a project from local store and Supabase (enforces ownership for user-owned rows)."""
    auth_user_id = get_verified_user_id(authorization)
    existing = _mem_get(project_id)
    if not existing:
        rows = db.select("projects", {"id": project_id})
        existing = rows[0] if rows else None
    owner_uid = str(existing.get("user_id")) if existing and existing.get("user_id") else None
    if _is_valid_uuid(owner_uid) and auth_user_id != owner_uid:
        raise HTTPException(status_code=403, detail="You do not have permission to delete this project.")

    with _STORE_LOCK:
        store = _store_load()
        removed_local = store.pop(project_id, None) is not None
        _store_save(store)
    removed_db = db.delete("projects", {"id": project_id})
    return {"ok": removed_local or removed_db, "id": project_id}


# ── SHARE project ────────────────────────────────────────────────────────────

@router.post("/projects/{project_id}/share")
def share_project(project_id: str):
    """Enable public read-only sharing for a project and return its token."""
    token = uuid.uuid4().hex
    now_str = _now_iso()
    _mem_set(project_id, {
        "is_public": True,
        "share_enabled": True,
        "share_token": token,
        "updated_at": now_str,
    })
    db.update("projects", {"id": project_id}, {
        "is_public": True,
        "share_enabled": True,
        "share_token": token,
        "updated_at": now_str,
    })
    db.insert("project_shares", {
        "project_id": project_id,
        "token": token,
        "permission": "view",
    })
    return {"ok": True, "project_id": project_id, "share_token": token, "path": f"/project/{project_id}"}


# ── SAVE lightweight UI state ────────────────────────────────────────────────

class UiStatePatch(BaseModel):
    active_stage: Optional[str] = None
    active_canvas_tab: Optional[str] = None
    active_inspector_tab: Optional[str] = None
    selected_part_ref: Optional[str] = None
    solder_mask_color: Optional[str] = None
    pcb_view_mode: Optional[str] = None
    snap_to_grid: Optional[bool] = None
    show_nets_sidebar: Optional[bool] = None
    hidden_nets: Optional[list[str]] = None


@router.patch("/projects/{project_id}/ui-state")
def update_ui_state(project_id: str, body: UiStatePatch):
    """Persist lightweight workspace UI preferences."""
    patch = {k: v for k, v in body.model_dump().items() if v is not None}
    if not patch:
        return {"ok": True}
    patch["last_opened_at"] = _now_iso()
    _mem_set(project_id, patch)
    _async_db_update("projects", {"id": project_id}, patch)
    return {"ok": True}


# ── GET project version history ──────────────────────────────────────────────

@router.get("/projects/{project_id}/versions")
def list_project_versions(project_id: str):
    """List saved immutable snapshots for a project."""
    rows = db.select("project_versions", {"project_id": project_id}, limit=50)
    return {"versions": rows or []}


# ── GET project status ────────────────────────────────────────────────────────

@router.get("/projects/{project_id}", response_model=ProjectRow)
def get_project(project_id: str):
    """Fetch current project row (status + design_state, including layout and glb_url)."""
    # Memory first — always up-to-date during local generation
    row = _mem_get(project_id)
    if row is None:
        # Fallback: try Supabase
        rows = db.select("projects", {"id": project_id})
        if rows:
            row = rows[0]
    if row is None:
        raise HTTPException(404, detail="Project not found")
    return ProjectRow(
        id=row.get("id", project_id),
        user_id=row.get("user_id"),
        name=row.get("name", ""),
        status=GenerationStatus(row.get("status", "generating")),
        design_state=row.get("design_state") or {},
        thumbnail_url=row.get("thumbnail_url"),
        share_token=row.get("share_token"),
        prompt=row.get("prompt"),
        created_at=row.get("created_at"),
        updated_at=row.get("updated_at"),
    )


# ── GET artifact: board.glb ───────────────────────────────────────────────────

@router.get("/projects/{project_id}/artifacts/board.glb")
def get_board_glb(project_id: str):
    """
    Serve the exported GLB 3D model for a project.
    Written by services/exporter.py to WORK_DIR/{project_id}/export/board.glb.
    """
    glb = _glb_path(project_id)
    if not glb.exists():
        raise HTTPException(
            404,
            detail="GLB model not found. Run /generate first to produce the 3D model.",
        )
    return FileResponse(
        str(glb),
        media_type="model/gltf-binary",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
            "Content-Disposition": f'inline; filename="board-{project_id[:8]}.glb"',
        },
    )


# ── POST reroute ──────────────────────────────────────────────────────────────

class RerouteResponse(BaseModel):
    layout: dict
    message: str


@router.post("/projects/{project_id}/reroute", response_model=RerouteResponse)
def reroute_project(project_id: str):
    """
    Re-run layout_extractor (and, when KiCad is available, the underlying
    place-and-route step) for the given project.  Updates design_state.layout
    in Supabase and returns the updated LayoutOutput.

    Called by the frontend's "Auto-Layout" button in the PCB view.
    """
    # Load the existing project to get design_state (memory first, then Supabase)
    row = _mem_get(project_id)
    if not row:
        rows = db.select("projects", {"id": project_id})
        if rows:
            row = rows[0]
    if not row:
        raise HTTPException(404, detail="Project not found")

    design_state: dict = row.get("design_state") or {}

    if not design_state:
        raise HTTPException(
            400,
            detail="Project has no design_state. Run /generate first.",
        )

    # Locate existing PCB file
    routed_pcb: dict = design_state.get("routed_pcb") or {}
    pcb_path: str = routed_pcb.get("pcb_path", "")

    # Optionally re-run place-and-route when pcb_path exists and KiCad present
    if pcb_path and Path(pcb_path).exists():
        try:
            bc_dict: dict = (design_state.get("requirements") or {}).get(
                "board_constraints", {}
            )
            bc = BoardConstraints(
                max_width_mm=bc_dict.get("max_width_mm", 100.0),
                max_height_mm=bc_dict.get("max_height_mm", 80.0),
                layers=bc_dict.get("layers", 2),
                min_trace_mm=bc_dict.get("min_trace_mm", 0.2),
                min_clearance_mm=bc_dict.get("min_clearance_mm", 0.2),
            )
            routed = place_and_route(PlaceRouteInput(
                pcb_path=pcb_path,
                board_constraints=bc,
                project_id=project_id,
            ))
            design_state["routed_pcb"] = routed.model_dump()
            pcb_path = routed.pcb_path
            logger.info("[%s] Reroute: place-and-route re-ran successfully", project_id)
        except Exception as exc:
            logger.warning("[%s] Reroute: place-and-route re-run skipped (%s)", project_id, exc)

    # Re-extract layout
    bc_dict = (design_state.get("requirements") or {}).get("board_constraints", {})
    layout_out = extract_layout(
        pcb_path=pcb_path,
        netlist_data=design_state.get("netlist"),
        components_data=design_state.get("components"),
        board_constraints=bc_dict,
        project_id=project_id,
    )

    design_state["layout"] = layout_out.model_dump()

    # Re-run deterministic verification on the updated layout
    verification = None
    try:
        netlist_path = (design_state.get("netlist") or {}).get("netlist_path")
        verification = verify(VerifyInput(
            pcb_path=pcb_path or "",
            netlist_path=netlist_path,
            project_id=project_id,
            layout_data=design_state["layout"],
            netlist_data=design_state.get("netlist"),
            components_data=design_state.get("components"),
        ))
        design_state["verification"] = verification.model_dump()
        design_state["checks"] = [c.model_dump() for c in verification.checks]
        design_state["confidence"] = verification.confidence
        design_state["drc_note"] = verification.drc_note
    except Exception as ver_err:
        logger.warning("[%s] Reroute verification skipped: %s", project_id, ver_err)

    try:
        from services.exporter import _export_glb
        reroute_glb = _glb_path(project_id)
        reroute_glb.parent.mkdir(parents=True, exist_ok=True)
        _export_glb(pcb_path, str(reroute_glb))
    except Exception as glb_err:
        logger.warning("[%s] Reroute GLB update failed: %s", project_id, glb_err)

    design_state["glb_url"] = _glb_url(project_id)
    _write_design_state(project_id, design_state)

    logger.info(
        "[%s] Reroute complete — %d components, %d segments, source: %s",
        project_id, len(layout_out.placement), len(layout_out.routing), layout_out.data_source,
    )

    conf_str = f", confidence {verification.confidence}%" if verification else ""
    return RerouteResponse(
        layout=layout_out.model_dump(),
        message=f"Layout updated ({layout_out.data_source}, {len(layout_out.placement)} components, {len(layout_out.routing)} trace segments{conf_str})",
    )
