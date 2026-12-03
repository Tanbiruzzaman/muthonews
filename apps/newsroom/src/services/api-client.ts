import { sessionStore } from "../stores/session";
import type { ApiError, Session } from "../types/auth";
const API_URL = import.meta.env.PUBLIC_API_URL ?? (import.meta.env.DEV ? "http://localhost:3001/api/v1" : "https://api.muthonews.com/api/v1");
let refreshPromise: Promise<Session | null> | null = null;

async function rotateSession(): Promise<Session | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const current = sessionStore.read();
      if (!current?.refreshToken) return null;
      try {
        const response = await fetch(`${API_URL}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: current.refreshToken }) });
        if (!response.ok) { sessionStore.clear(); return null; }
        const next = await response.json() as Session;
        sessionStore.write(next);
        return next;
      } catch { return null; }
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

async function perform<T>(path: string, init: RequestInit, retry: boolean): Promise<T> {
  const session = sessionStore.read();
  const headers = new Headers(init.headers);
  if (session?.accessToken) headers.set("authorization", `Bearer ${session.accessToken}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  const response = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (response.status === 401 && retry && session?.refreshToken && !path.startsWith("/auth/")) {
    const refreshed = await rotateSession();
    if (refreshed) return perform<T>(path, init, false);
    sessionStore.clear();
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("newsroom:session-expired"));
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const error = new Error(typeof body === "object" && body && "message" in body ? String(body.message) : response.statusText) as ApiError;
    error.status = response.status; error.details = body; throw error;
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
export const apiClient = {
  assetUrl(path: string) { return path.startsWith("http") ? path : `${API_URL.replace(/\/api\/v1\/?$/, "")}${path.startsWith("/") ? path : `/${path}`}`; },
  request<T>(path: string, init: RequestInit = {}) { return perform<T>(path, init, true); },
  get<T>(path: string) { return this.request<T>(path); },
  post<T>(path: string, body?: unknown) { return this.request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }); },
  patch<T>(path: string, body: unknown) { return this.request<T>(path, { method: "PATCH", body: JSON.stringify(body) }); },
  delete<T>(path: string) { return this.request<T>(path, { method: "DELETE" }); },
};
