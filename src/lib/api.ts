/**
 * api.ts — Central API configuration for the FlowCAD backend.
 *
 * The backend base URL is read from VITE_API_URL (set in .env or injected
 * by Vercel/Lovable environment variables).
 *
 * Local dev:   VITE_API_URL=http://127.0.0.1:8000   (default)
 * Production:  VITE_API_URL must point to the deployed backend URL
 *
 * NEVER hardcode http://127.0.0.1:8000 anywhere else in the codebase.
 * Import API_BASE from this module instead.
 */

export const API_BASE: string = (() => {
  // Vite exposes VITE_* vars through import.meta.env at build time
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const env = (import.meta as any).env as Record<string, string> | undefined;
  const fromEnv = env?.["VITE_API_URL"];
  if (fromEnv && fromEnv.trim() !== "") {
    const configuredBase = fromEnv.trim().replace(/\/$/, "");
    if (import.meta.env.DEV) return configuredBase;

    try {
      const { hostname, protocol } = new URL(configuredBase);
      const isLocalHost =
        hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        hostname === "127.0.0.1" ||
        hostname.startsWith("127.") ||
        hostname === "0.0.0.0" ||
        hostname === "[::1]";
      if (protocol !== "https:" || isLocalHost) return "";
    } catch {
      return "";
    }

    return configuredBase;
  }
  // Keep the convenience fallback local only; a deployed build must be configured.
  return import.meta.env.DEV ? "http://127.0.0.1:8000" : "";
})();

export class ApiConfigurationError extends Error {
  readonly kind = "configuration" as const;

  constructor() {
    super(
      "FlowCAD's backend URL is not configured. Set VITE_API_URL to your backend's public HTTPS address in Vercel, then redeploy.",
    );
    this.name = "ApiConfigurationError";
  }
}

/** Maximum time in ms to wait for the health check (must be long enough for Render free tier cold starts) */
export const HEALTH_TIMEOUT_MS = 120_000;

/** Maximum time in ms to wait for the full pipeline (8 stages × ~30s each) */
export const GENERATE_TIMEOUT_MS = 5 * 60 * 1_000;

export class ApiNetworkError extends Error {
  readonly kind = "network" as const;
  constructor(url: string, cause?: unknown) {
    super(
      `Cannot reach FlowCAD backend at ${url}.\n` +
        `Make sure the backend is running:\n` +
        `  npm run backend  (or npm run dev:all)\n` +
        (cause instanceof Error ? `\nBrowser detail: ${cause.message}` : ""),
    );
    this.name = "ApiNetworkError";
  }
}

export class ApiResponseError extends Error {
  readonly kind = "response" as const;
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: unknown,
  ) {
    let detail = "";
    if (typeof body === "object" && body !== null) {
      const d = (body as Record<string, unknown>)["detail"];
      detail =
        d !== undefined ? (typeof d === "string" ? d : JSON.stringify(d)) : JSON.stringify(body);
    } else {
      detail = String(body);
    }

    super(`Backend returned ${status} ${statusText}: ${detail}`);
    this.name = "ApiResponseError";
  }
}

export async function probeBackend(): Promise<boolean> {
  if (!API_BASE) return false;

  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
    window.clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

import { supabase } from "@/integrations/supabase/client";

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  } catch {
    // Guest / unauthenticated call
  }
  return headers;
}

export async function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: signal ?? null,
    });
  } catch (err) {
    throw new ApiNetworkError(url, err);
  }
  if (!res.ok) {
    const raw = await res.json().catch(() => res.statusText);
    throw new ApiResponseError(res.status, res.statusText, raw);
  }
  return res.json() as Promise<T>;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: await authHeaders(),
      signal: signal ?? null,
    });
  } catch (err) {
    throw new ApiNetworkError(url, err);
  }
  if (!res.ok) {
    const raw = await res.json().catch(() => res.statusText);
    throw new ApiResponseError(res.status, res.statusText, raw);
  }
  return res.json() as Promise<T>;
}

export async function apiPatch<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PATCH",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: signal ?? null,
    });
  } catch (err) {
    throw new ApiNetworkError(url, err);
  }
  if (!res.ok) {
    const raw = await res.json().catch(() => res.statusText);
    throw new ApiResponseError(res.status, res.statusText, raw);
  }
  return res.json() as Promise<T>;
}

export async function apiDelete<T>(path: string, signal?: AbortSignal): Promise<T> {
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "DELETE",
      headers: await authHeaders(),
      signal: signal ?? null,
    });
  } catch (err) {
    throw new ApiNetworkError(url, err);
  }
  if (!res.ok) {
    const raw = await res.json().catch(() => res.statusText);
    throw new ApiResponseError(res.status, res.statusText, raw);
  }
  return res.json() as Promise<T>;
}
