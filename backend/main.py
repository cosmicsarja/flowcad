"""
main.py — FlowCAD Pipeline API
FastAPI application entry point.
"""
from __future__ import annotations

import logging
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

# ── Load .env ────────────────────────────────────────────────────────────────
_env_file = Path(__file__).parent / ".env"
if _env_file.exists():
    load_dotenv(_env_file, override=True)
else:
    load_dotenv()  # look for .env in cwd

# ── Logging ──────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
)
logger = logging.getLogger(__name__)

# ── Config (now via pydantic-settings) ──────────────────────────────────────
from core.config import settings

# ── Ensure work directory exists ─────────────────────────────────────────────
work_dir = Path(settings.work_dir)
work_dir.mkdir(parents=True, exist_ok=True)
logger.info("Work directory: %s", work_dir.resolve())

# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="FlowCAD Pipeline API",
    description=(
        "AI-powered Prompt-to-PCB backend pipeline. "
        "Takes a natural-language circuit description and produces "
        "a verified PCB design: schematic, netlist, Gerbers, BOM, and 3D model."
    ),
    version="2.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
)

# ── CORS ─────────────────────────────────────────────────────────────────────
# Explicit origins from config (e.g. production domain)
_explicit_origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]

# Regex that covers:
#   • Any localhost or 127.0.0.1 port (Vite default 5173, CRA 3000, etc.)
#   • *.lovable.app  (Lovable preview deployments)
#   • *.lovable.dev  (Lovable dev URLs)
#   • *.vercel.app   (Vercel preview deployments)
#   • *.onrender.com (Render.com deployments)
_ORIGIN_REGEX = (
    r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
    r"|^https://([a-zA-Z0-9\-]+\.)?lovable\.app$"
    r"|^https://([a-zA-Z0-9\-]+\.)?lovable\.dev$"
    r"|^https://([a-zA-Z0-9\-]+\.)?vercel\.app$"
    r"|^https://([a-zA-Z0-9\-]+\.)?onrender\.com$"
)

allow_all = "*" in _explicit_origins
if allow_all:
    _explicit_origins.remove("*")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all else _explicit_origins,
    allow_origin_regex=None if allow_all else _ORIGIN_REGEX,
    allow_credentials=not allow_all,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

# ── Routers ───────────────────────────────────────────────────────────────────
from core.auth import require_team_member
from routers.health import router as health_router
from routers.team_auth import router as team_auth_router
# Per-stage routers
from routers.requirements import router as req_router
from routers.architecture import router as arch_router
from routers.components import router as comp_router
from routers.schematic import router as schematic_router
from routers.pcb import router as pcb_router
from routers.placement import router as placement_router
from routers.verification import router as verify_router
from routers.export import router as export_router
from routers.edit import router as edit_router
# Orchestration + project CRUD
from routers.projects import router as projects_router
from routers.models3d import router as models3d_router
# Backward-compat: full pipeline chained endpoint
from routers.pipeline import router as pipeline_router

# Public routes (health check + static public KiCad 3D geometry)
app.include_router(health_router)
app.include_router(models3d_router)
# Authenticated pre-code routes (/auth/status, /auth/verify-team-code)
app.include_router(team_auth_router)

# Private teammate-only routes (valid Supabase JWT + verified TEAM_ACCESS_CODE required!)
_team_guard = [Depends(require_team_member)]
app.include_router(req_router, dependencies=_team_guard)
app.include_router(arch_router, dependencies=_team_guard)
app.include_router(comp_router, dependencies=_team_guard)
app.include_router(schematic_router, dependencies=_team_guard)
app.include_router(pcb_router, dependencies=_team_guard)
app.include_router(placement_router, dependencies=_team_guard)
app.include_router(verify_router, dependencies=_team_guard)
app.include_router(export_router, dependencies=_team_guard)
app.include_router(edit_router, dependencies=_team_guard)
# Orchestration
app.include_router(projects_router, dependencies=_team_guard)
# Legacy chain endpoint
app.include_router(pipeline_router, dependencies=_team_guard)


@app.on_event("startup")
async def startup_event():
    logger.info("FlowCAD API v2 ready. Docs: http://localhost:8000/docs")
    logger.info("Routes registered: %d", len(app.routes))

    # LLM provider chain info (matches services/llm_client.py priority: Gemini → Groq → Meta AI)
    import os
    gemini_key = (settings.gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    groq_key = (settings.groq_api_key or os.environ.get("GROQ_API_KEY", "")).strip()
    meta_key = (settings.meta_api_key or os.environ.get("META_API_KEY", "")).strip()
    chain: list[str] = []
    if gemini_key:
        from core.gemini_client import active_model_name as gem_model
        chain.append(f"Gemini ({gem_model()})")
    if groq_key:
        from core.groq_client import active_model_name as groq_model
        chain.append(f"Groq ({groq_model()})")
    if meta_key:
        from core.meta_client import active_model_name as meta_model
        chain.append(f"Meta AI ({meta_model()})")
    if chain:
        logger.info("LLM provider chain: %s", " -> ".join(chain))
    else:
        logger.warning("No LLM API key found. Set GEMINI_API_KEY, GROQ_API_KEY, or META_API_KEY in .env — generation will fail.")

    # Supabase info
    if not settings.supabase_url:
        logger.warning("SUPABASE_URL not set — project persistence disabled.")
    else:
        if not settings.supabase_effective_key:
            logger.warning("No Supabase key set — using unauthenticated mode (anon key missing).")
        else:
            logger.info("Supabase: %s", settings.supabase_url)

    # Free-tier limit
    logger.info("Free-tier monthly limit: %d generations", settings.free_tier_monthly_limit)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
