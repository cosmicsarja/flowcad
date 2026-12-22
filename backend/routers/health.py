"""routers/health.py — GET /health"""
from fastapi import APIRouter
from core.config import settings
import os

router = APIRouter()


@router.get("/health", tags=["health"])
def health_check():
    llm_connected = False
    model_name = "none"
    provider = "none"
    error = None
    gemini_key = (settings.gemini_api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    groq_key = (settings.groq_api_key or os.environ.get("GROQ_API_KEY", "")).strip()
    meta_key = (settings.meta_api_key or os.environ.get("META_API_KEY", "")).strip()

    try:
        if gemini_key:
            from core import gemini_client
            provider = "gemini"
            model_name = gemini_client.active_model_name()
            llm_connected = True
        elif groq_key:
            from core.groq_client import active_model_name
            provider = "groq"
            model_name = active_model_name()
            llm_connected = True
        elif meta_key:
            from core.meta_client import active_model_name
            provider = "meta"
            model_name = active_model_name()
            llm_connected = True
        else:
            error = "No LLM API key configured. Set GEMINI_API_KEY, GROQ_API_KEY, or META_API_KEY in backend/.env"
    except Exception as e:
        error = str(e)

    supabase_configured = bool(settings.supabase_url and settings.supabase_effective_key)

    return {
        "status": "ok",
        "service": "FlowCAD Pipeline API",
        "version": "2.0.0",
        "llm_provider": provider,
        "llm_connected": llm_connected,
        "gemini_connected": bool(gemini_key),
        "groq_connected": bool(groq_key),
        "meta_connected": bool(meta_key),
        "supabase_configured": supabase_configured,
        "model": model_name,
        "error": error,
    }
