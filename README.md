# FlowCAD — Prompt-to-PCB AI Design Platform

FlowCAD turns a plain-language hardware description into a **Block Diagram**, **Schematic**, **auto-placed 2D PCB Layout**, **real KiCad `.step` 3D View**, **ERC/DRC/Power/Thermal verification report**, and **manufacturing export package** — backed by FastAPI, Three.js, OpenCASCADE WASM, and Supabase Auth/Postgres.

## Quick Start (Local Development)

### Prerequisites
- **Node.js** 20+ & **npm**
- **Python** 3.11+ with virtualenv at `backend/.venv`
- Optional: **KiCad 8/9 (`kicad-cli`)** for native sign-off ERC/DRC and Gerber export

### 1. Environment Variables
- **Frontend (`.env` in project root):**
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
  - `VITE_API_URL=http://127.0.0.1:8000`
- **Backend (`backend/.env`):**
  - `GEMINI_API_KEY` *(primary LLM)*
  - `GROQ_API_KEY` *(automatic fast fallback: `qwen/qwen3.8-27b` → `openai/gpt-oss-120b` → `openai/gpt-oss-20b`)*
  - `META_API_KEY` *(optional 3rd fallback: `muse-spark-1.3`)*
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`

### 2. Run Frontend + Backend
```bash
npm run dev:all
```
Or separately:
```bash
# Terminal 1 — FastAPI backend (http://127.0.0.1:8000, docs at /docs)
npm run backend

# Terminal 2 — Vite / TanStack Start frontend (http://localhost:8081 or :8082)
npm run dev
```

## Supabase Auth Setup
FlowCAD includes full **Sign Up**, **Sign In**, **Forgot Password**, **Password Reset** (`/reset-password`), email confirmation resend, and per-user JWT project isolation.

In **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs**, add:
- `http://localhost:8081/**`
- `http://localhost:8082/**`
- Your production domain (when deployed)

## Key Architecture
- **Frontend (`src/`):** TanStack Start + React 19 + Tailwind CSS v4 + Three.js + `occt-import-js` (offline WASM STEP parser)
  - `src/components/flowcad/BlockDiagram.tsx` — functional block architecture diagram
  - `src/components/flowcad/SchematicView.tsx` — Flux.ai-style interactive schematic
  - `src/components/flowcad/PcbLayout.tsx` — theme-aware 2D PCB layout with animated Layers drawer
  - `src/components/flowcad/ThreeDView.tsx` — photorealistic studio 3D viewer with real KiCad `.step` models
  - `src/components/flowcad/ChatDock.tsx` — prompt-only Gemini Copilot editor with Stop control
  - `src/components/flowcad/AuthModal.tsx`, `AccountMenu.tsx`, `src/lib/auth-context.tsx` — Supabase Auth UI & context
- **Backend (`backend/`):** FastAPI + Supabase + multi-LLM failover (`Gemini → Groq → Meta AI`)
  - `services/architecture_generator.py` — Stage 2 functional architecture
  - `services/component_selector.py` — Stage 3 KiCad part selection, footprint & designator validator
  - `services/schematic_generator.py` — Stage 4 netlist with GND return & essential support passives
  - `services/placement_engine.py` — IPC/DFM zone-based + net-gravity auto-placer (edge-overhanging USB-C / Barrel Jack, centered MCU/ESP32, antenna keepout, rotation-aware pads)
  - `services/layout_extractor.py` — Stage 6 layout, routing, vias, mounting holes
  - `services/verifier.py` — Stage 7 deterministic ERC/DRC/Power/Connectivity/Manufacturing/Thermal engine
  - `services/chat_copilot.py` — interactive live Q&A + edit + auto-reroute + re-verify assistant
  - `routers/models3d.py` — serves local gitignored `kicad_packages3d/` & `kicad_footprints/`
  - `core/auth.py` — zero-trust Supabase JWT verifier for per-user project scoping

## Useful Commands
```bash
npx tsc --noEmit          # TypeScript check
npm run build             # Client + SSR production build
npm run lint              # ESLint + Prettier check
curl http://127.0.0.1:8000/health   # Check backend, LLM chain, and Supabase status
```
