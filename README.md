<div align="center">

<img src="./public/flowcad-icon-180.png" alt="FlowCAD Logo" width="76" height="76" />

# FlowCAD

### **Describe a circuit in plain English. Get a verified PCB in seconds.**

AI-powered **Prompt-to-PCB** platform that transforms natural-language hardware specs into a **Block Diagram**, **Interactive Schematic**, **IPC-placed 2D PCB Layout**, **2-Layer A\* Autorouted Copper**, **Photorealistic 3D View**, **ERC/DRC Verification Report**, and **Manufacturing Exports**.

<p align="center">
  <a href="https://flowcadpcb.vercel.app"><img src="https://img.shields.io/badge/Live_App-flowcadpcb.vercel.app-0d9488?style=for-the-badge&logo=vercel&logoColor=white" alt="Live App" /></a>
  <a href="https://flowcad-backend.onrender.com/health"><img src="https://img.shields.io/badge/API_Status-Render_Live-0284c7?style=for-the-badge&logo=render&logoColor=white" alt="Backend API" /></a>
  <img src="https://img.shields.io/badge/Frontend-React_19_+_TanStack_Start-2563eb?style=for-the-badge&logo=react&logoColor=white" alt="Frontend" />
  <img src="https://img.shields.io/badge/Backend-FastAPI_+_Python-059669?style=for-the-badge&logo=fastapi&logoColor=white" alt="Backend" />
  <img src="https://img.shields.io/badge/3D_Engine-Three.js_+_KiCad_STEP-111827?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js" />
  <img src="https://img.shields.io/badge/Auth_%26_DB-Supabase-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
</p>

<p align="center">
  <a href="#-how-it-works">How It Works</a> •
  <a href="#-feature-tour">Features</a> •
  <a href="#-try-these-prompts">Prompt Gallery</a> •
  <a href="#-quick-start-local">Quick Start</a> •
  <a href="#-cloud-deployment">Deployment</a> •
  <a href="#-security--team-access">Security</a> •
  <a href="#-troubleshooting">FAQ</a>
</p>

</div>

---

## ⚡ How It Works

Every prompt flows through a deterministic **9-stage multi-agent hardware pipeline** — no generic static templates, no disconnected wires:

```mermaid
flowchart LR
    P["💬 Natural Language<br/>Prompt"] --> S1["1. Requirements<br/>Extraction"]
    S1 --> S2["2. Functional<br/>Block Diagram"]
    S2 --> S3["3. KiCad Part<br/>Selection & BOM"]
    S3 --> S4["4. Schematic &<br/>Netlist"]
    S4 --> S5["5. IPC/DFM<br/>Auto-Placement"]
    S5 --> S6["6. 2-Layer A*<br/>Autorouter"]
    S6 --> S7["7. ERC / DRC /<br/>Power / Thermal"]
    S7 --> S8["8. Photorealistic<br/>3D Studio View"]
    S8 --> S9["9. Gerbers, Drill,<br/>BOM & GLB Export"]

    style P fill:#0d9488,color:#fff,stroke:#0f766e
    style S6 fill:#0284c7,color:#fff,stroke:#0369a1
    style S7 fill:#059669,color:#fff,stroke:#047857
    style S8 fill:#1e293b,color:#fff,stroke:#334155
```

> **Live Failover AI Chain:** `Gemini` (primary) → `Groq` (`qwen/qwen3.8-27b` → `openai/gpt-oss-120b` → `openai/gpt-oss-20b`) → `Meta AI` (optional 3rd fallback). If one provider rate-limits or times out, FlowCAD seamlessly falls over without breaking your build.

---

## ✨ Feature Tour

| Workspace View | What You Get |
| :--- | :--- |
| **🧩 Block Diagram** | Clean, centered subsystem architecture with live component blocks, category tags, and color-coded power/signal buses. |
| **📐 Schematic View** | Easy-to-read Flux.ai-style circuit diagram with guaranteed `GND` returns, auto-added decoupling capacitors, and series LED resistors. |
| **🟩 2D PCB Layout** | Theme-aware KiCad-style layout with animated **Layers** drawer (`F.Cu`, `B.Cu`, `Silk`, `CrtYd`, `GND Vias`), pad-to-pad **A\* autorouted copper** (`0` same-layer shorts, real plated vias), and IPC/DFM auto-placement. |
| **🧊 3D Studio View** | Interactive 360° Three.js viewer with **real KiCad `.step` models** (via offline WASM OpenCASCADE), solder-mask color switcher, exploded view, component inspector, and top + bottom `FlowCAD` silkscreen markings & designators. |
| **🤖 AI Copilot Dock** | Prompt-only live editor with **Stop** control. Ask engineering questions or request edits like *"add a status LED"* or *"make the board smaller"* — FlowCAD edits, reroutes, and re-verifies automatically. |
| **🛡️ Verification Engine** | Deterministic scoring across **Library Integrity**, **Electrical Rules**, **Power Integrity**, **Connectivity (geometry short check)**, **ERC**, **DRC**, **Manufacturing**, and **Thermal** checks. |
| **📦 Export Center** | Download fabrication-ready Gerbers, drill files, BOM, pick-and-place, and 3D `.glb` packages. |
| **🌗 Day & Dark UI** | High-contrast professional daylight drafting mode and sleek dark CAD mode, responsive across desktop and mobile. |

---

## 🧪 Try These Prompts

Click any tier to copy a ready-to-run prompt into FlowCAD:

<details>
<summary><b>🟢 Beginner — Simple 5V LED Blinker</b></summary>

```text
Design a compact 5V LED blinker PCB using an NE555 timer IC in astable mode, USB-C 5V power input, 100nF decoupling capacitor, timing resistor and capacitor network, and a green status LED with a 330Ω current-limiting resistor on a 2-layer board with a solid GND return.
```
</details>

<details>
<summary><b>🟡 Intermediate — Arduino Uno-Compatible Board</b></summary>

```text
Design a compact Arduino Uno-compatible PCB with an ATmega328P-AU (TQFP-32) microcontroller as the main MCU, 16 MHz SMD crystal oscillator with two 22 pF load capacitors, USB-C 5V power and programming input with CH340G USB-to-serial IC, DC barrel jack (7–12V input), AMS1117-5.0 and AMS1117-3.3 voltage regulators with 100 nF and 10 µF decoupling capacitors, tactile RESET button, power LED and pin-13 status LED with 330 Ω current-limiting resistors, and 2.54 mm digital/analog GPIO pin headers on a 2-layer board with full GND return.
```
</details>

<details>
<summary><b>🔴 Advanced — 4-Layer Industrial ESP32-WROOM-32 Controller</b></summary>

```text
Design a 4-layer industrial ESP32-WROOM-32 IoT controller PCB with 12V DC barrel jack input, LM2596 buck converter to 5V, AMS1117-3.3 LDO to 3.3V with decoupling capacitors, USB-C programming interface with CH340G, DHT22 temperature/humidity sensor header, soil moisture ADC connector, ULN2003 driver IC driving a 5V SPDT relay with screw terminal output, tactile RESET/BOOT buttons, power and status LEDs with 330Ω resistors, and an RF antenna keepout zone on the top edge.
```
</details>

---

## 🏗️ System Architecture

```mermaid
flowchart TB
    User["👤 Teammate Browser"] -->|"HTTPS"| FE["Vercel Frontend<br/>TanStack Start · React 19 · Three.js"]
    FE -->|"Auth (JWT)"| SB["Supabase<br/>Auth · Postgres · Profiles"]
    FE -->|"Bearer JWT + API calls"| BE["Render Docker Backend<br/>FastAPI · Placement · A* Router · Verifier"]
    BE -->|"Verify JWT & app_metadata"| SB
    BE -->|"Failover Chain"| LLM["Gemini → Groq → Meta AI"]
    BE -.->|"Optional (INSTALL_KICAD=true)"| KC["KiCad 8 CLI + Official STEP Models"]

    style FE fill:#0f172a,color:#fff,stroke:#334155
    style BE fill:#0284c7,color:#fff,stroke:#0369a1
    style SB fill:#059669,color:#fff,stroke:#047857
    style LLM fill:#7c3aed,color:#fff,stroke:#6d28d9
```

<details>
<summary><b>📂 Explore Project Structure</b></summary>

```text
flowcad/
├── public/                        # Favicons, Apple touch icon, OpenCASCADE WASM
├── render.yaml                    # 1-click Render Blueprint for backend
├── src/
│   ├── routes/
│   │   ├── __root.tsx             # App shell, metadata, cache-busted icons, Auth + Team Gate
│   │   ├── index.tsx              # Landing workspace & Recent Projects (3D ISO cards)
│   │   ├── project.$id.tsx        # Main CAD studio (Pipeline · Canvas · Details · Copilot)
│   │   ├── export.tsx             # Manufacturing export center
│   │   ├── login.tsx              # Dedicated Sign In / Sign Up page
│   │   └── reset-password.tsx     # Password recovery route
│   ├── components/flowcad/
│   │   ├── BlockDiagram.tsx       # Functional architecture diagram
│   │   ├── SchematicView.tsx      # Interactive schematic canvas
│   │   ├── PcbLayout.tsx          # 2D PCB viewer + animated Layers drawer
│   │   ├── ThreeDView.tsx         # Studio 3D viewer + KiCad STEP + silkscreen branding
│   │   ├── ChatDock.tsx           # Prompt-only AI Copilot dock with Stop button
│   │   ├── TeamAccessGate.tsx     # Mandatory Login + Secret Team Code gate
│   │   ├── AuthModal.tsx          # Glass split-panel auth modal
│   │   └── AccountMenu.tsx        # Profile badge, monthly builds, sign out
│   └── lib/
│       ├── api.ts                 # Authenticated API client (auto Bearer JWT)
│       ├── auth-context.tsx       # Supabase Auth + server team-verification state
│       ├── design-store.ts        # Live project & pipeline state store
│       └── step-loader.ts         # Offline WASM STEP-to-Three.js loader
└── backend/
    ├── Dockerfile                 # Containerized FastAPI (optional KiCad 8 build arg)
    ├── main.py                    # App entry, CORS, public/private route guards
    ├── core/
    │   ├── auth.py                # Zero-trust Supabase JWT & team_verified guard
    │   ├── config.py              # Pydantic settings from env
    │   ├── gemini_client.py       # Primary LLM client
    │   ├── groq_client.py         # Fast fallback LLM client
    │   └── meta_client.py         # Optional 3rd fallback LLM client
    ├── routers/
    │   ├── team_auth.py           # /auth/status & /auth/verify-team-code
    │   ├── projects.py            # Project CRUD, generation, reroute, GLB serving
    │   ├── edit.py                # Conversational copilot endpoint
    │   ├── models3d.py            # KiCad .step/.kicad_mod smart resolver
    │   └── health.py              # /health status & LLM chain diagnostics
    └── services/
        ├── architecture_generator.py
        ├── component_selector.py  # Footprint & designator validator
        ├── schematic_generator.py # Netlist + GND return + series LED resistors
        ├── placement_engine.py    # IPC/DFM zone + net-gravity placer & rotation-aware pads
        ├── autorouter.py          # 2-layer grid A* obstacle-avoiding autorouter + short checker
        ├── layout_extractor.py
        ├── verifier.py            # Deterministic ERC/DRC/Power/Connectivity/Thermal checks
        └── chat_copilot.py
```
</details>

---

## 🚀 Quick Start (Local)

<details open>
<summary><b>Step-by-step Local Setup</b></summary>

### Prerequisites
- **Node.js** 20+ & **npm**
- **Python** 3.11+ with virtualenv at `backend/.venv`
- *(Optional)* **KiCad 8/9 (`kicad-cli`)** for native sign-off ERC/DRC and Gerber export

### 1. Configure Environment Variables

**Frontend (`.env` in project root)**

| Variable | Purpose | Example |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Your Supabase project URL | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Public Supabase anon/publishable key | `eyJ...` or `sb_publishable_...` |
| `VITE_API_URL` | Backend base URL | `http://127.0.0.1:8000` |

**Backend (`backend/.env` — never commit!)**

| Variable | Required | Purpose |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes* | Primary LLM provider |
| `GROQ_API_KEY` | Yes* | Fast automatic failover LLM |
| `META_API_KEY` | No | Optional 3rd failover LLM |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side DB writes & `app_metadata` team verification |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Public anon key fallback |
| `TEAM_ACCESS_CODE` | Yes | Private access code teammates enter once after signup |

<sub>*At least one LLM key is required.</sub>

### 2. Start Everything

```bash
# Run frontend + backend together
npm run dev:all
```

Or run each server separately:

```bash
# Terminal 1 — FastAPI backend (http://127.0.0.1:8000 · Swagger docs at /docs)
npm run backend

# Terminal 2 — TanStack Start frontend (http://localhost:8081)
npm run dev
```

### 3. Verify Backend Health

```bash
curl http://127.0.0.1:8000/health
```
</details>

---

## ☁️ Cloud Deployment

| Layer | Host | Live Endpoint / Config |
| :--- | :--- | :--- |
| **Frontend** | Vercel | `https://flowcadpcb.vercel.app` (TanStack Start + Nitro Vercel preset) |
| **Backend** | Render (Docker) | `https://flowcad-backend.onrender.com` (via [`render.yaml`](./render.yaml) Blueprint) |
| **Auth & Database** | Supabase | Postgres + Row-Level Security + Supabase Auth |

<details>
<summary><b>Deployment Checklist (Render + Vercel + Supabase)</b></summary>

1. **Render Backend (`render.yaml`):**
   - Connect repo via **New + → Blueprint** (`rootDir: backend`, `healthCheckPath: /health`).
   - Add secret env vars: `GEMINI_API_KEY`, `GROQ_API_KEY`, `META_API_KEY` *(optional)*, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `TEAM_ACCESS_CODE`.
   - Keep `INSTALL_KICAD=false` on **Render Free** (512 MB RAM). On paid plans, set `INSTALL_KICAD=true` to install native KiCad 8 + official `kicad-packages3d` `.step` libraries.
2. **Vercel Frontend:**
   - Set as **Config** variables for **Production & Preview**:
     - `VITE_API_URL=https://flowcad-backend.onrender.com`
     - `VITE_SUPABASE_URL=https://<your-ref>.supabase.co`
     - `SUPABASE_URL=https://<your-ref>.supabase.co`
   - Redeploy so Vite bakes the updated `VITE_*` values into the bundle.
3. **Supabase Auth Redirect URLs:**
   - Under **Authentication → URL Configuration → Redirect URLs**, add:
     - `https://flowcadpcb.vercel.app/**`
     - `http://localhost:8081/**`
     - `http://localhost:8082/**`
</details>

---

## 🔒 Security & Team Access

FlowCAD protects your LLM API credits with a **two-step private team gate** enforced on **both frontend and backend**:

1. **Step 1 — Supabase Login Required:** Every workspace route (`/`, `/project/$id`, `/export`) is locked behind Sign In / Sign Up. Only `/login` and `/reset-password` are directly accessible.
2. **Step 2 — Server-Side Secret Team Code:** After signup or login, new teammates verify once against `POST /auth/verify-team-code`:
   - Checked in constant time (`hmac.compare_digest`) against the server-only `TEAM_ACCESS_CODE` environment variable (fails closed if unset).
   - **Brute-force protection:** 5 wrong attempts lock code entry for 15 minutes per user.
   - **Tamper-proof persistence:** Writes `team_verified: true` to Supabase `app_metadata` via `SUPABASE_SERVICE_ROLE_KEY` (never user-editable `user_metadata`).
3. **Zero-Trust API Protection:** All generation, routing, edit, export, and project routes enforce `Depends(require_team_member)` (`401` unauthenticated, `403` unverified). Only `/health` and static `/models3d/*` remain public.
4. **No Secrets in Git:** `backend/.env`, `backend/tmp/`, `.venv/`, and local KiCad clones are strictly gitignored.

---

## 🛠️ Useful Commands

```bash
npm run dev:all                           # Start frontend + backend together
npm run build                             # Build client + SSR production bundle
npx tsc --noEmit                          # Strict TypeScript check
npm run lint                              # ESLint + Prettier check
curl http://127.0.0.1:8000/health         # Check live local API & LLM chain
```

---

## ❓ Troubleshooting

<details>
<summary><b>"Cannot reach the FlowCAD backend server"</b></summary>

- **Local:** Make sure `npm run backend` is running on `http://127.0.0.1:8000`.
- **Vercel:** Check that `VITE_API_URL` points to your live Render URL (no trailing `/`), and remember **Render Free** sleeps after idle — the first request can take ~30–50 s to wake up.
</details>

<details>
<summary><b>"Authentication is not configured on this deployment"</b></summary>

- Confirm `VITE_SUPABASE_URL` is set as a **Config** variable (not empty) in **Vercel → Settings → Environment Variables**, then **Redeploy** so Vite bakes it into the build.
</details>

<details>
<summary><b>"Team access code is not configured on the server" (503)</b></summary>

- Set `TEAM_ACCESS_CODE` in `backend/.env` (local) or Render **Environment Variables**, then restart/redeploy the backend.
</details>

<details>
<summary><b>Old favicon still shows in macOS Safari</b></summary>

- FlowCAD serves cache-busted icons (`?v=2`). If Safari still shows an older cached tab icon, go to **Safari → Settings → Website Data**, remove `flowcadpcb.vercel.app`, and reopen the tab.
</details>

---

<div align="center">
  <sub>Built with ❤️ by the FlowCAD team · Powered by Gemini, Groq, FastAPI, Three.js, TanStack Start &amp; Supabase</sub>
</div>
