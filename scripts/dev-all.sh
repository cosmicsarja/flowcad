#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

BACK_PID=""
cleanup() {
  if [[ -n "$BACK_PID" ]] && kill -0 "$BACK_PID" 2>/dev/null; then
    kill "$BACK_PID" 2>/dev/null || true
    wait "$BACK_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# Start backend in background only if port 8000 isn't already running
if lsof -i :8000 >/dev/null 2>&1; then
  echo "✅ Backend already running on http://127.0.0.1:8000"
else
  bash "$ROOT_DIR/scripts/start-backend.sh" &
  BACK_PID=$!

  # Wait briefly for backend to accept connections before launching Vite
  for _ in $(seq 1 20); do
    if curl -sf http://127.0.0.1:8000/health >/dev/null 2>&1; then
      echo "✅ FlowCAD backend ready on http://127.0.0.1:8000"
      break
    fi
    if ! kill -0 "$BACK_PID" 2>/dev/null; then
      echo "❌ Backend exited early. Fix the error above and run npm run dev:all again."
      exit 1
    fi
    sleep 0.5
  done
fi

echo "🌐 Starting FlowCAD frontend on http://localhost:5173 ..."
exec npx vite dev
