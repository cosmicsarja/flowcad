# FlowCAD: Minimal local and production connection fixes

## Goal
Keep the current FlowCAD app and Python pipeline. Make local testing and the Vercel deployment point to the correct backend, then verify the four design views receive the same persisted project data.

## Confirmed findings
- The preview telemetry shows the browser requesting `http://127.0.0.1:8000/health` and failing. On Vercel, that address means the visitor's own computer, not the hosted backend.
- The frontend reads `VITE_API_URL` at build time and silently falls back to localhost if it is absent.
- This repository's backend is Python FastAPI and its Dockerfile installs KiCad. Supabase is used for database persistence; there are no Supabase Edge Functions in this repository that run this pipeline.
- The pipeline uses in-process background jobs and writes project files/GLB under `WORK_DIR`; it needs a long-running Python host and durable/shared storage, not a short-lived request-only function.
- The frontend sends the literal `user_id: "dev-user"`. The database schema uses UUID user IDs, and the backend prioritizes the request value over `DEV_USER_ID`, so a backend setting alone cannot correct it.
- FastAPI currently allows Vercel origins in CORS, so the primary production blocker is the API URL, not CORS.

## Minimal changes
1. **Run the existing FastAPI backend as a separate, long-running Python container/service.** Keep Supabase as its database. Configure `GEMINI_API_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` as private secrets on that backend host; do not put Gemini or service-role credentials in Vercel's `VITE_*` variables.
2. **Set the API URL per environment.** For local frontend testing, keep `VITE_API_URL=http://127.0.0.1:8000` and run FastAPI locally. In Vercel, set `VITE_API_URL` to the backend's public HTTPS base URL, then redeploy so the build receives it. Make production fail clearly rather than silently targeting localhost when the URL is missing.
3. **Remove the fabricated development user ID.** For the current no-login flow, omit `user_id` so the nullable project owner stays unset. If user-owned projects are required, use the signed-in Supabase user's real UUID and verify it on the backend; do not pass a client-chosen ID. The current public generation endpoint also needs abuse protection before exposing Gemini-powered generation broadly.
4. **Preserve generated data and files.** Use a persistent disk for a single backend instance, or Supabase Storage/shared storage for multiple or replaceable instances. Confirm project rows and GLB files survive process restart; the current local `tmp` directory is not durable storage by itself.
5. **Verify the same flow locally and through Vercel.** Check `/health`, submit one real prompt, poll until the project is `done`, and confirm architecture, schematic/netlist, PCB layout, and GLB load from that project. Confirm failures are visible rather than being reported as success.

## Technical details
- The existing backend image can be used as the deployment starting point; choose a container-capable host that supports long-running Python work and the KiCad dependencies. The repository does not identify which external host Antigravity deployed, so the final Vercel URL cannot be filled in until that service's public address is known.
- Supabase Edge Functions are not a drop-in host for this Python/KiCad pipeline. Vercel should serve the frontend; the Python API should have its own HTTPS origin; Supabase should provide database/storage.
- No UI redesign, pipeline rewrite, or Gemini prompt changes are included.
