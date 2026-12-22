#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
cd "$BACKEND_DIR"

if [[ ! -f ".env" ]]; then
  echo "⚠️  backend/.env is missing. Copy backend/.env.example to backend/.env and add your GROQ_API_KEY or GEMINI_API_KEY."
fi

if [[ -x ".venv/bin/uvicorn" ]]; then
  UVICORN=".venv/bin/uvicorn"
elif command -v uvicorn >/dev/null 2>&1 && python3 -c "import fastapi, pydantic_settings, dotenv" >/dev/null 2>&1; then
  UVICORN="uvicorn"
else
  echo "❌ Python backend dependencies are not installed yet."
  echo "Run this once to set up backend/.venv:"
  echo "  cd backend && python3 -m venv .venv && ./.venv/bin/pip install -r requirements.txt"
  exit 1
fi

echo "🚀 Starting FlowCAD backend on http://127.0.0.1:8000 ..."
exec "$UVICORN" main:app --reload --port 8000
